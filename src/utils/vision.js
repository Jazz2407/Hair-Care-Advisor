import { BrowserMultiFormatReader } from '@zxing/browser';
import { parseExpiryFromOCR } from './dateParser';

// Manage ONNX sessions with eviction so low-RAM mobile devices never hold 3 models in memory simultaneously.
let activeMobileKey = '';
let activeMobilePromise = null;
let paddleServerServicePromise = null;

async function destroyQuietly(promise) {
  if (!promise) return;
  try {
    const svc = await promise;
    await svc?.destroy?.();
  } catch {
    // Ignore destroy errors during eviction
  }
}

async function getMobilePaddle(kind) {
  if (activeMobileKey === kind && activeMobilePromise) {
    return activeMobilePromise;
  }
  const prev = activeMobilePromise;
  activeMobileKey = kind;
  activeMobilePromise = (async () => {
    await destroyQuietly(prev);
    const mod = await import('ppu-paddle-ocr/web');
    const service =
      kind === 'v4'
        ? new mod.PaddleOcrService({ model: mod.V4_EN_MOBILE_MODEL })
        : new mod.PaddleOcrService({
            model: mod.V5_EN_MOBILE_MODEL,
            detection: {
              boxThreshold: 0.3,
              minimumAreaThreshold: 12,
              unclipRatio: 1.8,
              maxSideLength: 768,
            },
          });
    await service.initialize();
    return service;
  })().catch((err) => {
    if (activeMobileKey === kind) {
      activeMobileKey = '';
      activeMobilePromise = null;
    }
    throw err;
  });
  return activeMobilePromise;
}

async function getPaddleService() {
  return getMobilePaddle('v5');
}

async function getPaddleV4Service() {
  return getMobilePaddle('v4');
}

async function getPaddleServerService() {
  // Release any resident mobile session before loading the ~165 MB HD server model
  if (activeMobilePromise) {
    await destroyQuietly(activeMobilePromise);
    activeMobileKey = '';
    activeMobilePromise = null;
  }
  if (!paddleServerServicePromise) {
    paddleServerServicePromise = (async () => {
      const { PaddleOcrService, V5_EN_SERVER_MODEL } = await import('ppu-paddle-ocr/web');
      const service = new PaddleOcrService({
        model: V5_EN_SERVER_MODEL,
      });
      await service.initialize();
      return service;
    })().catch((err) => {
      paddleServerServicePromise = null;
      throw err;
    });
  }
  return paddleServerServicePromise;
}

async function releasePaddleServerService() {
  const prev = paddleServerServicePromise;
  paddleServerServicePromise = null;
  await destroyQuietly(prev);
}

/**
 * Attempt barcode detection from an image element or canvas.
 * Uses native BarcodeDetector when available, then falls back to @zxing/browser.
 */
export async function detectBarcodeFromElement(imgOrCanvas) {
  // 1) Native BarcodeDetector (Chromium, Android Chrome)
  if (typeof window !== 'undefined' && 'BarcodeDetector' in window) {
    try {
      const detector = new window.BarcodeDetector({
        formats: ['ean_13', 'ean_8', 'upc_a', 'upc_e', 'code_128', 'code_39', 'qr_code'],
      });
      const results = await detector.detect(imgOrCanvas);
      if (results && results.length > 0 && results[0].rawValue) {
        return results[0].rawValue.trim();
      }
    } catch {
      // Fall through to ZXing
    }
  }

  // 2) Cross-browser @zxing/browser fallback
  try {
    const reader = new BrowserMultiFormatReader();
    let result = null;
    if (imgOrCanvas instanceof HTMLCanvasElement) {
      result = await reader.decodeFromCanvas(imgOrCanvas);
    } else {
      result = await reader.decodeFromImageElement(imgOrCanvas);
    }
    if (result?.getText()) {
      return result.getText().trim();
    }
  } catch {
    // No barcode visible in frame
  }
  return '';
}

function loadImageElement(src) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => resolve(img);
    img.onerror = reject;
    img.src = src;
  });
}

