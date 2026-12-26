"""
FreshBeep Hybrid Fallback Service — GLM-OCR (0.9B, MIT License) via Ollama.

Run locally on your computer (after `ollama pull glm-ocr:q8_0`):
    pip install fastapi uvicorn pillow
    uvicorn server.glm_ocr_service:app --host 0.0.0.0 --port 8090

Or point FreshBeep's frontend to it with:
    VITE_GLM_OCR_ENDPOINT=http://localhost:8090/api/ocr/glm

Photos are processed in memory and never written to disk.
"""

from __future__ import annotations

import base64
import io
import os
import time
import urllib.request
import json
from typing import Any

from fastapi import FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel
from PIL import Image, ImageOps

OLLAMA_URL = os.environ.get("OLLAMA_URL", "http://127.0.0.1:11434").rstrip("/")
GLM_MODEL = os.environ.get("GLM_OCR_MODEL", "glm-ocr:q8_0")
MAX_SIDE = int(os.environ.get("GLM_MAX_SIDE", "1024"))
NUM_PREDICT = int(os.environ.get("GLM_NUM_PREDICT", "180"))
REQUEST_TIMEOUT = int(os.environ.get("GLM_TIMEOUT_SEC", "90"))

app = FastAPI(title="FreshBeep GLM-OCR Service", version="1.0.0")

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=False,
    allow_methods=["GET", "POST", "OPTIONS"],
    allow_headers=["*"],
)


class OcrRequest(BaseModel):
    image: str  # data URL (data:image/...;base64,...) or raw base64 string
    rotateDeg: int = 0  # optional clockwise rotation (0, 90, 180, 270)
    prompt: str = "Text Recognition:"


def _decode_image_b64(raw: str, rotate_deg: int = 0) -> str:
    payload = raw.split(",", 1)[1] if "," in raw else raw
    try:
        img_bytes = base64.b64decode(payload, validate=False)
        img = Image.open(io.BytesIO(img_bytes))
        img = ImageOps.exif_transpose(img).convert("RGB")
    except Exception as exc:
        raise HTTPException(status_code=400, detail=f"Invalid image payload: {exc}") from exc

    if rotate_deg in (90, 180, 270):
        # PIL rotates counter-clockwise; negate for clockwise degrees
        img = img.rotate(-rotate_deg, expand=True, fillcolor=(255, 255, 255))

    if max(img.size) > MAX_SIDE:
        img.thumbnail((MAX_SIDE, MAX_SIDE), Image.LANCZOS)

    buf = io.BytesIO()
    img.save(buf, format="JPEG", quality=92)
    return base64.b64encode(buf.getvalue()).decode("ascii")


def _call_ollama(image_b64: str, prompt: str) -> str:
    body = json.dumps(
        {
            "model": GLM_MODEL,
            "prompt": prompt,
            "images": [image_b64],
            "stream": False,
            "options": {
                "temperature": 0,
                "num_predict": NUM_PREDICT,
            },
        }
    ).encode("utf-8")

    req = urllib.request.Request(
        f"{OLLAMA_URL}/api/generate",
        data=body,
        headers={"Content-Type": "application/json"},
        method="POST",
    )
    try:
        with urllib.request.urlopen(req, timeout=REQUEST_TIMEOUT) as resp:
            data: dict[str, Any] = json.loads(resp.read().decode("utf-8"))
            return str(data.get("response", "")).strip()
    except Exception as exc:
        raise HTTPException(status_code=502, detail=f"Ollama GLM-OCR error: {exc}") from exc


@app.get("/health")
def health() -> dict[str, Any]:
    return {"ok": True, "model": GLM_MODEL, "ollama": OLLAMA_URL}


@app.post("/api/ocr/glm")
def ocr_glm(req: OcrRequest) -> dict[str, Any]:
    t0 = time.time()
    image_b64 = _decode_image_b64(req.image, req.rotateDeg)
    text = _call_ollama(image_b64, req.prompt or "Text Recognition:")
    return {
        "text": text,
        "engine": f"GLM-OCR ({GLM_MODEL})",
        "elapsedMs": int((time.time() - t0) * 1000),
    }
