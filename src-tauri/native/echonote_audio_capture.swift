import AppKit
import AVFoundation
import AudioToolbox
import CoreAudio
import Darwin
import Foundation

// EchoNote Native macOS Audio Capture Helper
// Supports:
//   --check-capabilities
//   --list-apps
//   --mode mic|system|dual --output <wav_path> [--mic-label <label>] [--target-bundle <bundle_id>] [--target-pid <pid>]
//
// Protocol:
//   stdin  (newline-delimited JSON or plain commands): pause | resume | stop | cancel
//   stdout (newline-delimited JSON):
//     {"type":"ready","mode":"dual","sample_rate":48000,"waiting":false}
//     {"type":"target_state","active":true,"process_count":1}
//     {"type":"levels","levels":[0.1,...],"elapsed":12}
//     {"type":"paused","elapsed":12}
//     {"type":"resumed","elapsed":12}
//     {"type":"stopped","path":"...","duration":12.4}
//     {"type":"cancelled"}
//     {"type":"error","code":"...","message":"..."}

private let kTargetSampleRate: Double = 48_000.0
private let kTickMs: Int = 20
private let kFramesPerTick: Int = 960 // 48000 * 0.02

private let kSelfBundleID = "com.meetingasr.desktop"
private let kKnownBrowserBundleIDs: Set<String> = [
    "com.google.Chrome",
    "com.google.Chrome.canary",
    "com.google.Chrome.beta",
    "com.apple.Safari",
    "com.apple.SafariTechnologyPreview",
    "com.microsoft.edgemac",
    "com.microsoft.edgemac.Beta",
    "company.thebrowser.Browser",
    "company.thebrowser.dia",
    "org.mozilla.firefox",
    "org.mozilla.firefoxdeveloperedition",
    "com.brave.Browser",
    "com.operasoftware.Opera",
    "com.vivaldi.Vivaldi",
    "com.kagi.kagimacOS",
    "app.zen-browser.zen",
]

private let stdoutLock = NSLock()

func emitJSON(_ payload: [String: Any]) {
    stdoutLock.lock()
    defer { stdoutLock.unlock() }
    guard let data = try? JSONSerialization.data(withJSONObject: payload, options: []),
          let line = String(data: data, encoding: .utf8) else {
        return
    }
    FileHandle.standardOutput.write(Data((line + "\n").utf8))
}

func emitError(code: String, message: String) {
    emitJSON(["type": "error", "code": code, "message": message])
}

// MARK: - Lock-protected Float32 Ring Buffer (safe for real-time audio callbacks)

final class FloatRingBuffer {
    private var storage: [Float]
    private let capacity: Int
    private var readIndex: Int = 0
    private var writeIndex: Int = 0
    private var count: Int = 0
    private var lock = os_unfair_lock()

    init(capacity: Int = 48_000 * 4) {
        self.capacity = capacity
        self.storage = Array(repeating: 0, count: capacity)
    }

    func push(_ samples: [Float]) {
        guard !samples.isEmpty else { return }
        os_unfair_lock_lock(&lock)
        defer { os_unfair_lock_unlock(&lock) }
        for s in samples {
            if count == capacity {
                readIndex = (readIndex + 1) % capacity
                count -= 1
            }
            storage[writeIndex] = s
            writeIndex = (writeIndex + 1) % capacity
            count += 1
        }
    }

    func pop(maxFrames: Int, maxBacklog: Int = 4800) -> [Float] {
        os_unfair_lock_lock(&lock)
        defer { os_unfair_lock_unlock(&lock) }
        if count > maxBacklog {
            let drop = count - maxBacklog
            readIndex = (readIndex + drop) % capacity
            count -= drop
        }
        let n = min(maxFrames, count)
        if n == 0 { return [] }
        var out = Array<Float>(repeating: 0, count: n)
        for i in 0..<n {
            out[i] = storage[readIndex]
            readIndex = (readIndex + 1) % capacity
        }
        count -= n
        return out
    }

    func clear() {
        os_unfair_lock_lock(&lock)
        defer { os_unfair_lock_unlock(&lock) }
        readIndex = 0
        writeIndex = 0
        count = 0
    }
}

// MARK: - Lightweight Linear Resampler to 48kHz Mono

func resampleMono(_ input: [Float], fromRate: Double, toRate: Double = kTargetSampleRate) -> [Float] {
    guard !input.isEmpty else { return [] }
    if abs(fromRate - toRate) < 1.0 {
        return input
    }
    let ratio = toRate / fromRate
    let outCount = max(1, Int((Double(input.count) * ratio).rounded()))
    var out = Array<Float>(repeating: 0, count: outCount)
    let step = fromRate / toRate
    let maxIdx = input.count - 1
    for i in 0..<outCount {
        let pos = Double(i) * step
        let idx = Int(pos)
        let frac = Float(pos - Double(idx))
        let a = input[min(idx, maxIdx)]
        let b = input[min(idx + 1, maxIdx)]
        out[i] = a + (b - a) * frac
    }
    return out
}

// MARK: - 7-Band Voice-Tuned Goertzel Level Meter

private let kMeterFreqs: [Double] = [120, 260, 520, 980, 1800, 3200, 5600]

func computeSevenBandLevels(_ samples: [Float], sampleRate: Double = kTargetSampleRate) -> [Double] {
    let n = samples.count
    guard n >= 64 else { return [0, 0, 0, 0, 0, 0, 0] }
    var energySum: Double = 0
    for s in samples { energySum += Double(s) * Double(s) }
    let rms = sqrt(energySum / Double(n))
    if rms < 0.0005 { return [0, 0, 0, 0, 0, 0, 0] }

    return kMeterFreqs.map { freq in
        let omega = 2.0 * Double.pi * freq / sampleRate
        let coeff = 2.0 * cos(omega)
        var sPrev: Double = 0
        var sPrev2: Double = 0
        for sample in samples {
            let s = Double(sample) + coeff * sPrev - sPrev2
            sPrev2 = sPrev
            sPrev = s
        }
        let power = max(0.0, sPrev2 * sPrev2 + sPrev * sPrev - coeff * sPrev * sPrev2)
        let mag = sqrt(power) / Double(n)
        let scaled = min(1.0, pow(min(1.0, mag * 14.0 + rms * 2.2), 0.72))
        return (scaled * 1000.0).rounded() / 1000.0
    }
}