/**
 * Rotate a natural color image onto a canvas (preserving natural gradients for neural OCR).
 */
function imageToRotatedCanvas(img, angleDeg = 0, maxDim = 1400) {
  const natW = img.naturalWidth || img.width;
  const natH = img.naturalHeight || img.height;
  const scale = Math.min(1, maxDim / Math.max(natW, natH));
  const w = Math.max(1, Math.round(natW * scale));
  const h = Math.max(1, Math.round(natH * scale));
  const swap = angleDeg === 90 || angleDeg === 270;

  const canvas = document.createElement('canvas');
  canvas.width = swap ? h : w;
  canvas.height = swap ? w : h;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.translate(canvas.width / 2, canvas.height / 2);
  ctx.rotate((angleDeg * Math.PI) / 180);
  ctx.drawImage(img, -w / 2, -h / 2, w, h);
  return canvas;
}

/**
 * Return a rotated copy of any image data URL (used by the manual "Rotate 90° & Re-scan" button).
 */
export async function rotateImageDataUrl(imageSrc, angleDeg = 90) {
  const img = await loadImageElement(imageSrc);
  const canvas = imageToRotatedCanvas(img, angleDeg, 1280);
  return canvas.toDataURL('image/jpeg', 0.9);
}

/**
 * Downscale large mobile camera shots (e.g. 4000x3000) once up front so decoding,
 * barcode lookup, and OCR stay fast and avoid mobile memory spikes.
 */
export async function downscaleImageDataUrl(imageSrc, maxDim = 1024) {
  const img = await loadImageElement(imageSrc);
  const natW = img.naturalWidth || img.width;
  const natH = img.naturalHeight || img.height;
  if (Math.max(natW, natH) <= maxDim) {
    return imageSrc;
  }
  const canvas = imageToRotatedCanvas(img, 0, maxDim);
  return canvas.toDataURL('image/jpeg', 0.88);
}

function scoreOCR(text) {
  const parsed = parseExpiryFromOCR(text);
  let score = 0;
  if (parsed.confidence === 'high') score += 100;
  else if (parsed.confidence === 'medium') score += 50;
  if (parsed.mfdDate) score += 30;
  if (parsed.rule === 'date-pair' || parsed.rule === 'explicit-expiry' || parsed.rule === 'mfd-plus-duration') {
    score += 25;
  }
  // Tie-breaker: prefer frames that contain date-like digits over clock/instruction noise
  if (score === 0 && text) {
    const cleaned = text.replace(/\b\d{1,2}:\d{2}(?::\d{2})?\b/g, ' ');
    const dateHints = (cleaned.match(/\d{2}[./-]\d{2}|20[2-3]\d|\b[ep]\d{2}/gi) || []).length;
    score += Math.min(9, dateHints * 3);
  }
  return { score, parsed };
}

/**
 * Build a 3x upscaled zoom-crop canvas around the union of detected date/batch bounding boxes
 * so tiny multi-line stamps in wide photos (like jar lids) are read at close-up resolution.
 */
function buildAutoZoomCrop(srcCanvas, results, maxScale = 2.0) {
  if (!Array.isArray(results) || results.length === 0) return null;
  const stampHintRe = /(20[2-3]\d|\d{2}[./-]\d{2}|b\.?\s*[nh]o|batch|lot|exp|mfd|pkd|mfg|prod|use\s*by|bbd|\be\d{2}|\bp\d{2})/i;
  const targets = results.filter((r) => r?.box && stampHintRe.test(r.text || ''));
  if (targets.length === 0) return null;

  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const t of targets) {
    const { x, y, width, height } = t.box;
    minX = Math.min(minX, x);
    minY = Math.min(minY, y);
    maxX = Math.max(maxX, x + width);
    maxY = Math.max(maxY, y + height);
  }
  const padX = 90;
  const padY = 70;
  const cx = Math.max(0, Math.floor(minX - padX));
  const cy = Math.max(0, Math.floor(minY - padY));
  const cw = Math.min(srcCanvas.width, Math.ceil(maxX + padX)) - cx;
  const ch = Math.min(srcCanvas.height, Math.ceil(maxY + padY)) - cy;
  if (cw < 40 || ch < 20) return null;

  const scale = Math.min(maxScale, 1080 / Math.max(cw, ch));
  const out = document.createElement('canvas');
  out.width = Math.max(1, Math.round(cw * scale));
  out.height = Math.max(1, Math.round(ch * scale));
  const ctx = out.getContext('2d');
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, out.width, out.height);
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(srcCanvas, cx, cy, cw, ch, 0, 0, out.width, out.height);
  return out;
}

