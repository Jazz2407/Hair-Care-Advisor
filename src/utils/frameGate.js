// Lightweight frame-gating and tight-ROI cropping helpers for Continuous Counter Mode.
// Uses reusable offscreen canvases to avoid GC churn during ~5 FPS live camera gating.

export const DEFAULT_COUNTER_ROI = {
  x: 0.1,
  y: 0.28,
  w: 0.8,
  h: 0.44,
};

let sigCanvas = null;
let sigCtx = null;
const SIG_W = 64;
const SIG_H = 36;

function getSigContext() {
  if (typeof document === 'undefined') return null;
  if (!sigCanvas) {
    sigCanvas = document.createElement('canvas');
    sigCanvas.width = SIG_W;
    sigCanvas.height = SIG_H;
    sigCtx = sigCanvas.getContext('2d', { willReadFrequently: true });
  }
  return sigCtx;
}

/**
 * Downsample a video frame or canvas into a compact 64x36 grayscale signature (Uint8Array).
 */
export function sampleFrameSignature(source) {
  const ctx = getSigContext();
  if (!ctx || !source) return null;
  const sw = source.videoWidth || source.width || 0;
  const sh = source.videoHeight || source.height || 0;
  if (sw < 16 || sh < 16) return null;

  ctx.drawImage(source, 0, 0, SIG_W, SIG_H);
  const { data } = ctx.getImageData(0, 0, SIG_W, SIG_H);
  const gray = new Uint8Array(SIG_W * SIG_H);
  for (let i = 0, p = 0; i < gray.length; i += 1, p += 4) {
    // Fast integer luma approximation
    gray[i] = (data[p] * 3 + data[p + 1] * 4 + data[p + 2]) >> 3;
  }
  return gray;
}

/**
 * Normalized mean absolute difference between two frame signatures (0 = identical, 1 = completely different).
 */
export function computeFrameMotion(prevSig, nextSig) {
  if (!prevSig || !nextSig || prevSig.length !== nextSig.length) return 1;
  let diff = 0;
  for (let i = 0; i < prevSig.length; i += 1) {
    diff += Math.abs(prevSig[i] - nextSig[i]);
  }
  return diff / (prevSig.length * 255);
}

/**
 * Compute a fast Laplacian-variance sharpness score on a canvas (higher = sharper).
 * Downsamples to max 240px wide so it finishes in ~1-2 ms on mobile CPUs.
 */
export function computeSharpnessScore(canvas) {
  if (typeof document === 'undefined' || !canvas || canvas.width < 16 || canvas.height < 16) {
    return 0;
  }
  const scale = Math.min(1, 240 / canvas.width);
  const w = Math.max(16, Math.round(canvas.width * scale));
  const h = Math.max(16, Math.round(canvas.height * scale));

  const tmp = document.createElement('canvas');
  tmp.width = w;
  tmp.height = h;
  const ctx = tmp.getContext('2d', { willReadFrequently: true });
  ctx.drawImage(canvas, 0, 0, w, h);
  const { data } = ctx.getImageData(0, 0, w, h);

  const gray = new Uint8Array(w * h);
  for (let i = 0, p = 0; i < gray.length; i += 1, p += 4) {
    gray[i] = (data[p] * 3 + data[p + 1] * 4 + data[p + 2]) >> 3;
  }

  let sum = 0;
  let sumSq = 0;
  let count = 0;
  for (let y = 1; y < h - 1; y += 1) {
    const row = y * w;
    for (let x = 1; x < w - 1; x += 1) {
      const idx = row + x;
      const lap =
        gray[idx - 1] +
        gray[idx + 1] +
        gray[idx - w] +
        gray[idx + w] -
        4 * gray[idx];
      sum += lap;
      sumSq += lap * lap;
      count += 1;
    }
  }
  if (count === 0) return 0;
  const mean = sum / count;
  return sumSq / count - mean * mean;
}

/**
 * Crop a video element to the centered normalized ROI rectangle for fast OCR.
 */
export function cropVideoRoiToCanvas(video, roi = DEFAULT_COUNTER_ROI, maxDim = 768) {
  const vw = video?.videoWidth || 0;
  const vh = video?.videoHeight || 0;
  if (vw < 32 || vh < 32) return null;

  const sx = Math.max(0, Math.round(vw * roi.x));
  const sy = Math.max(0, Math.round(vh * roi.y));
  const sw = Math.max(32, Math.min(vw - sx, Math.round(vw * roi.w)));
  const sh = Math.max(32, Math.min(vh - sy, Math.round(vh * roi.h)));

  const scale = Math.min(1, maxDim / Math.max(sw, sh));
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(sw * scale));
  canvas.height = Math.max(1, Math.round(sh * scale));
  const ctx = canvas.getContext('2d');
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(video, sx, sy, sw, sh, 0, 0, canvas.width, canvas.height);
  return canvas;
}