// MARK: - Streaming 16-bit PCM WAV Writer

final class StreamingWavWriter {
    let url: URL
    private let handle: FileHandle
    private(set) var dataBytesWritten: UInt32 = 0
    private var closed = false

    init(path: String) throws {
        let u = URL(fileURLWithPath: path)
        try FileManager.default.createDirectory(
            at: u.deletingLastPathComponent(),
            withIntermediateDirectories: true
        )
        if FileManager.default.fileExists(atPath: path) {
            try FileManager.default.removeItem(atPath: path)
        }
        FileManager.default.createFile(atPath: path, contents: nil)
        self.url = u
        self.handle = try FileHandle(forWritingTo: u)
        try self.handle.write(contentsOf: StreamingWavWriter.makeHeader(dataSize: 0))
    }

    func append(floatSamples: [Float]) {
        guard !closed, !floatSamples.isEmpty else { return }
        var pcm = Data(capacity: floatSamples.count * 2)
        for sample in floatSamples {
            let clamped = max(-1.0, min(1.0, sample))
            let scaled = Int16(max(-32768, min(32767, Int32((clamped * 32767.0).rounded()))))
            var le = scaled.littleEndian
            withUnsafeBytes(of: &le) { pcm.append(contentsOf: $0) }
        }
        do {
            try handle.write(contentsOf: pcm)
            let previous = dataBytesWritten
            dataBytesWritten &+= UInt32(pcm.count)
            // Keep a playable prefix even if the process is forcibly interrupted.
            let interval = UInt32(kTargetSampleRate) * 2 * 5
            if previous / interval != dataBytesWritten / interval {
                let header = StreamingWavWriter.makeHeader(dataSize: dataBytesWritten)
                header.withUnsafeBytes { raw in
                    if let base = raw.baseAddress {
                        _ = pwrite(handle.fileDescriptor, base, raw.count, 0)
                    }
                }
            }
        } catch {
            // Ignore write errors during shutdown
        }
    }

    func finalize() {
        guard !closed else { return }
        closed = true
        do {
            try handle.seek(toOffset: 0)
            try handle.write(contentsOf: StreamingWavWriter.makeHeader(dataSize: dataBytesWritten))
            try handle.synchronize()
            try handle.close()
        } catch {
            try? handle.close()
        }
    }

    func discard() {
        guard !closed else { return }
        closed = true
        try? handle.close()
        try? FileManager.default.removeItem(at: url)
    }

    private static func makeHeader(dataSize: UInt32) -> Data {
        var data = Data(capacity: 44)
        let sampleRate = UInt32(kTargetSampleRate)
        let numChannels: UInt16 = 1
        let bitsPerSample: UInt16 = 16
        let byteRate = sampleRate * UInt32(numChannels) * UInt32(bitsPerSample / 8)
        let blockAlign = numChannels * (bitsPerSample / 8)
        let riffSize: UInt32 = 36 &+ dataSize

        func appendU32(_ v: UInt32) { var le = v.littleEndian; withUnsafeBytes(of: &le) { data.append(contentsOf: $0) } }
        func appendU16(_ v: UInt16) { var le = v.littleEndian; withUnsafeBytes(of: &le) { data.append(contentsOf: $0) } }

        data.append(contentsOf: "RIFF".utf8)
        appendU32(riffSize)
        data.append(contentsOf: "WAVE".utf8)
        data.append(contentsOf: "fmt ".utf8)
        appendU32(16)
        appendU16(1)
        appendU16(numChannels)
        appendU32(sampleRate)
        appendU32(byteRate)
        appendU16(blockAlign)
        appendU16(bitsPerSample)
        data.append(contentsOf: "data".utf8)
        appendU32(dataSize)
        return data
    }
}

// MARK: - Core Audio & Process Discovery Helpers

typealias ResponsibilityFn = @convention(c) (pid_t) -> pid_t

private let sharedResponsibilityFn: ResponsibilityFn? = {
    guard let sym = dlsym(UnsafeMutableRawPointer(bitPattern: -2), "responsibility_get_pid_responsible_for_pid") else {
        return nil
    }
    return unsafeBitCast(sym, to: ResponsibilityFn.self)
}()

func parentPID(of pid: pid_t) -> pid_t? {
    var info = proc_bsdinfo()
    let size = Int32(MemoryLayout<proc_bsdinfo>.stride)
    let ret = proc_pidinfo(pid, PROC_PIDTBSDINFO, 0, &info, size)
    guard ret == size else { return nil }
    return pid_t(info.pbi_ppid)
}

func execPath(of pid: pid_t) -> String {
    var buf = [CChar](repeating: 0, count: 4096)
    let ret = proc_pidpath(pid, &buf, UInt32(buf.count))
    guard ret > 0 else { return "" }
    return String(cString: buf)
}

func getAudioProcessObjectIDs() -> [AudioObjectID] {
    var addr = AudioObjectPropertyAddress(
        mSelector: kAudioHardwarePropertyProcessObjectList,
        mScope: kAudioObjectPropertyScopeGlobal,
        mElement: kAudioObjectPropertyElementMain
    )
    var size: UInt32 = 0
    guard AudioObjectGetPropertyDataSize(AudioObjectID(kAudioObjectSystemObject), &addr, 0, nil, &size) == noErr,
          size > 0 else {
        return []
    }
    let count = Int(size) / MemoryLayout<AudioObjectID>.size
    var ids = Array<AudioObjectID>(repeating: 0, count: count)
    guard AudioObjectGetPropertyData(AudioObjectID(kAudioObjectSystemObject), &addr, 0, nil, &size, &ids) == noErr else {
        return []
    }
    return ids
}

func getAudioProcessPID(_ obj: AudioObjectID) -> pid_t? {
    var addr = AudioObjectPropertyAddress(
        mSelector: kAudioProcessPropertyPID,
        mScope: kAudioObjectPropertyScopeGlobal,
        mElement: kAudioObjectPropertyElementMain
    )
    var pid: pid_t = 0
    var size = UInt32(MemoryLayout<pid_t>.size)
    guard AudioObjectGetPropertyData(obj, &addr, 0, nil, &size, &pid) == noErr, pid > 0 else {
        return nil
    }
    return pid
}