/**
 * Pick the cleanest brand/product text across angles (preferring higher confidence, non-batch text).
 */
function pickBrandLine(candidates) {
  let best = '';
  let bestRank = -1;
  for (const c of candidates) {
    const clean = (c.text || '').trim();
    if (!clean || clean.length < 3) continue;
    // Skip dates, batch prefixes (including OCR variants like B. HNO., B.Ho.), and alphanumeric batch codes (e.g. KAU6FDM)
    if (/(b\.?\s*[a-z]{0,2}o\.?|batch|lot|20[2-3]\d|\d{2}[./-]\d{2}|(0[1-9]|1[0-2])20[2-3]\d)/i.test(clean)) continue;
    if (/\b(insert\s*straw|tear\s*here|open\s*here|cut\s*here|pull\s*tab|shake\s*well|keep\s*refrigerated)\b/i.test(clean)) continue;
    if (/\b(?=[a-zA-Z0-9]*\d)(?=[a-zA-Z0-9]*[a-zA-Z])[a-zA-Z0-9]{4,}\b/.test(clean)) continue;
    const rank = (c.confidence || 0) * Math.min(clean.length, 28);
    if (rank > bestRank) {
      bestRank = rank;
      best = clean;
    }
  }
  return best;
}

async function runPaddleMultiAngle(imageSrc, onProgress, options = {}) {
  const { fastMode = true, timeBudgetMs = fastMode ? 6000 : 25000 } = options;
  const startedAt = typeof performance !== 'undefined' ? performance.now() : Date.now();
  const timeExceeded = () =>
    (typeof performance !== 'undefined' ? performance.now() : Date.now()) - startedAt >= timeBudgetMs;
  const yieldFrame = () => new Promise((resolve) => setTimeout(resolve, 25));

  onProgress?.({ progress: 24, status: 'Loading OCR engine...' });
  await yieldFrame();
  const service = await getPaddleService();
  const img = await loadImageElement(imageSrc);

  // Fast mode: check 0° then 270° at 768px (cuts mobile WASM pixels ~36% vs 960px).
  // Stop immediately once a high-confidence date is locked or time budget is hit.
  const angles = fastMode ? [0, 270] : [0, 270, 90, 180];
  const maxDim = fastMode ? 768 : 1280;
  const earlyExitScore = fastMode ? 100 : 155;
  let bestText = '';
  let bestScore = -1;
  const brandCandidates = [];

  for (let i = 0; i < angles.length; i++) {
    if (i > 0 && timeExceeded()) break;
    const angle = angles[i];
    onProgress?.({
      progress: 34 + i * 24,
      status:
        angle === 0
          ? `Pass 1/${angles.length}: Reading label (0°)...`
          : `Pass ${i + 1}/${angles.length}: Checking rotated text (${angle}°)...`,
    });
    // Let mobile browser paint the updated progress text before blocking WASM inference
    await yieldFrame();

    const canvas = imageToRotatedCanvas(img, angle, maxDim);
    const res = await service.recognize(canvas, { flatten: true });
    const txt = (res?.text || '').trim();
    if (!txt) continue;

    // Track clean brand/product text lines from any orientation
    if (Array.isArray(res?.results)) {
      for (const r of res.results) {
        brandCandidates.push({ text: r.text, confidence: r.confidence });
      }
    }

    const scored = scoreOCR(txt);
    if (scored.score > bestScore) {
      bestScore = scored.score;
      bestText = txt;
    }

    if (bestScore >= earlyExitScore) {
      break;
    }

    // Stage-2 Auto-Zoom: in fastMode run at most ONE 2x zoom on angle 0° when digits are spotted without high confidence.
    const shouldZoom = fastMode
      ? angle === 0 && scored.score >= 3 && scored.parsed.confidence !== 'high' && !timeExceeded()
      : scored.parsed.confidence !== 'high' || !scored.parsed.mfdDate;

    if (shouldZoom) {
      const scales = fastMode ? [2.0] : [2.0, 3.0];
      for (const zScale of scales) {
        if (timeExceeded()) break;
        const zoomCanvas = buildAutoZoomCrop(canvas, res?.results, zScale);
        if (!zoomCanvas) break;
        onProgress?.({
          progress: Math.min(92, 42 + i * 18),
          status: `Zooming into date stamp (${zScale}×)...`,
        });
        const zRes = await service.recognize(zoomCanvas, { flatten: true });
        const zTxt = (zRes?.text || '').trim();
        if (zTxt) {
          const zScored = scoreOCR(zTxt);
          if (zScored.score > bestScore) {
            bestScore = zScored.score;
            bestText = zTxt;
          }
          if (zScored.score >= earlyExitScore) break;
        }
      }
    }

    if (bestScore >= earlyExitScore) {
      break;
    }
  }

  // Stage-3 Dual-Model Recovery (PP-OCRv4 + Diagonal Tilt): only run when fastMode is disabled
  // (e.g. non-blocking background queue or explicit Deep Scan) so foreground mobile clicks stay fast.
  let engineLabel = fastMode ? 'PP-OCRv5 Fast' : 'PP-OCRv5 ONNX';
  // Targeted shelf-life rescue: when fastMode locks an MFD (e.g. "07/26") without EXP,
  // try one crisp 1024px 0° pass to read small "Use by 36 months..." text above the stamp box.
  if (fastMode && bestText && !timeExceeded()) {
    const curParsed = parseExpiryFromOCR(bestText);
    if (curParsed.mfdDate && !curParsed.isoDate) {
      onProgress?.({ progress: 82, status: 'Checking shelf-life text above MFD...' });
      await yieldFrame();
      const hiCanvas = imageToRotatedCanvas(img, 0, 1024);
      const hiRes = await service.recognize(hiCanvas, { flatten: true });
      const hiTxt = (hiRes?.text || '').trim();
      if (hiTxt) {
        const hiScored = scoreOCR(hiTxt);
        if (hiScored.score > bestScore) {
          bestScore = hiScored.score;
          bestText = hiTxt;
          engineLabel = 'PP-OCRv5 Fast (HD)';
        }
      }
    }
  }
  if (!fastMode && bestScore < 155 && !timeExceeded()) {
    try {
      onProgress?.({ progress: 84, status: 'Running PP-OCRv4 second-opinion pass...' });
      const v4Service = await getPaddleV4Service();
      for (const angle of [0, 270, 90, 180]) {
        if (timeExceeded()) break;
        const canvas = imageToRotatedCanvas(img, angle, 1280);
        const v4Res = await v4Service.recognize(canvas, { flatten: true });
        const v4Txt = (v4Res?.text || '').trim();
        if (!v4Txt) continue;
        if (Array.isArray(v4Res?.results)) {
          for (const r of v4Res.results) {
            brandCandidates.push({ text: r.text, confidence: r.confidence });
          }
        }
        const v4Scored = scoreOCR(v4Txt);
        if (v4Scored.score > bestScore) {
          bestScore = v4Scored.score;
          bestText = v4Txt;
          engineLabel = 'PP-OCRv4 Recovery';
        }
        if (bestScore >= 155) break;
      }

      // Stage-4 Diagonal Tilt Recovery: handles angled stamps (14°–32° dot-matrix lids)
      if (bestScore < 100 && !timeExceeded()) {
        onProgress?.({ progress: 92, status: 'Checking diagonal stamp angles...' });
        for (const tilt of [-22, 22, -32, 32, -14, 14]) {
          if (timeExceeded()) break;
          const canvas = imageToRotatedCanvas(img, tilt, 1280);
          const tRes = await v4Service.recognize(canvas, { flatten: true });
          const tTxt = (tRes?.text || '').trim();
          if (!tTxt) continue;
          const tScored = scoreOCR(tTxt);
          if (tScored.score > bestScore) {
            bestScore = tScored.score;
            bestText = tTxt;
            engineLabel = `PP-OCRv4 Tilt (${tilt}°)`;
          }
          if (bestScore >= 155) break;
        }
      }
    } catch (err) {
      console.warn('PP-OCRv4 recovery skipped:', err);
    }
  }

  // Merge the cleanest brand/product text from another angle
  // if it isn't already present in the winning date readout.
  const brand = pickBrandLine(brandCandidates);
  const text =
    brand && bestText && !bestText.toLowerCase().includes(brand.toLowerCase())
      ? `${brand}\n${bestText}`
      : bestText || brand;
  const elapsedMs = Math.round((typeof performance !== 'undefined' ? performance.now() : Date.now()) - startedAt);
  return { text, engine: engineLabel, ms: elapsedMs };
}

