"""Persistent ONNX Style-Bert-VITS2 (lemondouble/hayakoe / JVNV) worker for expressive Japanese TTS.

Communicates over stdin/stdout using newline-delimited JSON so the Node.js API server
gets fast, natural, zero-monotone 44.1kHz Japanese speech with GPU (CUDA) acceleration
when available and automatic CPU fallback.
"""

from __future__ import annotations

import base64
import contextlib
import json
import os
import sys
import time
from pathlib import Path

os.environ.setdefault("HF_HUB_DISABLE_SYMLINKS_WARNING", "1")


def _configure_cuda_dlls() -> bool:
    """Adds pip-installed NVIDIA CUDA 12 / cuDNN 9 DLL directories to the Windows loader."""
    added = False
    site_dirs = [Path(p) for p in sys.path if p and Path(p).is_dir()]
    for base in site_dirs:
        nvidia_root = base / "nvidia"
        if not nvidia_root.is_dir():
            continue
        for bin_dir in nvidia_root.glob("*/bin"):
            if bin_dir.is_dir():
                try:
                    os.add_dll_directory(str(bin_dir))
                    os.environ["PATH"] = str(bin_dir) + os.pathsep + os.environ.get("PATH", "")
                    added = True
                except Exception:
                    pass
    return added


def _setup_runtime():
    _configure_cuda_dlls()
    import onnxruntime as ort
    import pyopenjtalk

    # Suppress verbose ONNX Runtime warnings to stderr only
    ort.set_default_logger_severity(3)

    # Preload CUDA/cuDNN DLLs if installed in site-packages
    cuda_ready = False
    if hasattr(ort, "preload_dlls"):
        try:
            with contextlib.redirect_stdout(sys.stderr):
                ort.preload_dlls(cuda=True, cudnn=True, msvc=True)
            cuda_ready = "CUDAExecutionProvider" in ort.get_available_providers()
        except Exception:
            cuda_ready = False

    # Compatibility shim: pyopenjtalk-plus returns pron='！' for '!' where hayakoe expects '、'
    orig_run_frontend = pyopenjtalk.run_frontend

    def patched_run_frontend(text: str):
        feats = orig_run_frontend(text)
        for f in feats:
            if f.get("pron") == "！":
                f["pron"] = "、"
        return feats

    pyopenjtalk.run_frontend = patched_run_frontend

    # Optimize ONNX session creation:
    # - Use ORT_ENABLE_BASIC for fast startup (~2-4s instead of ~60s graph fusion)
    # - Use CUDAExecutionProvider for FP32 synthesizer/duration_predictor when CUDA DLLs are loaded
    # - Keep INT8 bert_q8.onnx on CPUExecutionProvider with tuned thread count (faster than CUDA QLinear)
    orig_session = ort.InferenceSession
    active_providers: dict[str, list[str]] = {}

    def smart_session(path_or_bytes, sess_options=None, providers=None, **kwargs):
        name = Path(str(path_or_bytes)).name.lower()
        if sess_options is None:
            sess_options = ort.SessionOptions()
        sess_options.graph_optimization_level = ort.GraphOptimizationLevel.ORT_ENABLE_BASIC

        is_int8_bert = "bert_q8" in name
        if cuda_ready and not is_int8_bert:
            target_providers = ["CUDAExecutionProvider", "CPUExecutionProvider"]
        else:
            sess_options.intra_op_num_threads = min(8, max(2, (os.cpu_count() or 4) // 2))
            target_providers = ["CPUExecutionProvider"]

        try:
            sess = orig_session(
                path_or_bytes,
                sess_options=sess_options,
                providers=target_providers,
                **kwargs,
            )
        except Exception:
            sess = orig_session(
                path_or_bytes,
                sess_options=sess_options,
                providers=["CPUExecutionProvider"],
                **kwargs,
            )
        active_providers[name] = sess.get_providers()
        return sess

    ort.InferenceSession = smart_session
    return active_providers


def main() -> None:
    cache_dir = Path(
        os.environ.get("HAYAKOE_CACHE_DIR")
        or (Path.cwd() / ".hf-cache" / "hayakoe")
    )
    # If cached files already exist locally, prefer offline mode for instant zero-network startup
    if (cache_dir / "hf" / "models--lemondouble--hayakoe").is_dir():
        os.environ.setdefault("HF_HUB_OFFLINE", "1")

    active_providers = _setup_runtime()

    with contextlib.redirect_stdout(sys.stderr):
        from hayakoe import TTS
        from hayakoe.api.speaker import Speaker

        class CustomSafetensorsSpeaker(Speaker):
            """Runs Style-Bert-VITS2 JP-Extra .safetensors models using hayakoe's shared ONNX BERT."""

            def _predict_pauses(self, *args, **kwargs):
                return None

            def _batch_bert_pytorch(self, nlp_results):
                import torch

                return [torch.from_numpy(feat).float() for feat in self._batch_bert_onnx(nlp_results)]

            def _generate_pytorch(self, text, style_vec, sid, speed, sdp_ratio, noise, noise_w):
                import torch
                from hayakoe.models.infer_onnx import get_text_onnx

                net_g = self._ensure_pytorch_model()
                ja_bert, phones, tones, lang_ids = get_text_onnx(text, self._hps, self._bert_session)
                with torch.no_grad():
                    x = torch.from_numpy(phones).long().to(self._device).unsqueeze(0)
                    x_len = torch.LongTensor([phones.shape[0]]).to(self._device)
                    t = torch.from_numpy(tones).long().to(self._device).unsqueeze(0)
                    lang = torch.from_numpy(lang_ids).long().to(self._device).unsqueeze(0)
                    b = torch.from_numpy(ja_bert).float().to(self._device).unsqueeze(0)
                    sv = torch.from_numpy(style_vec).float().to(self._device).unsqueeze(0)
                    sid_t = torch.LongTensor([sid]).to(self._device)
                    out = net_g.infer(
                        x,
                        x_len,
                        sid_t,
                        t,
                        lang,
                        b,
                        style_vec=sv,
                        length_scale=speed,
                        sdp_ratio=sdp_ratio,
                        noise_scale=noise,
                        noise_scale_w=noise_w,
                    )
                    audio = out[0][0, 0].cpu().float().numpy()
                    durations = out[1].sum(2)[0, 0].cpu().float().numpy()
                    return audio, phones, durations

        tts = TTS(device="cpu", cache_dir=cache_dir)

    loaded_speakers: set[str] = set()

    def ensure_speaker(speaker_name: str):
        if speaker_name not in loaded_speakers:
            t0 = time.time()
            custom_dir = cache_dir / "custom" / speaker_name
            if (custom_dir / "config.json").is_file() and any(custom_dir.glob("*.safetensors")):
                with contextlib.redirect_stdout(sys.stderr):
                    if getattr(tts, "_bert_session", None) is None:
                        tts.load("amitaro_normal").prepare()
                        loaded_speakers.add("amitaro_normal")
                    spk = CustomSafetensorsSpeaker(
                        name=speaker_name,
                        model_dir=custom_dir,
                        device="cpu",
                        backend="pytorch",
                        bert_session=tts._bert_session,
                    )
                    spk._ensure_pytorch_model()
                    tts._speakers[speaker_name] = spk
                loaded_speakers.add(speaker_name)
                sys.stderr.write(
                    f"[SBV2 Worker] Loaded custom speaker {speaker_name} in {time.time() - t0:.2f}s (JP-Extra safetensors + ONNX BERT)\n"
                )
                sys.stderr.flush()
            else:
                with contextlib.redirect_stdout(sys.stderr):
                    tts.load(speaker_name).prepare()
                loaded_speakers.add(speaker_name)
                sys.stderr.write(
                    f"[SBV2 Worker] Loaded {speaker_name} in {time.time() - t0:.2f}s "
                    f"(providers={active_providers})\n"
                )
                sys.stderr.flush()
        return tts.speakers[speaker_name]

    def send(obj: dict) -> None:
        sys.stdout.write(json.dumps(obj, ensure_ascii=False) + "\n")
        sys.stdout.flush()

    send({"event": "ready", "cacheDir": str(cache_dir)})

    for raw_line in sys.stdin:
        line = raw_line.strip()
        if not line:
            continue
        req_id = None
        try:
            req = json.loads(line)
            req_id = req.get("id")
            cmd = req.get("cmd")

            if cmd == "ping":
                send({
                    "id": req_id,
                    "ok": True,
                    "loadedSpeakers": sorted(loaded_speakers),
                    "providers": active_providers,
                })
                continue

            if cmd == "warmup":
                spk_name = str(req.get("speaker") or "jvnv-F1-jp")
                ensure_speaker(spk_name)
                send({
                    "id": req_id,
                    "ok": True,
                    "speaker": spk_name,
                    "loadedSpeakers": sorted(loaded_speakers),
                    "providers": active_providers,
                })
                continue

            if cmd == "synthesize":
                text = str(req.get("text") or "").strip()
                if not text:
                    send({"id": req_id, "ok": False, "error": "empty text"})
                    continue

                spk_name = str(req.get("speaker") or "jvnv-F1-jp")
                style = str(req.get("style") or "Neutral")
                style_weight = float(req.get("styleWeight", 1.0))
                speed = float(req.get("speed", 1.02))
                sdp_ratio = float(req.get("sdpRatio", 0.22))
                noise = float(req.get("noise", 0.50))
                noise_w = float(req.get("noiseW", 0.68))
                pitch_scale = float(req.get("pitchScale", 1.0))
                intonation_scale = float(req.get("intonationScale", 1.0))

                speaker = ensure_speaker(spk_name)
                available_styles = getattr(speaker, "_style2id", None) or {}
                if available_styles and style not in available_styles:
                    style = "Neutral" if "Neutral" in available_styles else next(iter(available_styles.keys()))
                t0 = time.time()
                with contextlib.redirect_stdout(sys.stderr):
                    res = speaker.generate(
                        text,
                        style=style,
                        style_weight=style_weight,
                        speed=speed,
                        sdp_ratio=sdp_ratio,
                        noise=noise,
                        noise_w=noise_w,
                        pitch_scale=pitch_scale,
                        intonation_scale=intonation_scale,
                    )
                pcm_b64 = base64.b64encode(res.data.tobytes()).decode("ascii")
                send({
                    "id": req_id,
                    "ok": True,
                    "pcmInt16Base64": pcm_b64,
                    "sampleRate": int(res.sr),
                    "durationSec": float(len(res.data) / res.sr),
                    "genSec": float(time.time() - t0),
                    "speaker": spk_name,
                    "loadedSpeakers": sorted(loaded_speakers),
                    "providers": active_providers,
                })
                continue

            send({"id": req_id, "ok": False, "error": f"unknown cmd: {cmd}"})
        except Exception as exc:
            sys.stderr.write(f"[SBV2 Worker] ERROR ({req_id}): {exc}\n")
            sys.stderr.flush()
            send({"id": req_id, "ok": False, "error": str(exc)})


if __name__ == "__main__":
    main()
