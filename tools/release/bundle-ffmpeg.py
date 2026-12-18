#!/usr/bin/env python3
"""Copy Homebrew FFmpeg and its non-system Mach-O dependencies into staging."""
import shutil, subprocess, sys
from collections import deque
from pathlib import Path
src = Path(shutil.which('ffmpeg') or '').resolve()
if not src.is_file(): raise SystemExit('ffmpeg not found')
dest = Path(sys.argv[1]); bindir = dest / 'bin'; libdir = dest / 'lib'
bindir.mkdir(parents=True, exist_ok=True); libdir.mkdir(parents=True, exist_ok=True)
queue = deque([(src, bindir / 'ffmpeg')]); seen = {}; names = {}
while queue:
    original, target = queue.popleft()
    original = original.resolve()
    if original in seen: continue
    if target.name in names and names[target.name] != original: raise SystemExit(f'duplicate library name: {target.name}')
    names[target.name] = original; seen[original] = target
    shutil.copy2(original, target); target.chmod(0o755)
    output = subprocess.check_output(['otool', '-L', str(original)], text=True)
    for line in output.splitlines()[1:]:
        dep = line.strip().split(' (', 1)[0]
        if dep.startswith(('/usr/lib/', '/System/Library/')): continue
        if dep.startswith('@'): raise SystemExit(f'unresolved dependency {dep} in {original}')
        source = Path(dep)
        if not source.exists(): raise SystemExit(f'missing dependency: {dep}')
        library = libdir / source.name
        queue.append((source, library))
        replacement = ('@executable_path/../lib/' if target.parent == bindir else '@loader_path/') + source.name
        subprocess.run(['install_name_tool', '-change', dep, replacement, str(target)], check=True)
    if target.parent == libdir:
        subprocess.run(['install_name_tool', '-id', '@loader_path/' + target.name, str(target)], check=True)
for target in seen.values(): subprocess.run(['codesign', '--force', '--sign', '-', str(target)], check=True, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
print(f'Bundled ffmpeg with {len(seen) - 1} libraries')