/**
 * Fallback to Tesseract.js if PP-OCRv5 ONNX Web cannot initialize in this browser.
 */
async function runTesseractFallback(imageSrc, onProgress) {
  const { createWorker } = await import('tesseract.js');
  const worker = await createWorker('eng', 1, {
    logger: (m) => {
      if (onProgress && typeof m.progress === 'number') {
        onProgress({
          progress: Math.round(30 + m.progress * 65),
          status: 'Reading text (Tesseract fallback)...',
        });
      }
    },
  });
  try {
    const { data } = await worker.recognize(imageSrc);
    return (data?.text || '').trim();
  } finally {
    await worker.terminate();
  }
}

/**
 * Run open-source on-device OCR using PP-OCRv5 EN Mobile (ONNX Runtime Web / WebGPU).
 * Defaults to fastMode=true with a 7s time budget for snappy mobile scanning.
 * Pass { fastMode: false } for full multi-angle V5+V4+tilt recovery.
 */
export async function extractTextWithOCR(imageSrc, onProgress, options = {}) {
  if (typeof document !== 'undefined') {
    try {
      return await runPaddleMultiAngle(imageSrc, onProgress, options);
    } catch (err) {
      console.warn('PP-OCRv5 unavailable, falling back to Tesseract.js:', err);
    }
  }
  const text = await runTesseractFallback(imageSrc, onProgress);
  return { text, engine: 'Tesseract Fallback', ms: 0 };
}