func getAudioProcessBundleID(_ obj: AudioObjectID) -> String {
    var addr = AudioObjectPropertyAddress(
        mSelector: kAudioProcessPropertyBundleID,
        mScope: kAudioObjectPropertyScopeGlobal,
        mElement: kAudioObjectPropertyElementMain
    )
    var cfStr: Unmanaged<CFString>?
    var size = UInt32(MemoryLayout<Unmanaged<CFString>?>.size)
    guard AudioObjectGetPropertyData(obj, &addr, 0, nil, &size, &cfStr) == noErr,
          let value = cfStr?.takeRetainedValue() as String? else {
        return ""
    }
    return value
}

func getAudioProcessIsRunningOutput(_ obj: AudioObjectID) -> Bool {
    var addr = AudioObjectPropertyAddress(
        mSelector: kAudioProcessPropertyIsRunningOutput,
        mScope: kAudioObjectPropertyScopeGlobal,
        mElement: kAudioObjectPropertyElementMain
    )
    var running: UInt32 = 0
    var size = UInt32(MemoryLayout<UInt32>.size)
    guard AudioObjectGetPropertyData(obj, &addr, 0, nil, &size, &running) == noErr else {
        return false
    }
    return running != 0
}

func runningGUIAppsSnapshot() -> (
    apps: [NSRunningApplication],
    byPID: [pid_t: NSRunningApplication],
    byBundle: [String: [NSRunningApplication]]
) {
    let myPid = ProcessInfo.processInfo.processIdentifier
    let all = NSWorkspace.shared.runningApplications.filter { app in
        guard app.activationPolicy == .regular,
              let bid = app.bundleIdentifier,
              !bid.isEmpty,
              bid != kSelfBundleID,
              app.processIdentifier != myPid else {
            return false
        }
        return true
    }
    var byPID: [pid_t: NSRunningApplication] = [:]
    var byBundle: [String: [NSRunningApplication]] = [:]
    for app in all {
        byPID[app.processIdentifier] = app
        if let bid = app.bundleIdentifier {
            byBundle[bid, default: []].append(app)
        }
    }
    return (all, byPID, byBundle)
}

func resolveOwnerBundleID(
    pid: pid_t,
    audioBundleID: String,
    byPID: [pid_t: NSRunningApplication],
    byBundle: [String: [NSRunningApplication]]
) -> String? {
    // 1. Direct PID or parent PID ancestry match (covers Chrome Helper, Edge Helper, Arc Helper, Firefox plugin-container, Electron helpers)
    var cur = pid
    var visited = Set<pid_t>()
    for _ in 0..<12 {
        if cur <= 1 || visited.contains(cur) { break }
        visited.insert(cur)
        if let app = byPID[cur], let bid = app.bundleIdentifier {
            return bid
        }
        guard let next = parentPID(of: cur), next != cur else { break }
        cur = next
    }

    // 2. Responsible PID match via macOS LaunchServices/TCC (covers XPC helpers like Safari's com.apple.WebKit.GPU)
    if let resp = sharedResponsibilityFn?(pid), resp > 1 {
        var rCur = resp
        var rVisited = Set<pid_t>()
        for _ in 0..<6 {
            if rCur <= 1 || rVisited.contains(rCur) { break }
            rVisited.insert(rCur)
            if let app = byPID[rCur], let bid = app.bundleIdentifier {
                return bid
            }
            guard let next = parentPID(of: rCur), next != rCur else { break }
            rCur = next
        }
    }

    // 3. Bundle ID exact or helper-suffix match (pick longest matching running app bundle ID)
    if !audioBundleID.isEmpty {
        if byBundle[audioBundleID] != nil {
            return audioBundleID
        }
        let lowerAudio = audioBundleID.lowercased()
        let helperKeywords = [".helper", ".renderer", ".gpu", ".plugin", ".audio", ".xpc", "webcontent"]
        var bestMatch: String?
        for bid in byBundle.keys {
            if lowerAudio.hasPrefix(bid.lowercased() + "."),
               helperKeywords.contains(where: { lowerAudio.contains($0) }) {
                if bestMatch == nil || bid.count > bestMatch!.count {
                    bestMatch = bid
                }
            }
        }
        if let bestMatch {
            return bestMatch
        }
    }

    // 4. WebKit XPC fallback to Safari when responsible PID did not claim it for another app
    if (audioBundleID.hasPrefix("com.apple.WebKit.") || execPath(of: pid).contains("/WebKit.framework/")),
       byBundle["com.apple.Safari"] != nil {
        return "com.apple.Safari"
    }

    return nil
}

func findMatchingAudioProcessObjects(targetBundleID: String, targetPID: pid_t?) -> [AudioObjectID] {
    let myPid = ProcessInfo.processInfo.processIdentifier
    let (_, byPID, byBundle) = runningGUIAppsSnapshot()
    let objectIDs = getAudioProcessObjectIDs()
    var matched: [AudioObjectID] = []

    for obj in objectIDs {
        guard let pid = getAudioProcessPID(obj) else { continue }
        let bid = getAudioProcessBundleID(obj)
        if pid == myPid || bid == kSelfBundleID { continue }

        if let targetPID, targetPID > 0, pid == targetPID {
            matched.append(obj)
            continue
        }
        if let owner = resolveOwnerBundleID(pid: pid, audioBundleID: bid, byPID: byPID, byBundle: byBundle),
           owner == targetBundleID {
            matched.append(obj)
            continue
        }
        if !bid.isEmpty && bid == targetBundleID {
            matched.append(obj)
        }
    }
    return matched
}

