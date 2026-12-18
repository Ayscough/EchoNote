#!/usr/bin/env python3
"""Step 1-3 probe: ASR text followed by Qwen3 ForcedAligner."""
from pathlib import Path
import json
import time
import torch
import soundfile as sf
from transformers import AutoProcessor, AutoModelForMultimodalLM, AutoModelForTokenClassification

AUDIO = Path('/mnt/e/meeting-asr/benchmark/preprocessed/test.16k_mono.wav')
ASR = Path('/mnt/e/models/Qwen3-ASR-1.7B-hf')
ALIGNER = Path('/mnt/e/models/Qwen3-ForcedAligner-0.6B-hf')
OUT = Path('/mnt/e/meeting-asr/benchmark/alignment_probe')
OUT.mkdir(parents=True, exist_ok=True)

wav, sr = sf.read(AUDIO, dtype='float32', always_2d=False)
wav = wav[:30 * 16000]
if sr != 16000:
    raise RuntimeError(sr)

def mem():
    if not torch.cuda.is_available(): return {}
    return {'allocated': torch.cuda.memory_allocated(), 'max_allocated': torch.cuda.max_memory_allocated(), 'reserved': torch.cuda.memory_reserved(), 'max_reserved': torch.cuda.max_memory_reserved()}

start = time.perf_counter()
asr_processor = AutoProcessor.from_pretrained(ASR, local_files_only=True)
asr_model = AutoModelForMultimodalLM.from_pretrained(ASR, dtype=torch.bfloat16, device_map='auto', local_files_only=True)
asr_model.eval()
asr_load = time.perf_counter() - start
inputs = asr_processor.apply_transcription_request(audio=wav, language='Chinese')
inputs = inputs.to(asr_model.device, asr_model.dtype)
with torch.inference_mode():
    output = asr_model.generate(**inputs, do_sample=False, num_beams=1, max_new_tokens=1024)
ids = output[:, inputs['input_ids'].shape[1]:]
parsed = asr_processor.decode(ids, return_format='parsed')[0]
transcript = parsed['transcription']
print('ASR:', transcript)

align_start = time.perf_counter()
aligner_processor = AutoProcessor.from_pretrained(ALIGNER, local_files_only=True)
aligner_model = AutoModelForTokenClassification.from_pretrained(ALIGNER, dtype=torch.bfloat16, device_map='auto', local_files_only=True)
aligner_model.eval()
aligner_load = time.perf_counter() - align_start
align_inputs, word_lists = aligner_processor.prepare_forced_aligner_inputs(audio=wav, transcript=transcript, language='Chinese')
align_inputs = align_inputs.to(aligner_model.device, aligner_model.dtype)
with torch.inference_mode():
    align_outputs = aligner_model(**align_inputs)
aligned = aligner_processor.decode_forced_alignment(logits=align_outputs.logits, input_ids=align_inputs['input_ids'], word_lists=word_lists, timestamp_token_id=aligner_model.config.timestamp_token_id)[0]
align_seconds = time.perf_counter() - align_start

result = {'audio_seconds': len(wav) / sr, 'asr_load_seconds': asr_load, 'aligner_load_and_inference_seconds': align_seconds, 'transcript': transcript, 'unit_count': len(aligned), 'units': aligned, 'models_resident_gpu_metrics': mem(), 'model_config': {'timestamp_token_id': int(aligner_model.config.timestamp_token_id), 'timestamp_segment_time': float(aligner_model.config.timestamp_segment_time)}}
(OUT / 'alignment_probe.json').write_text(json.dumps(result, ensure_ascii=False, indent=2), encoding='utf-8')
print(json.dumps(result, ensure_ascii=False, indent=2))
