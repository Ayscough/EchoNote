"""Single executable entry point for the macOS packaged backend."""
import os
import sys


def main():
    mode = sys.argv.pop(1) if len(sys.argv) > 1 else 'server'
    if mode == 'asr':
        import runpy
        runpy.run_module('backend.macos_asr', run_name='__main__')
    elif mode == 'speakers':
        from pathlib import Path
        from backend.speaker_refine import run
        run(*map(Path, sys.argv[1:5]), int(sys.argv[5]))
    elif mode == 'yt-dlp':
        import yt_dlp
        yt_dlp.main()
    elif mode == 'model-download':
        from huggingface_hub import snapshot_download
        snapshot_download(repo_id=sys.argv[1], local_dir=sys.argv[2])
    elif mode == 'model-verify':
        import mlx.core as mx
        from mlx_audio.stt import load
        model = load(sys.argv[1])
        model.set_dtype(mx.float16)
        mx.eval(model.parameters())
    elif mode == 'server':
        import uvicorn
        from backend.app import app
        uvicorn.run(app, host='127.0.0.1', port=int(os.environ.get('PORT', '8000')))
    else:
        raise SystemExit('Unknown sidecar operation')


if __name__ == '__main__':
    import multiprocessing
    multiprocessing.freeze_support()
    main()