func listAudioTargetApps() -> [[String: Any]] {
    let (apps, byPID, byBundle) = runningGUIAppsSnapshot()
    var playingBundles = Set<String>()

    for obj in getAudioProcessObjectIDs() {
        guard getAudioProcessIsRunningOutput(obj),
              let pid = getAudioProcessPID(obj) else {
            continue
        }
        let bid = getAudioProcessBundleID(obj)
        if let owner = resolveOwnerBundleID(pid: pid, audioBundleID: bid, byPID: byPID, byBundle: byBundle) {
            playingBundles.insert(owner)
        } else if !bid.isEmpty {
            playingBundles.insert(bid)
        }
    }

    var deduped: [String: (name: String, pid: pid_t, playing: Bool, isBrowser: Bool)] = [:]
    for app in apps {
        guard let bid = app.bundleIdentifier else { continue }
        let name = app.localizedName ?? bid
        let playing = playingBundles.contains(bid)
        let isBrowser = kKnownBrowserBundleIDs.contains(bid)
        if let existing = deduped[bid] {
            if playing && !existing.playing {
                deduped[bid] = (name: name, pid: app.processIdentifier, playing: true, isBrowser: isBrowser)
            }
        } else {
            deduped[bid] = (name: name, pid: app.processIdentifier, playing: playing, isBrowser: isBrowser)
        }
    }

    let sorted = deduped.sorted { lhs, rhs in
        if lhs.value.playing != rhs.value.playing {
            return lhs.value.playing && !rhs.value.playing
        }
        if lhs.value.isBrowser != rhs.value.isBrowser {
            return lhs.value.isBrowser && !rhs.value.isBrowser
        }
        return lhs.value.name.localizedCaseInsensitiveCompare(rhs.value.name) == .orderedAscending
    }

    return sorted.map { item in
        [
            "bundle_id": item.key,
            "name": item.value.name,
            "pid": Int(item.value.pid),
            "playing": item.value.playing,
            "is_browser": item.value.isBrowser,
        ]
    }
}

func findInputAudioDeviceID(matching label: String) -> AudioDeviceID? {
    let trimmed = label.trimmingCharacters(in: .whitespacesAndNewlines)
    guard !trimmed.isEmpty else { return nil }

    var addr = AudioObjectPropertyAddress(
        mSelector: kAudioHardwarePropertyDevices,
        mScope: kAudioObjectPropertyScopeGlobal,
        mElement: kAudioObjectPropertyElementMain
    )
    var propSize: UInt32 = 0
    guard AudioObjectGetPropertyDataSize(AudioObjectID(kAudioObjectSystemObject), &addr, 0, nil, &propSize) == noErr,
          propSize > 0 else {
        return nil
    }
    let count = Int(propSize) / MemoryLayout<AudioDeviceID>.size
    var deviceIDs = Array<AudioDeviceID>(repeating: 0, count: count)
    guard AudioObjectGetPropertyData(AudioObjectID(kAudioObjectSystemObject), &addr, 0, nil, &propSize, &deviceIDs) == noErr else {
        return nil
    }

    var fuzzyMatch: AudioDeviceID?
    for devID in deviceIDs {
        var streamAddr = AudioObjectPropertyAddress(
            mSelector: kAudioDevicePropertyStreams,
            mScope: kAudioDevicePropertyScopeInput,
            mElement: kAudioObjectPropertyElementMain
        )
        var streamSize: UInt32 = 0
        guard AudioObjectGetPropertyDataSize(devID, &streamAddr, 0, nil, &streamSize) == noErr,
              streamSize > 0 else {
            continue
        }

        var nameAddr = AudioObjectPropertyAddress(
            mSelector: kAudioObjectPropertyName,
            mScope: kAudioObjectPropertyScopeGlobal,
            mElement: kAudioObjectPropertyElementMain
        )
        var cfName: Unmanaged<CFString>?
        var nameSize = UInt32(MemoryLayout<Unmanaged<CFString>?>.size)
        let status = withUnsafeMutablePointer(to: &cfName) { ptr in
            AudioObjectGetPropertyData(devID, &nameAddr, 0, nil, &nameSize, ptr)
        }
        guard status == noErr, let name = cfName?.takeRetainedValue() as String? else {
            continue
        }
        if name.caseInsensitiveCompare(trimmed) == .orderedSame {
            return devID
        }
        if fuzzyMatch == nil && (name.localizedCaseInsensitiveContains(trimmed) || trimmed.localizedCaseInsensitiveContains(name)) {
            fuzzyMatch = devID
        }
    }
    return fuzzyMatch
}

func currentProcessAudioObjectID() -> AudioObjectID? {
    var pid = ProcessInfo.processInfo.processIdentifier
    var objID: AudioObjectID = kAudioObjectUnknown
    var addr = AudioObjectPropertyAddress(
        mSelector: kAudioHardwarePropertyTranslatePIDToProcessObject,
        mScope: kAudioObjectPropertyScopeGlobal,
        mElement: kAudioObjectPropertyElementMain
    )
    var outSize = UInt32(MemoryLayout<AudioObjectID>.size)
    let status = AudioObjectGetPropertyData(
        AudioObjectID(kAudioObjectSystemObject),
        &addr,
        UInt32(MemoryLayout<pid_t>.size),
        &pid,
        &outSize,
        &objID
    )
    if status == noErr && objID != kAudioObjectUnknown {
        return objID
    }
    return nil
}

// MARK: - Core Audio System / Per-App Process Tap (macOS 14.2+)

@available(macOS 14.2, *)
final class SystemAudioTapCapture {
    private var tapID: AudioObjectID = kAudioObjectUnknown
    private var aggregateDeviceID: AudioObjectID = kAudioObjectUnknown
    private var ioProcID: AudioDeviceIOProcID?
    private let ringBuffer: FloatRingBuffer
    private let targetBundleID: String?
    private let targetPID: pid_t?
    private let onTargetStateChange: ((Bool, Int) -> Void)?
    private let onAsyncError: ((String) -> Void)?
    private var tapFormat = AudioStreamBasicDescription()

    private let stateQueue = DispatchQueue(label: "com.meetingasr.echonote.tapstate")
    private var activeObjectIDs: [AudioObjectID] = []
    private var listenerBlock: AudioObjectPropertyListenerBlock?
    private var reconcileTimer: DispatchSourceTimer?
    private var stopped = false
    private var lastReportedActive: Bool?

