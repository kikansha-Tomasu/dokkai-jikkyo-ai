"""Persistent RapidOCR worker for 100% local, API-key-free Japanese & English exam OCR.

Accepts newline-delimited JSON requests over stdin and returns ordered OCR lines with
normalized 0..1000 bounding boxes [ymin, xmin, ymax, xmax] for both horizontal (English)
and vertical (Japanese modern/classical/Kanbun) university entrance exam sheets.
"""

from __future__ import annotations

import base64
import contextlib
import io
import json
import os
import sys
import time
from typing import Any

os.environ.setdefault("HF_HUB_DISABLE_SYMLINKS_WARNING", "1")


def _load_ocr():
    with contextlib.redirect_stdout(sys.stderr):
        from rapidocr import RapidOCR
        return RapidOCR()


# Reject decompression bombs before Pillow allocates the full pixel buffer.
MAX_PAGE_PIXELS = 20_000_000


def _extract_page(ocr: Any, page_index: int, image_b64: str) -> dict[str, Any]:
    from PIL import Image
    import numpy as np

    Image.MAX_IMAGE_PIXELS = MAX_PAGE_PIXELS
    raw = base64.b64decode(image_b64)
    with Image.open(io.BytesIO(raw)) as opened:
        width, height = opened.size
        if width <= 0 or height <= 0 or width * height > MAX_PAGE_PIXELS:
            raise ValueError(f"Image dimensions are too large: {width}x{height}")
        img = opened.convert("RGB")
    arr = np.array(img)

    with contextlib.redirect_stdout(sys.stderr):
        res = ocr(arr)

    lines: list[dict[str, Any]] = []
    boxes = getattr(res, "boxes", None)
    txts = getattr(res, "txts", None)
    scores = getattr(res, "scores", None)

    if boxes is not None and txts is not None:
        for idx, (box, text) in enumerate(zip(boxes, txts)):
            clean_text = str(text or "").strip()
            if not clean_text:
                continue
            xs = [float(pt[0]) for pt in box]
            ys = [float(pt[1]) for pt in box]
            px_min_x, px_max_x = min(xs), max(xs)
            px_min_y, px_max_y = min(ys), max(ys)
            box_w = max(1.0, px_max_x - px_min_x)
            box_h = max(1.0, px_max_y - px_min_y)

            ymin = max(0, min(1000, round(px_min_y / height * 1000, 1)))
            xmin = max(0, min(1000, round(px_min_x / width * 1000, 1)))
            ymax = max(0, min(1000, round(px_max_y / height * 1000, 1)))
            xmax = max(0, min(1000, round(px_max_x / width * 1000, 1)))

            is_vertical = (box_h > box_w * 1.45) and (len(clean_text) >= 2)
            score = float(scores[idx]) if scores is not None and idx < len(scores) else 0.9

            lines.append({
                "text": clean_text,
                "box_2d": [ymin, xmin, ymax, xmax],
                "score": round(score, 3),
                "isVertical": is_vertical,
            })

    # Determine dominant writing direction on this page
    vert_chars = sum(len(l["text"]) for l in lines if l["isVertical"])
    horiz_chars = sum(len(l["text"]) for l in lines if not l["isVertical"])
    detected_direction = "vertical" if vert_chars > horiz_chars * 0.45 and vert_chars >= 20 else "horizontal"

    # Sort lines in natural exam reading order:
    # - For mixed vertical passage + horizontal questions (standard JP exam):
    #   vertical columns right-to-left (x desc, then y asc), followed by horizontal lines top-to-bottom (y asc, x asc).
    # - For pure horizontal pages: top-to-bottom, left-to-right within the same row band.
    if detected_direction == "vertical":
        vert_lines = [l for l in lines if l["isVertical"]]
        horiz_lines = [l for l in lines if not l["isVertical"]]
        # Group vertical lines into columns by center x (descending: right-to-left)
        vert_lines.sort(key=lambda l: (-round((l["box_2d"][1] + l["box_2d"][3]) / 2 / 22), l["box_2d"][0]))
        # Split horizontal lines into header (above vertical passage) vs footer/questions (below)
        min_vert_y = min((l["box_2d"][0] for l in vert_lines), default=1000)
        top_horiz = [l for l in horiz_lines if l["box_2d"][2] <= min_vert_y + 20]
        bottom_horiz = [l for l in horiz_lines if l["box_2d"][2] > min_vert_y + 20]
        top_horiz.sort(key=lambda l: (round(l["box_2d"][0] / 18), l["box_2d"][1]))
        bottom_horiz.sort(key=lambda l: (round(l["box_2d"][0] / 18), l["box_2d"][1]))
        ordered = top_horiz + vert_lines + bottom_horiz
    else:
        ordered = sorted(lines, key=lambda l: (round(l["box_2d"][0] / 18), l["box_2d"][1]))

    full_text = "\n".join(l["text"] for l in ordered)
    return {
        "pageIndex": page_index,
        "width": width,
        "height": height,
        "detectedDirection": detected_direction,
        "lines": ordered,
        "fullText": full_text,
    }


def main() -> None:
    def send(obj: dict[str, Any]) -> None:
        sys.stdout.write(json.dumps(obj, ensure_ascii=False) + "\n")
        sys.stdout.flush()

    ocr_instance = None

    def get_ocr():
        nonlocal ocr_instance
        if ocr_instance is None:
            t0 = time.time()
            ocr_instance = _load_ocr()
            sys.stderr.write(f"[Local OCR] RapidOCR ready in {time.time() - t0:.2f}s\n")
            sys.stderr.flush()
        return ocr_instance

    send({"event": "ready"})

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
                send({"id": req_id, "ok": True, "loaded": ocr_instance is not None})
                continue

            if cmd == "ocr":
                pages = req.get("pages") or []
                ocr = get_ocr()
                results = []
                for p in pages:
                    page_idx = int(p.get("pageIndex", 0))
                    img_b64 = str(p.get("imageBase64") or "")
                    if not img_b64:
                        continue
                    results.append(_extract_page(ocr, page_idx, img_b64))
                send({"id": req_id, "ok": True, "pages": results})
                continue

            send({"id": req_id, "ok": False, "error": f"unknown cmd: {cmd}"})
        except Exception as exc:
            send({"id": req_id, "ok": False, "error": str(exc)})


if __name__ == "__main__":
    main()