/**
 * Warm up PP-OCRv5 mobile ONNX session so the first counter scan doesn't pay cold-start latency.
 */
export async function preloadFastOCR() {
  if (typeof document === 'undefined') return false;
  try {
    await getPaddleService();
    return true;
  } catch {
    return false;
  }
}

/**
 * Fast-path OCR for Continuous Counter Mode: runs a single natural-orientation PP-OCRv5 pass
 * on a tight ROI crop (~640-768px) with at most one 2x zoom crop if date digits appear without
 * a high-confidence expiry match. Avoids multi-angle V4/tilt sweeps so the user can move on quickly.
 */
export async function extractTextFastROI(canvasOrSrc, onProgress) {
  const t0 = typeof performance !== 'undefined' ? performance.now() : Date.now();
  onProgress?.({ progress: 35, status: 'Fast ROI scan (PP-OCRv5)...' });
  const service = await getPaddleService();

  const srcCanvas =
    typeof HTMLCanvasElement !== 'undefined' && canvasOrSrc instanceof HTMLCanvasElement
      ? canvasOrSrc
      : imageToRotatedCanvas(await loadImageElement(canvasOrSrc), 0, 768);

  const res = await service.recognize(srcCanvas, { flatten: true });
  let bestText = (res?.text || '').trim();
  let bestScored = scoreOCR(bestText);
  let engine = 'PP-OCRv5 Fast ROI';

  // At most ONE 2x zoom crop if the ROI clearly contains date-like digits but hasn't locked high confidence
  if (bestScored.parsed.confidence !== 'high' && bestScored.score >= 3 && Array.isArray(res?.results)) {
    const zoomCanvas = buildAutoZoomCrop(srcCanvas, res.results, 2.0);
    if (zoomCanvas) {
      onProgress?.({ progress: 72, status: 'Quick 2× zoom on stamp...' });
      const zRes = await service.recognize(zoomCanvas, { flatten: true });
      const zTxt = (zRes?.text || '').trim();
      if (zTxt) {
        const zScored = scoreOCR(zTxt);
        if (zScored.score > bestScored.score) {
          bestText = zTxt;
          bestScored = zScored;
          engine = 'PP-OCRv5 Fast ROI (2×)';
        }
      }
    }
  }

  const ms = Math.round((typeof performance !== 'undefined' ? performance.now() : Date.now()) - t0);
  return {
    text: bestText,
    parsed: bestScored.parsed,
    score: bestScored.score,
    engine,
    ms,
  };
}

