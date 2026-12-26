"""
FreshBeep Hybrid Fallback Service — GLM-OCR (0.9B, MIT License) via Ollama.

Run locally on your computer (after `ollama pull glm-ocr:q8_0`):
    pip install fastapi uvicorn pillow
    uvicorn server.glm_ocr_service:app --host 0.0.0.0 --port 8090

Or point FreshBeep's frontend to it with:
    VITE_GLM_OCR_ENDPOINT=http://localhost:8090/api/ocr/glm

Security env vars (recommended for production):
    GLM_API_KEY=...                     # Optional Bearer token required on /api/ocr/glm
    GLM_ALLOWED_ORIGINS=https://...     # Comma-separated CORS allowlist
    GLM_MAX_IMAGE_BYTES=5242880         # Max decoded image size (default 5 MB)
    GLM_RATE_LIMIT_PER_MIN=30           # Max requests/minute per client IP

Photos are processed in memory and never written to disk.
"""

from __future__ import annotations

import base64
import io
import json
import os
import time
import urllib.request
from collections import defaultdict, deque
from typing import Any

from fastapi import FastAPI, Header, HTTPException, Request
from fastapi.middleware.cors import CORSMiddleware
from PIL import Image, ImageOps
from pydantic import BaseModel

OLLAMA_URL = os.environ.get("OLLAMA_URL", "http://127.0.0.1:11434").rstrip("/")
GLM_MODEL = os.environ.get("GLM_OCR_MODEL", "glm-ocr:q8_0")
MAX_SIDE = int(os.environ.get("GLM_MAX_SIDE", "1024"))
NUM_PREDICT = int(os.environ.get("GLM_NUM_PREDICT", "180"))
REQUEST_TIMEOUT = int(os.environ.get("GLM_TIMEOUT_SEC", "90"))
MAX_IMAGE_BYTES = int(os.environ.get("GLM_MAX_IMAGE_BYTES", str(5 * 1024 * 1024)))
API_KEY = os.environ.get("GLM_API_KEY", "").strip()
RATE_LIMIT_PER_MIN = int(os.environ.get("GLM_RATE_LIMIT_PER_MIN", "30"))

_default_origins = (
    "http://localhost:5173,"
    "http://127.0.0.1:5173,"
    "https://freshbeep-819311021850.asia-southeast1.run.app"
)
ALLOWED_ORIGINS = [
    o.strip() for o in os.environ.get("GLM_ALLOWED_ORIGINS", _default_origins).split(",") if o.strip()
]

# Server-side prompt allowlist (prevents arbitrary prompt injection from clients)
PROMPT_ALLOWLIST = {
    "text": "Text Recognition:",
}

_rate_buckets: dict[str, deque[float]] = defaultdict(deque)

app = FastAPI(title="FreshBeep GLM-OCR Service", version="1.1.0")

app.add_middleware(
    CORSMiddleware,
    allow_origins=ALLOWED_ORIGINS,
    allow_credentials=False,
    allow_methods=["GET", "POST", "OPTIONS"],
    allow_headers=["Content-Type", "Authorization"],
)


class OcrRequest(BaseModel):
    image: str  # data URL (data:image/...;base64,...) or raw base64 string
    rotateDeg: int = 0  # optional clockwise rotation (0, 90, 180, 270)
    mode: str = "text"


def _check_auth(authorization: str | None) -> None:
    if not API_KEY:
        return
    if not authorization or not authorization.startswith("Bearer "):
        raise HTTPException(status_code=401, detail="Missing Bearer token")
    token = authorization.removeprefix("Bearer ").strip()
    if token != API_KEY:
        raise HTTPException(status_code=403, detail="Invalid API key")


def _check_rate_limit(client_ip: str) -> None:
    now = time.monotonic()
    bucket = _rate_buckets[client_ip]
    cutoff = now - 60.0
    while bucket and bucket[0] < cutoff:
        bucket.popleft()
    if len(bucket) >= RATE_LIMIT_PER_MIN:
        raise HTTPException(status_code=429, detail="Rate limit exceeded. Try again shortly.")
    bucket.append(now)


def _decode_image_b64(raw: str, rotate_deg: int = 0) -> str:
    payload = raw.split(",", 1)[1] if "," in raw else raw
    # Reject obviously oversized base64 strings before decoding
    max_b64_len = int(MAX_IMAGE_BYTES * 4 / 3) + 16
    if len(payload) > max_b64_len:
        raise HTTPException(status_code=413, detail=f"Image exceeds max size of {MAX_IMAGE_BYTES} bytes")
    try:
        img_bytes = base64.b64decode(payload, validate=False)
        if len(img_bytes) > MAX_IMAGE_BYTES:
            raise HTTPException(status_code=413, detail=f"Image exceeds max size of {MAX_IMAGE_BYTES} bytes")
        img = Image.open(io.BytesIO(img_bytes))
        img = ImageOps.exif_transpose(img).convert("RGB")
    except HTTPException:
        raise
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
    return {"ok": True, "model": GLM_MODEL, "authRequired": bool(API_KEY)}


@app.post("/api/ocr/glm")
def ocr_glm(req: OcrRequest, request: Request, authorization: str | None = Header(default=None)) -> dict[str, Any]:
    _check_auth(authorization)
    client_ip = request.client.host if request.client else "unknown"
    _check_rate_limit(client_ip)

    prompt = PROMPT_ALLOWLIST.get(req.mode, PROMPT_ALLOWLIST["text"])
    t0 = time.time()
    image_b64 = _decode_image_b64(req.image, req.rotateDeg)
    text = _call_ollama(image_b64, prompt)
    return {
        "text": text,
        "engine": f"GLM-OCR ({GLM_MODEL})",
        "elapsedMs": int((time.time() - t0) * 1000),
    }