    init(
        ringBuffer: FloatRingBuffer,
        targetBundleID: String? = nil,
        targetPID: pid_t? = nil,
        onTargetStateChange: ((Bool, Int) -> Void)? = nil,
        onAsyncError: ((String) -> Void)? = nil
    ) {
        self.ringBuffer = ringBuffer
        self.targetBundleID = targetBundleID
        self.targetPID = targetPID
        self.onTargetStateChange = onTargetStateChange
        self.onAsyncError = onAsyncError
    }

    @discardableResult
    func start() throws -> Bool {
        if let bundleID = targetBundleID, !bundleID.isEmpty {
            let initial = findMatchingAudioProcessObjects(targetBundleID: bundleID, targetPID: targetPID).sorted()
            if !initial.isEmpty {
                try stateQueue.sync {
                    try rebuildTapLocked(with: initial)
                }
                lastReportedActive = true
                onTargetStateChange?(true, initial.count)
            } else {
                lastReportedActive = false
                onTargetStateChange?(false, 0)
            }
            installProcessWatcher()
            return !initial.isEmpty
        }

        var excluded: [AudioObjectID] = []
        if let selfObj = currentProcessAudioObjectID() {
            excluded.append(selfObj)
        }
        let tapDesc = CATapDescription(stereoGlobalTapButExcludeProcesses: excluded)
        tapDesc.name = "EchoNote System Audio Tap"
        tapDesc.isPrivate = true
        tapDesc.muteBehavior = .unmuted
        try stateQueue.sync {
            try startTapDescriptorLocked(tapDesc)
        }
        return true
    }

    private func installProcessWatcher() {
        var addr = AudioObjectPropertyAddress(
            mSelector: kAudioHardwarePropertyProcessObjectList,
            mScope: kAudioObjectPropertyScopeGlobal,
            mElement: kAudioObjectPropertyElementMain
        )
        let block: AudioObjectPropertyListenerBlock = { [weak self] _, _ in
            self?.scheduleReconcile()
        }
        let status = AudioObjectAddPropertyListenerBlock(
            AudioObjectID(kAudioObjectSystemObject),
            &addr,
            stateQueue,
            block
        )
        if status == noErr {
            listenerBlock = block
        }

        let timer = DispatchSource.makeTimerSource(queue: stateQueue)
        timer.schedule(deadline: .now() + .milliseconds(500), repeating: .milliseconds(500))
        timer.setEventHandler { [weak self] in
            self?.reconcileLocked()
        }
        reconcileTimer = timer
        timer.resume()
    }

    private func scheduleReconcile() {
        stateQueue.async { [weak self] in
            self?.reconcileLocked()
        }
    }

    private func reconcileLocked() {
        guard !stopped, let bundleID = targetBundleID, !bundleID.isEmpty else { return }
        let next = findMatchingAudioProcessObjects(targetBundleID: bundleID, targetPID: targetPID).sorted()
        if next == activeObjectIDs {
            return
        }
        if next.isEmpty {
            teardownTapLocked()
            activeObjectIDs = []
            if lastReportedActive != false {
                lastReportedActive = false
                onTargetStateChange?(false, 0)
            }
            return
        }
        do {
            try rebuildTapLocked(with: next)
            if lastReportedActive != true {
                lastReportedActive = true
                onTargetStateChange?(true, next.count)
            }
        } catch {
            teardownTapLocked()
            activeObjectIDs = []
            let msg = error.localizedDescription
            let errCb = onAsyncError
            DispatchQueue.global().async {
                errCb?(msg)
            }
        }
    }

    private func rebuildTapLocked(with objectIDs: [AudioObjectID]) throws {
        teardownTapLocked()
        let tapDesc = CATapDescription(stereoMixdownOfProcesses: objectIDs)
        tapDesc.name = "EchoNote App Audio Tap"
        tapDesc.isPrivate = true
        tapDesc.muteBehavior = .unmuted
        try startTapDescriptorLocked(tapDesc)
        activeObjectIDs = objectIDs
    }

