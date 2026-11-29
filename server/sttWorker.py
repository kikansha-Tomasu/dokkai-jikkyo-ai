"""Persistent local offline Whisper STT worker for API-free live voice conversation.

Communicates over stdin/stdout using newline-delimited JSON so the Node.js API server
can transcribe 16kHz mono WAV audio from the browser microphone in ~0.3-1.0s with zero
API keys and zero external ffmpeg dependency (pure scipy + numpy + PyTorch transformers).
"""

from __future__ import annotations

import base64
import contextlib
import io
import json
import os
import sys
import time
from pathlib import Path

os.environ.setdefault("HF_HUB_DISABLE_SYMLINKS_WARNING", "1")
os.environ.setdefault("TOKENIZERS_PARALLELISM", "false")

DEFAULT_MODEL_ID = os.environ.get("LOCAL_STT_MODEL", "openai/whisper-small").strip() or "openai/whisper-small"
CACHE_DIR = Path(os.environ.get("LOCAL_STT_CACHE_DIR", str(Path.cwd() / ".hf-cache" / "stt")))

# Common Whisper hallucinations on near-silent mic noise in Japanese/English
HALLUCINATION_EXACT = {
    "ご視聴ありがとうございました",
    "ご視聴ありがとうございました。",
    "ご覧いただきありがとうございました",
    "ご覧いただきありがとうございました。",
    "チャンネル登録よろしくお願いします",
    "チャンネル登録よろしくお願いします。",
    "お疲れ様でした",
    "お疲れ様でした。",
    "お疲れさまでした",
    "お疲れさまでした。",
    "ありがとうございました",
    "ありがとうございました。",
    "字幕",
    "ん",
    "あ",
    "う",
    "thank you",
    "thank you.",
    "thanks for watching",
    "thanks for watching.",
    "you",
}

_processor = None
_model = None
_device = "cpu"
_dtype = None


def _ensure_model():
    global _processor, _model, _device, _dtype
    if _model is not None and _processor is not None:
        return _processor, _model, _device, _dtype

    CACHE_DIR.mkdir(parents=True, exist_ok=True)
    with contextlib.redirect_stdout(sys.stderr):
        import torch
        from transformers import WhisperForConditionalGeneration, WhisperProcessor

        use_cuda = torch.cuda.is_available()
        _device = "cuda" if use_cuda else "cpu"
        _dtype = torch.float16 if use_cuda else torch.float32

        t0 = time.perf_counter()
        print(f"[Local STT Worker] Loading {DEFAULT_MODEL_ID} on {_device} ({_dtype})...", file=sys.stderr, flush=True)
        _processor = WhisperProcessor.from_pretrained(DEFAULT_MODEL_ID, cache_dir=str(CACHE_DIR))
        _model = WhisperForConditionalGeneration.from_pretrained(
            DEFAULT_MODEL_ID,
            cache_dir=str(CACHE_DIR),
            dtype=_dtype,
        )
        _model.to(_device)
        _model.eval()
        elapsed = time.perf_counter() - t0
        print(f"[Local STT Worker] Ready in {elapsed:.1f}s ({DEFAULT_MODEL_ID} on {_device})", file=sys.stderr, flush=True)

    return _processor, _model, _device, _dtype


def _decode_wav_to_16k_float32(wav_bytes: bytes):
    import numpy as np
    from scipy.io import wavfile

    sr, data = wavfile.read(io.BytesIO(wav_bytes))
    # A crafted header can claim an absurd sample rate and make the resampler
    # allocate billions of samples. Reject it before any allocation happens.
    if not isinstance(sr, (int, np.integer)) or sr < 4000 or sr > 192000:
        raise ValueError(f"Unsupported WAV sample rate: {sr}")

    arr = np.asarray(data)
    num_frames = arr.shape[0]
    duration_sec = num_frames / float(sr)
    # Cap duration before normalizing/resampling: target_len is derived from the header and
    # must never be allowed to drive an unbounded np.linspace/np.interp.
    if duration_sec > 30:
        raise ValueError("Audio is too long (max 30 seconds)")
    max_source_samples = 192000 * 30
    if num_frames > max_source_samples:
        raise ValueError("Audio has too many samples")

    # Normalize integer PCM using original dtype BEFORE downmixing stereo to mono
    # (arr.mean(axis=1) promotes int16 -> float64 while keeping [-32768, 32767] scale).
    if np.issubdtype(arr.dtype, np.integer):
        info = np.iinfo(arr.dtype)
        if arr.dtype == np.uint8:
            arr = (arr.astype(np.float32) - 128.0) / 128.0
        else:
            arr = arr.astype(np.float32) / max(1.0, float(info.max))
    else:
        arr = arr.astype(np.float32)

    if arr.ndim == 2:
        arr = arr.mean(axis=1, dtype=np.float32)

    arr = np.clip(arr, -1.0, 1.0)

    # Linear resample to 16,000 Hz if needed
    target_sr = 16000
    if sr != target_sr and len(arr) > 1:
        target_len = max(1, int(round(len(arr) * target_sr / float(sr))))
        if target_len > 16000 * 30:
            raise ValueError("Resampled audio is too long")
        x_old = np.linspace(0.0, 1.0, num=len(arr), endpoint=False)
        x_new = np.linspace(0.0, 1.0, num=target_len, endpoint=False)
        arr = np.interp(x_new, x_old, arr).astype(np.float32)

    rms = float(np.sqrt(np.mean(np.square(arr)))) if len(arr) > 0 else 0.0
    return arr, duration_sec, rms