/**
 * High-accuracy Deep Scan using open-source PP-OCRv5 EN Server ONNX (~165 MB, cached once in browser, ₹0/scan).
 * Used on-demand when the fast mobile models cannot lock a noisy dot-matrix stamp (e.g. fused Tetra Pak strips).
 */
export async function extractTextWithServerOCR(imageSrc, onProgress) {
  onProgress?.({ progress: 18, status: 'Loading HD PP-OCRv5 Server model (first time only)...' });
  const service = await getPaddleServerService();
  try {
    const img = await loadImageElement(imageSrc);

    let bestText = '';
    let bestScore = -1;
    const brandCandidates = [];
    const angles = [270, 0, 90, 180];

    for (let i = 0; i < angles.length; i++) {
      const angle = angles[i];
      onProgress?.({
        progress: 35 + i * 15,
        status: `HD scanning orientation (${angle}°)...`,
      });
      const canvas = imageToRotatedCanvas(img, angle, 1600);
      const res = await service.recognize(canvas, { flatten: true });
      const txt = (res?.text || '').trim();
      if (!txt) continue;
      if (Array.isArray(res?.results)) {
        for (const r of res.results) {
          brandCandidates.push({ text: r.text, confidence: r.confidence });
        }
      }
      const scored = scoreOCR(txt);
      if (scored.score > bestScore) {
        bestScore = scored.score;
        bestText = txt;
      }
      if (bestScore >= 155) break;
    }

    const brand = pickBrandLine(brandCandidates);
    const text =
      brand && bestText && !bestText.toLowerCase().includes(brand.toLowerCase())
        ? `${brand}\n${bestText}`
        : bestText || brand;
    return { text, engine: 'PP-OCRv5 HD Server' };
  } finally {
    // Release the ~165 MB HD server session immediately to prevent mobile OOM crashes
    await releasePaddleServerService();
  }
}

/**
 * Returns the configured GLM-OCR (0.9B, MIT) serverless endpoint URL if set via VITE_GLM_OCR_ENDPOINT.
 */
export function getGlmOcrEndpoint() {
  try {
    return (import.meta.env?.VITE_GLM_OCR_ENDPOINT || '').trim();
  } catch {
    return '';
  }
}

/**
 * Hybrid Stage-2 Server Fallback: sends a failed/low-confidence/suspicious image to a self-hosted
 * GLM-OCR (0.9B, MIT) service (e.g. server/glm_ocr_service.py on Ollama / serverless GPU).
 */