    private func startTapDescriptorLocked(_ tapDesc: CATapDescription) throws {
        var createdTapID: AudioObjectID = kAudioObjectUnknown
        let tapStatus = AudioHardwareCreateProcessTap(tapDesc, &createdTapID)
        guard tapStatus == noErr, createdTapID != kAudioObjectUnknown else {
            throw NSError(
                domain: "EchoNoteAudio",
                code: Int(tapStatus),
                userInfo: [
                    NSLocalizedDescriptionKey: "无法创建系统音频采集通道（OSStatus \(tapStatus)）。请在「系统设置 → 隐私与安全性 → 仅系统音频录制」中允许 EchoNote。"
                ]
            )
        }
        self.tapID = createdTapID

        var uidAddr = AudioObjectPropertyAddress(
            mSelector: kAudioTapPropertyUID,
            mScope: kAudioObjectPropertyScopeGlobal,
            mElement: kAudioObjectPropertyElementMain
        )
        var cfUID: Unmanaged<CFString>?
        var uidSize = UInt32(MemoryLayout<Unmanaged<CFString>?>.size)
        let uidStatus = withUnsafeMutablePointer(to: &cfUID) { ptr in
            AudioObjectGetPropertyData(createdTapID, &uidAddr, 0, nil, &uidSize, ptr)
        }
        guard uidStatus == noErr, let tapUID = cfUID?.takeRetainedValue() as String? else {
            teardownTapLocked()
            throw NSError(domain: "EchoNoteAudio", code: Int(uidStatus), userInfo: [NSLocalizedDescriptionKey: "无法读取系统音频 Tap 标识"])
        }

        var fmtAddr = AudioObjectPropertyAddress(
            mSelector: kAudioTapPropertyFormat,
            mScope: kAudioObjectPropertyScopeGlobal,
            mElement: kAudioObjectPropertyElementMain
        )
        var fmtSize = UInt32(MemoryLayout<AudioStreamBasicDescription>.size)
        let fmtStatus = AudioObjectGetPropertyData(createdTapID, &fmtAddr, 0, nil, &fmtSize, &tapFormat)
        if fmtStatus != noErr || tapFormat.mSampleRate <= 0 {
            tapFormat.mSampleRate = kTargetSampleRate
            tapFormat.mChannelsPerFrame = 2
            tapFormat.mFormatFlags = kAudioFormatFlagIsFloat | kAudioFormatFlagIsPacked
        }

        let aggUID = "com.meetingasr.echonote.tap.\(UUID().uuidString)"
        let aggDesc: [String: Any] = [
            kAudioAggregateDeviceNameKey as String: "EchoNote System Tap",
            kAudioAggregateDeviceUIDKey as String: aggUID,
            kAudioAggregateDeviceIsPrivateKey as String: true,
            kAudioAggregateDeviceIsStackedKey as String: false,
            kAudioAggregateDeviceTapAutoStartKey as String: true,
            kAudioAggregateDeviceTapListKey as String: [
                [
                    kAudioSubTapUIDKey as String: tapUID,
                    kAudioSubTapDriftCompensationKey as String: true
                ]
            ]
        ]

        var aggID: AudioObjectID = kAudioObjectUnknown
        let aggStatus = AudioHardwareCreateAggregateDevice(aggDesc as CFDictionary, &aggID)
        guard aggStatus == noErr, aggID != kAudioObjectUnknown else {
            teardownTapLocked()
            throw NSError(
                domain: "EchoNoteAudio",
                code: Int(aggStatus),
                userInfo: [NSLocalizedDescriptionKey: "无法创建系统音频聚合设备（OSStatus \(aggStatus)）"]
            )
        }
        self.aggregateDeviceID = aggID

        let formatSnapshot = self.tapFormat
        let bufferRef = self.ringBuffer
        var procID: AudioDeviceIOProcID?
        let procStatus = AudioDeviceCreateIOProcIDWithBlock(&procID, aggID, nil) { _, inInputData, _, _, _ in
            let abl = UnsafeMutableAudioBufferListPointer(UnsafeMutablePointer(mutating: inInputData))
            guard !abl.isEmpty else { return }

            let isNonInterleaved = (formatSnapshot.mFormatFlags & kAudioFormatFlagIsNonInterleaved) != 0
            let isFloat = (formatSnapshot.mFormatFlags & kAudioFormatFlagIsFloat) != 0
            guard isFloat else { return }

            var mono: [Float] = []
            if isNonInterleaved {
                let channels = abl.count
                guard channels > 0, abl[0].mData != nil else { return }
                let frames = Int(abl[0].mDataByteSize) / MemoryLayout<Float>.size
                guard frames > 0 else { return }
                mono = Array<Float>(repeating: 0, count: frames)
                let scale = 1.0 / Float(channels)
                for ch in 0..<channels {
                    guard let ptr = abl[ch].mData?.assumingMemoryBound(to: Float.self) else { continue }
                    let chFrames = min(frames, Int(abl[ch].mDataByteSize) / MemoryLayout<Float>.size)
                    for i in 0..<chFrames {
                        mono[i] += ptr[i] * scale
                    }
                }
            } else {
                guard let firstData = abl[0].mData else { return }
                let channels = max(1, Int(abl[0].mNumberChannels))
                let totalSamples = Int(abl[0].mDataByteSize) / MemoryLayout<Float>.size
                let frames = totalSamples / channels
                guard frames > 0 else { return }
                let ptr = firstData.assumingMemoryBound(to: Float.self)
                mono = Array<Float>(repeating: 0, count: frames)
                let scale = 1.0 / Float(channels)
                for f in 0..<frames {
                    var sum: Float = 0
                    let base = f * channels
                    for ch in 0..<channels {
                        sum += ptr[base + ch]
                    }
                    mono[f] = sum * scale
                }
            }

            let resampled = resampleMono(mono, fromRate: formatSnapshot.mSampleRate)
            bufferRef.push(resampled)
        }

        guard procStatus == noErr, let validProcID = procID else {
            teardownTapLocked()
            throw NSError(domain: "EchoNoteAudio", code: Int(procStatus), userInfo: [NSLocalizedDescriptionKey: "无法挂载系统音频回调（OSStatus \(procStatus)）"])
        }
        self.ioProcID = validProcID

        let startStatus = AudioDeviceStart(aggID, validProcID)
        guard startStatus == noErr else {
            teardownTapLocked()
            throw NSError(
                domain: "EchoNoteAudio",
                code: Int(startStatus),
                userInfo: [
                    NSLocalizedDescriptionKey: "启动系统音频录制失败（OSStatus \(startStatus)）。请检查「系统设置 → 隐私与安全性 → 仅系统音频录制」权限。"
                ]
            )
        }
    }

    private func teardownTapLocked() {
        if let proc = ioProcID, aggregateDeviceID != kAudioObjectUnknown {
            AudioDeviceStop(aggregateDeviceID, proc)
            AudioDeviceDestroyIOProcID(aggregateDeviceID, proc)
            ioProcID = nil
        }
        if aggregateDeviceID != kAudioObjectUnknown {
            AudioHardwareDestroyAggregateDevice(aggregateDeviceID)
            aggregateDeviceID = kAudioObjectUnknown
        }
        if tapID != kAudioObjectUnknown {
            AudioHardwareDestroyProcessTap(tapID)
            tapID = kAudioObjectUnknown
        }
    }

    func stop() {
        stateQueue.sync {
            stopped = true
            reconcileTimer?.cancel()
            reconcileTimer = nil
            if let block = listenerBlock {
                var addr = AudioObjectPropertyAddress(
                    mSelector: kAudioHardwarePropertyProcessObjectList,
                    mScope: kAudioObjectPropertyScopeGlobal,
                    mElement: kAudioObjectPropertyElementMain
                )
                AudioObjectRemovePropertyListenerBlock(AudioObjectID(kAudioObjectSystemObject), &addr, stateQueue, block)
                listenerBlock = nil
            }
            teardownTapLocked()
            activeObjectIDs = []
        }
    }

    deinit {
        stop()
    }
}

// MARK: - Microphone Capture (AVAudioEngine)