def _transcribe(audio_b64: str, language: str = "ja") -> dict:
    import torch

    wav_bytes = base64.b64decode(audio_b64)
    samples, duration_sec, rms = _decode_wav_to_16k_float32(wav_bytes)

    if len(samples) < 1600 or duration_sec < 0.15 or rms < 0.003:
        return {
            "text": "",
            "durationSec": round(duration_sec, 2),
            "model": DEFAULT_MODEL_ID,
            "device": _device,
        }

    # Cap at 28 seconds so single-chunk Whisper never overflows 30s window
    max_samples = 16000 * 28
    if len(samples) > max_samples:
        samples = samples[:max_samples]

    processor, model, device, dtype = _ensure_model()

    inputs = processor(samples, sampling_rate=16000, return_tensors="pt")
    input_features = inputs.input_features.to(device=device, dtype=dtype)

    gen_kwargs = {
        "task": "transcribe",
        "max_new_tokens": 128,
        "no_repeat_ngram_size": 3,
        "condition_on_prev_tokens": False,
    }
    lang_clean = (language or "ja").strip().lower()
    if lang_clean in ("ja", "en"):
        gen_kwargs["language"] = lang_clean
    if lang_clean == "ja":
        try:
            prompt_text = (
                "大学入試の現代文・古文・漢文・英語の質問です。"
                "問1、問2、問3、1番、2番、3番、4番、選択肢、ダメな理由、正解、根拠、傍線部、対比、指示語。"
            )
            prompt_ids = processor.get_prompt_ids(prompt_text, return_tensors="pt")
            gen_kwargs["prompt_ids"] = prompt_ids.to(device)
        except Exception:
            pass

    with torch.no_grad():
        predicted_ids = model.generate(input_features, **gen_kwargs)

    text = processor.batch_decode(predicted_ids, skip_special_tokens=True)[0].strip()

    # Filter out known Whisper silence hallucinations on short/quiet clips
    norm_low = text.lower().strip(" 。、.,!?！？…")
    if (
        not text
        or text in HALLUCINATION_EXACT
        or norm_low in HALLUCINATION_EXACT
        or (rms < 0.012 and len(text) <= 2)
    ):
        text = ""

    return {
        "text": text,
        "durationSec": round(duration_sec, 2),
        "model": DEFAULT_MODEL_ID,
        "device": device,
    }


def main():
    # Force UTF-8 on Windows stdio
    try:
        sys.stdin.reconfigure(encoding="utf-8")
        sys.stdout.reconfigure(encoding="utf-8")
        sys.stderr.reconfigure(encoding="utf-8")
    except Exception:
        pass

    print(json.dumps({"event": "ready", "model": DEFAULT_MODEL_ID}, ensure_ascii=False), flush=True)

    for raw_line in sys.stdin:
        line = raw_line.strip()
        if not line:
            continue
        req_id = None
        try:
            req = json.loads(line)
            req_id = req.get("id")
            cmd = req.get("cmd")
            if cmd == "warmup":
                _ensure_model()
                resp = {"id": req_id, "ok": True, "model": DEFAULT_MODEL_ID, "device": _device}
            elif cmd == "transcribe":
                result = _transcribe(req.get("audioBase64", ""), req.get("language", "ja"))
                resp = {"id": req_id, "ok": True, **result}
            else:
                resp = {"id": req_id, "ok": False, "error": f"Unknown command: {cmd}"}
        except Exception as exc:
            resp = {"id": req_id, "ok": False, "error": str(exc)}
        print(json.dumps(resp, ensure_ascii=False), flush=True)


if __name__ == "__main__":
    main()