export async function extractTextWithGLMServer(imageSrc, onProgress, endpointOverride = '') {
  const endpoint = (endpointOverride || getGlmOcrEndpoint()).trim();
  if (!endpoint) return null;

  const angles = [0, 270];
  let bestText = '';
  let bestScore = -1;
  let engineLabel = 'GLM-OCR (0.9B Server)';

  for (let i = 0; i < angles.length; i++) {
    const rotateDeg = angles[i];
    onProgress?.({
      progress: 88 + i * 5,
      status: rotateDeg === 0 ? 'Checking with GLM-OCR server...' : 'Checking rotated image with GLM-OCR...',
    });
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 90000);
    try {
      const res = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ image: imageSrc, rotateDeg, mode: 'text' }),
        signal: controller.signal,
      });
      if (!res.ok) continue;
      const data = await res.json();
      const txt = (data?.text || '').trim();
      if (!txt) continue;
      engineLabel = data?.engine || engineLabel;
      const sc = scoreOCR(txt);
      if (sc.score > bestScore) {
        bestScore = sc.score;
        bestText = txt;
      }
      if (sc.parsed.confidence === 'high' && sc.parsed.mfdDate) break;
    } finally {
      clearTimeout(timer);
    }
  }

  return bestText ? { text: bestText, engine: engineLabel } : null;
}

/**
 * Look up a barcode in local user cache first, then Open Food Facts API.
 */
export async function lookupProductByBarcode(barcode, localCache = {}) {
  const code = (barcode || '').trim();
  if (!code) return null;

  if (localCache[code]) {
    return { ...localCache[code], barcode: code, source: 'Saved Barcode Memory' };
  }

  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 5000);
    const res = await fetch(`https://world.openfoodfacts.org/api/v0/product/${encodeURIComponent(code)}.json`, {
      signal: controller.signal,
    });
    clearTimeout(timer);

    if (!res.ok) return null;
    const json = await res.json();
    if (json?.status === 1 && json.product) {
      const p = json.product;
      const name = p.product_name_en || p.product_name || p.generic_name || '';
      if (!name) return null;
      return {
        barcode: code,
        name: name.trim(),
        brand: (p.brands || '').split(',')[0].trim() || 'Packaged Good',
        category: inferCategory(p.categories || name),
        zone: inferZone(p.categories || name),
        emoji: inferEmoji(name),
        price: 95,
        source: 'Open Food Facts',
        imageUrl: p.image_front_small_url || '',
      };
    }
  } catch {
    // Offline or timeout — return null so user can type once and save locally
  }
  return null;
}

export function inferCategory(text = '') {
  const t = text.toLowerCase();
  if (/(milk|paneer|curd|yogurt|yoghurt|cheese|butter|ghee|dairy|marmum|amul)/.test(t)) return 'Dairy';
  if (/(bread|bun|roti|pav|biscuit|cookie|bakery|cake)/.test(t)) return 'Bakery';
  if (/(spinach|tomato|onion|banana|apple|veg|fruit|produce|coriander)/.test(t)) return 'Produce';
  if (/(spice|masala|powder|turmeric|chilli|cumin|salt|pepper|eastern|everest|mdh|mtr)/.test(t)) return 'Spices';
  if (/(frozen|ice cream|peas|nugget)/.test(t)) return 'Frozen';
  return 'Pantry';
}

export function inferZone(text = '') {
  const cat = inferCategory(text);
  if (cat === 'Dairy' || cat === 'Produce') return 'Fridge';
  if (cat === 'Frozen') return 'Freezer';
  if (cat === 'Spices') return 'Spice Rack';
  return 'Pantry';
}

export function inferEmoji(text = '') {
  const t = text.toLowerCase();
  if (/milk/.test(t)) return '🥛';
  if (/paneer|cheese|tofu/.test(t)) return '🧀';
  if (/curd|yogurt|yoghurt|dahi|marmum/.test(t)) return '🥣';
  if (/bread|toast|pav|bun/.test(t)) return '🍞';
  if (/butter/.test(t)) return '🧈';
  if (/spinach|palak|leaf|coriander|greens/.test(t)) return '🥬';
  if (/tomato/.test(t)) return '🍅';
  if (/banana/.test(t)) return '🍌';
  if (/egg/.test(t)) return '🥚';
  if (/dal|lentil|rice/.test(t)) return '🌾';
  if (/masala|spice|powder|eastern|everest|mdh|mtr/.test(t)) return '🌶️';
  return '📦';
}