final class MicrophoneCapture {
    static func authorize() throws {
        let auth = AVCaptureDevice.authorizationStatus(for: .audio)
        if auth == .denied || auth == .restricted {
            throw NSError(
                domain: "EchoNoteAudio",
                code: -1001,
                userInfo: [NSLocalizedDescriptionKey: "麦克风权限被拒绝，请在「系统设置 → 隐私与安全性 → 麦克风」中允许 EchoNote。"]
            )
        }
        if auth == .notDetermined {
            let sem = DispatchSemaphore(value: 0)
            var granted = false
            AVCaptureDevice.requestAccess(for: .audio) { ok in
                granted = ok
                sem.signal()
            }
            _ = sem.wait(timeout: .now() + 30)
            if !granted {
                throw NSError(
                    domain: "EchoNoteAudio",
                    code: -1002,
                    userInfo: [NSLocalizedDescriptionKey: "未获得麦克风访问权限。"]
                )
            }
        }
    }

    private let engine = AVAudioEngine()
    private let ringBuffer: FloatRingBuffer
    private let micLabel: String?
    private var started = false

    init(ringBuffer: FloatRingBuffer, micLabel: String?) {
        self.ringBuffer = ringBuffer
        self.micLabel = micLabel
    }

    func start() throws {
        let inputNode = engine.inputNode
        if let label = micLabel, !label.isEmpty, let devID = findInputAudioDeviceID(matching: label),
           let au = inputNode.audioUnit {
            var mutableDevID = devID
            _ = AudioUnitSetProperty(
                au,
                kAudioOutputUnitProperty_CurrentDevice,
                kAudioUnitScope_Global,
                0,
                &mutableDevID,
                UInt32(MemoryLayout<AudioDeviceID>.size)
            )
        }

        let hwFormat = inputNode.outputFormat(forBus: 0)
        guard hwFormat.sampleRate > 0 && hwFormat.channelCount > 0 else {
            throw NSError(
                domain: "EchoNoteAudio",
                code: -1003,
                userInfo: [NSLocalizedDescriptionKey: "未检测到可用的麦克风输入设备。"]
            )
        }

        let bufferRef = self.ringBuffer
        inputNode.installTap(onBus: 0, bufferSize: 1024, format: hwFormat) { pcmBuffer, _ in
            let frames = Int(pcmBuffer.frameLength)
            guard frames > 0 else { return }
            let channels = Int(pcmBuffer.format.channelCount)
            guard let floatData = pcmBuffer.floatChannelData else { return }

            var mono = Array<Float>(repeating: 0, count: frames)
            let scale = 1.0 / Float(max(1, channels))
            for ch in 0..<channels {
                let ptr = floatData[ch]
                for i in 0..<frames {
                    mono[i] += ptr[i] * scale
                }
            }
            let resampled = resampleMono(mono, fromRate: pcmBuffer.format.sampleRate)
            bufferRef.push(resampled)
        }

        engine.prepare()
        try engine.start()
        started = true
    }

    func stop() {
        guard started else { return }
        started = false
        engine.inputNode.removeTap(onBus: 0)
        engine.stop()
    }

    deinit {
        stop()
    }
}

// MARK: - Main Session Controller

final class CaptureSession {
    let mode: String
    let outputPath: String
    let micLabel: String?
    let targetBundleID: String?
    let targetPID: pid_t?

    private let sysRing = FloatRingBuffer()
    private let micRing = FloatRingBuffer()
    private var sysCapture: AnyObject?
    private var micCapture: MicrophoneCapture?
    private var writer: StreamingWavWriter?
    private let mixerQueue = DispatchQueue(label: "com.meetingasr.echonote.mixer")
    private var timer: DispatchSourceTimer?

    private var paused = false
    private var finished = false
    private var totalFramesWritten: Int64 = 0
    private var tickCount: Int = 0

    init(
        mode: String,
        outputPath: String,
        micLabel: String?,
        targetBundleID: String?,
        targetPID: pid_t?
    ) {
        self.mode = mode
        self.outputPath = outputPath
        self.micLabel = micLabel
        self.targetBundleID = targetBundleID
        self.targetPID = targetPID
    }

    func start() throws {
        // Ask only for selected sources, before opening a file or a system tap.
        if mode == "mic" || mode == "dual" {
            try MicrophoneCapture.authorize()
        }
        writer = try StreamingWavWriter(path: outputPath)
        var waitingForTarget = false

        if mode == "system" || mode == "dual" {
            if #available(macOS 14.2, *) {
                let tap = SystemAudioTapCapture(
                    ringBuffer: sysRing,
                    targetBundleID: targetBundleID,
                    targetPID: targetPID,
                    onTargetStateChange: { active, count in
                        emitJSON([
                            "type": "target_state",
                            "active": active,
                            "process_count": count
                        ])
                    },
                    onAsyncError: { [weak self] message in
                        self?.abortWithError(message)
                    }
                )
                let immediateActive = try tap.start()
                waitingForTarget = (targetBundleID != nil && !targetBundleID!.isEmpty && !immediateActive)
                sysCapture = tap
            } else {
                throw NSError(
                    domain: "EchoNoteAudio",
                    code: -1402,
                    userInfo: [NSLocalizedDescriptionKey: "原生系统内录需要 macOS 14.2 及以上版本。"]
                )
            }
        }

        if mode == "mic" || mode == "dual" {
            let mic = MicrophoneCapture(ringBuffer: micRing, micLabel: micLabel)
            do {
                try mic.start()
                micCapture = mic
            } catch {
                stopCaptures()
                writer?.discard()
                throw error
            }
        }

        let t = DispatchSource.makeTimerSource(queue: mixerQueue)
        t.schedule(deadline: .now() + .milliseconds(kTickMs), repeating: .milliseconds(kTickMs))
        t.setEventHandler { [weak self] in
            self?.mixTick()
        }
        timer = t
        t.resume()

        var readyPayload: [String: Any] = [
            "type": "ready",
            "mode": mode,
            "sample_rate": Int(kTargetSampleRate),
            "waiting": waitingForTarget,
        ]
        if let targetBundleID, !targetBundleID.isEmpty {
            readyPayload["target_bundle"] = targetBundleID
        }
        emitJSON(readyPayload)
    }

    private func mixTick() {
        guard !finished else { return }
        if paused {
            sysRing.clear()
            micRing.clear()
            return
        }

        let sysChunk = (mode == "system" || mode == "dual") ? sysRing.pop(maxFrames: kFramesPerTick) : []
        let micChunk = (mode == "mic" || mode == "dual") ? micRing.pop(maxFrames: kFramesPerTick) : []

        var out = Array<Float>(repeating: 0, count: kFramesPerTick)
        if mode == "system" {
            for i in 0..<min(kFramesPerTick, sysChunk.count) {
                out[i] = sysChunk[i]
            }
        } else if mode == "mic" {
            for i in 0..<min(kFramesPerTick, micChunk.count) {
                out[i] = micChunk[i]
            }
        } else {
            for i in 0..<kFramesPerTick {
                let s = i < sysChunk.count ? sysChunk[i] : 0
                let m = i < micChunk.count ? micChunk[i] : 0
                let mixed = Double(s) * 0.85 + Double(m) * 0.95
                out[i] = Float(tanh(mixed))
            }
        }

        writer?.append(floatSamples: out)
        totalFramesWritten += Int64(kFramesPerTick)
        tickCount += 1

        if tickCount % 3 == 0 {
            let elapsed = Int(Double(totalFramesWritten) / kTargetSampleRate)
            let levels = computeSevenBandLevels(out)
            emitJSON([
                "type": "levels",
                "levels": levels,
                "elapsed": elapsed
            ])
        }
    }

    func setPaused(_ nextPaused: Bool) {
        mixerQueue.sync {
            guard !finished else { return }
            paused = nextPaused
            sysRing.clear()
            micRing.clear()
            let elapsed = Int(Double(totalFramesWritten) / kTargetSampleRate)
            emitJSON([
                "type": nextPaused ? "paused" : "resumed",
                "elapsed": elapsed
            ])
        }
    }

    private func stopCaptures() {
        micCapture?.stop()
        micCapture = nil
        if #available(macOS 14.2, *), let tap = sysCapture as? SystemAudioTapCapture {
            tap.stop()
        }
        sysCapture = nil
    }

    func abortWithError(_ message: String) {
        mixerQueue.sync {
            guard !finished else { return }
            finished = true
            timer?.cancel()
            timer = nil
            stopCaptures()
            writer?.finalize()
            emitError(code: "tap_error", message: message + " 已录部分保留在录音缓存中。")
        }
        exit(1)
    }

    func finish(cancel: Bool) {
        mixerQueue.sync {
            guard !finished else { return }
            finished = true
            timer?.cancel()
            timer = nil
            stopCaptures()

            if cancel {
                writer?.discard()
                emitJSON(["type": "cancelled"])
            } else {
                writer?.finalize()
                let duration = (Double(totalFramesWritten) / kTargetSampleRate * 100.0).rounded() / 100.0
                emitJSON([
                    "type": "stopped",
                    "path": outputPath,
                    "duration": duration
                ])
            }
        }
    }
}

// MARK: - CLI Entry

let args = CommandLine.arguments

if args.contains("--check-capabilities") {
    let supported: Bool
    if #available(macOS 14.2, *) {
        supported = true
    } else {
        supported = false
    }
    emitJSON([
        "supported": supported,
        "platform": "macos",
        "os_version": ProcessInfo.processInfo.operatingSystemVersionString,
        "modes": supported ? ["mic", "system", "dual"] : ["mic"],
        "per_app": supported,
    ])
    exit(0)
}

if args.contains("--list-apps") {
    let apps = listAudioTargetApps()
    if let data = try? JSONSerialization.data(withJSONObject: apps, options: []),
       let json = String(data: data, encoding: .utf8) {
        FileHandle.standardOutput.write(Data((json + "\n").utf8))
    } else {
        FileHandle.standardOutput.write(Data("[]\n".utf8))
    }
    exit(0)
}

func argValue(_ flag: String) -> String? {
    guard let idx = args.firstIndex(of: flag), idx + 1 < args.count else { return nil }
    return args[idx + 1]
}

let mode = argValue("--mode") ?? "dual"
guard ["mic", "system", "dual"].contains(mode) else {
    emitError(code: "invalid_mode", message: "不支持的录制模式: \(mode)")
    exit(2)
}

guard let outputPath = argValue("--output"), !outputPath.isEmpty else {
    emitError(code: "missing_output", message: "缺少 --output 输出文件路径")
    exit(2)
}

let micLabel = argValue("--mic-label")
let targetBundleID = argValue("--target-bundle")?.trimmingCharacters(in: .whitespacesAndNewlines)
let targetPID: pid_t? = argValue("--target-pid").flatMap { pid_t($0) }

let session = CaptureSession(
    mode: mode,
    outputPath: outputPath,
    micLabel: micLabel,
    targetBundleID: (targetBundleID?.isEmpty == false) ? targetBundleID : nil,
    targetPID: targetPID
)

// Ensure Core Audio tap & aggregate device are always cleaned up on SIGTERM / SIGINT
signal(SIGTERM, SIG_IGN)
signal(SIGINT, SIG_IGN)
let termSource = DispatchSource.makeSignalSource(signal: SIGTERM, queue: .global())
termSource.setEventHandler {
    session.finish(cancel: true)
    exit(0)
}
termSource.resume()

let intSource = DispatchSource.makeSignalSource(signal: SIGINT, queue: .global())
intSource.setEventHandler {
    session.finish(cancel: true)
    exit(0)
}
intSource.resume()

do {
    try session.start()
} catch {
    emitError(code: "start_failed", message: error.localizedDescription)
    exit(1)
}

// Read control commands on stdin until stop / cancel / EOF
while let rawLine = readLine(strippingNewline: true) {
    let trimmed = rawLine.trimmingCharacters(in: .whitespacesAndNewlines)
    if trimmed.isEmpty { continue }
    var cmd = trimmed.lowercased()
    if trimmed.hasPrefix("{"),
       let data = trimmed.data(using: .utf8),
       let obj = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
       let c = obj["cmd"] as? String {
        cmd = c.lowercased()
    }
    switch cmd {
    case "pause":
        session.setPaused(true)
    case "resume":
        session.setPaused(false)
    case "stop":
        session.finish(cancel: false)
        exit(0)
    case "cancel":
        session.finish(cancel: true)
        exit(0)
    default:
        break
    }
}

session.finish(cancel: false)
exit(0)
