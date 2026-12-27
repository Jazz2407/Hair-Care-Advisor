import { useState, useRef, useEffect, useCallback } from 'react';
import {
  Camera,
  Upload,
  ScanBarcode,
  RefreshCw,
  RotateCw,
  Square,
  Check,
  Sparkles,
  Volume2,
  Play,
  Pause,
  Undo2,
  FlaskConical,
  Search,
  ChevronDown,
  ChevronUp,
  Image as ImageIcon,
  SwitchCamera,
  AlertCircle,
  Zap,
} from 'lucide-react';
import {
  DEMO_CONVEYOR_ITEMS,
  PRODUCE_PRESETS,
  OCR_TEST_PRESETS,
  ZONES,
  matchIngredientKey,
} from '../data/seedData';
import {
  addDaysToISO,
  addMonthsToISO,
  formatFriendlyDate,
  formatShortDate,
  getFreshnessTier,
  parseExpiryFromOCR,
} from '../utils/dateParser';
import { playCheckoutBeep, speakCue } from '../utils/audio';
import {
  detectBarcodeFromElement,
  downscaleImageDataUrl,
  extractTextFastROI,
  extractTextWithGLMServer,
  extractTextWithOCR,
  extractTextWithServerOCR,
  getGlmOcrEndpoint,
  inferCategory,
  inferEmoji,
  inferZone,
  lookupProductByBarcode,
  preloadFastOCR,
  rotateImageDataUrl,
} from '../utils/vision';
import {
  DEFAULT_COUNTER_ROI,
  computeFrameMotion,
  computeSharpnessScore,
  cropVideoRoiToCanvas,
  sampleFrameSignature,
} from '../utils/frameGate';

const EMPTY_DRAFT = {
  name: '',
  brand: '',
  barcode: '',
  category: 'Dairy',
  zone: 'Fridge',
  emoji: '📦',
  qty: 1,
  unit: '1 pack',
  price: 60,
  expiryDate: addDaysToISO('', 5),
  openedDays: 3,
  storageTip: 'Store cool and dry; mark Opened once unsealed.',
  ocrSource: '',
  confidence: '',
  matchedSnippet: '',
  mfdDate: '',
  lookupSource: '',
};

export default function ScannerView({
  audioEnabled,
  barcodeCache,
  onSaveBarcodeMemory,
  onAddItem,
  onUpdateItem,
  onUndoLast,
  recentTape,
  notify,
}) {
  const [mode, setMode] = useState('camera'); // 'camera' | 'upload' | 'demo'

  // Live Camera state
  const videoRef = useRef(null);
  const streamRef = useRef(null);
  const [cameraActive, setCameraActive] = useState(false);
  const [cameraError, setCameraError] = useState(null); // { title, detail, code, inIframe, isDenied }
  const [cameraFacing, setCameraFacing] = useState('environment');
  const [videoDevices, setVideoDevices] = useState([]);
  const [activeDeviceId, setActiveDeviceId] = useState('');
  const [autoCapture, setAutoCapture] = useState(false);
  const [flash, setFlash] = useState(false);
  const [counterStatus, setCounterStatus] = useState('idle'); // 'idle' | 'ready' | 'motion' | 'blur' | 'barcode' | 'ocr' | 'queued'
  const [counterLastMs, setCounterLastMs] = useState(null);
  const [asyncQueueCount, setAsyncQueueCount] = useState(0);

  // Refs for low-latency frame-gating loop & non-blocking async queue
  const counterPrevSigRef = useRef(null);
  const counterStableSinceRef = useRef(0);
  const counterSawMotionRef = useRef(true);
  const counterLastBarcodeRef = useRef({ code: '', ts: 0 });
  const counterBusyRef = useRef(false);
  const asyncQueueRef = useRef([]);
  const asyncWorkerRunningRef = useRef(false);
  const counterDepsRef = useRef({ audioEnabled, barcodeCache, onAddItem, onUpdateItem, notify });
  useEffect(() => {
    counterDepsRef.current = { audioEnabled, barcodeCache, onAddItem, onUpdateItem, notify };
  }, [audioEnabled, barcodeCache, onAddItem, onUpdateItem, notify]);

  // Captured / uploaded image & OCR state
  const [capturedImageUrl, setCapturedImageUrl] = useState('');
  const [isScanningImage, setIsScanningImage] = useState(false);
  const [ocrProgress, setOcrProgress] = useState({ progress: 0, status: '' });
  const [rawOcrText, setRawOcrText] = useState('');
  const [draft, setDraft] = useState(null);
  const [dragging, setDragging] = useState(false);
  const [lookingUpBarcode, setLookingUpBarcode] = useState(false);

  const uploadInputRef = useRef(null);
  const takePhotoInputRef = useRef(null);

  // Demo Conveyor state
  const [demoIndex, setDemoIndex] = useState(0);
  const [demoPhase, setDemoPhase] = useState('idle'); // 'idle' | 'barcode' | 'date' | 'reset'
  const [demoCurrent, setDemoCurrent] = useState(null);
  const [demoAutoRun, setDemoAutoRun] = useState(false);
  const [demoParsed, setDemoParsed] = useState(null);
  const [resetProgress, setResetProgress] = useState(0);
  const demoTimersRef = useRef([]);

  // Date Parser Lab
  const [showLab, setShowLab] = useState(false);
  const [labInput, setLabInput] = useState(OCR_TEST_PRESETS[0].text);
  const labParsed = parseExpiryFromOCR(labInput);

  // Quick Produce toggle
  const [produceStorage, setProduceStorage] = useState('fridge');

  const stopCamera = useCallback(() => {
    setAutoCapture(false);
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    }
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
    setCameraActive(false);
  }, []);

  // Keep <video> element bound whenever stream is active
  useEffect(() => {
    if (cameraActive && streamRef.current && videoRef.current) {
      if (videoRef.current.srcObject !== streamRef.current) {
        videoRef.current.srcObject = streamRef.current;
      }
      videoRef.current.play().catch(() => {});
    }
  }, [cameraActive]);

  const startCamera = useCallback(
    async (facing = cameraFacing, deviceIdOverride = '') => {
      setCameraError(null);
      const inIframe = (() => {
        try {
          return window.self !== window.top;
        } catch {
          return true;
        }
      })();

      if (!window.isSecureContext) {
        setCameraError({
          title: 'HTTPS required for live camera',
          detail: 'Mobile browsers block live camera video on plain HTTP links. Use the live HTTPS link or tap Take Photo below.',
          code: 'INSECURE_CONTEXT',
          inIframe,
          isDenied: false,
        });
        return;
      }

      if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
        setCameraError({
          title: 'Live camera unavailable in this browser',
          detail: 'Tap Take Photo below to launch your phone camera directly, or switch to Upload / Photo.',
          code: 'UNSUPPORTED',
          inIframe,
          isDenied: false,
        });
        return;
      }

      // Release any existing tracks and clear video surface before opening a different lens
      // (Android Chrome Camera2 HAL often needs ~180ms after stop() to release the previous sensor).
      const hadActiveStream = Boolean(streamRef.current);
      if (streamRef.current) {
        streamRef.current.getTracks().forEach((t) => t.stop());
        streamRef.current = null;
      }
      if (videoRef.current) {
        videoRef.current.srcObject = null;
      }
      if (hadActiveStream) {
        await new Promise((resolve) => setTimeout(resolve, 180));
      }

      // Build ordered constraint list without awaiting enumerateDevices before the first getUserMedia call
      // (preserves mobile user gesture activation).
      const constraintAttempts = [];
      if (deviceIdOverride) {
        constraintAttempts.push(
          { video: { deviceId: { exact: deviceIdOverride }, width: { ideal: 1280 }, height: { ideal: 720 } }, audio: false },
          { video: { deviceId: { exact: deviceIdOverride } }, audio: false }
        );
      }
      constraintAttempts.push(
        { video: { facingMode: { exact: facing }, width: { ideal: 1280 }, height: { ideal: 720 } }, audio: false },
        { video: { facingMode: { exact: facing } }, audio: false },
        { video: { facingMode: { ideal: facing }, width: { ideal: 1280 }, height: { ideal: 720 } }, audio: false },
        { video: { facingMode: facing }, audio: false },
        { video: true, audio: false }
      );

      let stream = null;
      let lastErr = null;
      for (const constraints of constraintAttempts) {
        try {
          stream = await navigator.mediaDevices.getUserMedia(constraints);
          break;
        } catch (err) {
          lastErr = err;
          // Do not retry if permission was explicitly denied
          if (err?.name === 'NotAllowedError' || err?.name === 'PermissionDeniedError') {
            break;
          }
        }
      }

      if (stream) {
        streamRef.current = stream;
        const activeTrack = stream.getVideoTracks?.()[0];
        const settings = activeTrack?.getSettings?.() || {};
        const actualFacing = settings.facingMode;
        if (actualFacing === 'environment' || actualFacing === 'user') {
          setCameraFacing(actualFacing);
        } else {
          setCameraFacing(facing);
        }
        if (settings.deviceId) {
          setActiveDeviceId(settings.deviceId);
        }
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          videoRef.current.play().catch(() => {});
        }
        setCameraActive(true);

        // Now that permission is granted, enumerate all real lenses with labels for direct switching
        try {
          if (navigator.mediaDevices.enumerateDevices) {
            const devices = await navigator.mediaDevices.enumerateDevices();
            const videoInputs = devices.filter((d) => d.kind === 'videoinput');
            setVideoDevices(videoInputs);
          }
        } catch {
          // Ignore enumerateDevices errors
        }
        return;
      }

      setCameraActive(false);
      const errName = lastErr?.name || 'CAMERA_ERROR';
      const isDenied = errName === 'NotAllowedError' || errName === 'PermissionDeniedError';
      const isBusy = errName === 'NotReadableError' || errName === 'AbortError';

      if (inIframe && isDenied) {
        setCameraError({
          title: 'Preview frame blocked the camera',
          detail: 'Embedded preview frames disable live video. Open FreshBeep directly in Chrome or Safari, or tap Take Photo below to use your phone camera right now.',
          code: errName,
          inIframe: true,
          isDenied: true,
        });
      } else if (isDenied) {
        const isIOS = /iPad|iPhone|iPod/.test(navigator.userAgent);
        setCameraError({
          title: 'Camera permission is blocked for this site',
          detail: isIOS
            ? 'In Safari, tap the page menu (aA / icon) in the address bar → Website Settings → Camera → Allow, then tap Retry. Also check iOS Settings → Safari → Camera.'
            : 'In Chrome, tap the lock / tune icon beside the URL → Permissions → Camera → Allow, then tap Retry. If still blocked, enable Camera for Chrome in Phone Settings → Apps.',
          code: errName,
          inIframe,
          isDenied: true,
        });
      } else if (isBusy) {
        setCameraError({
          title: 'Camera is busy in another app',
          detail: 'Close any other tab or app using the camera and tap Retry, or use Take Photo below.',
          code: errName,
          inIframe,
          isDenied: false,
        });
      } else {
        setCameraError({
          title: 'No live camera detected',
          detail: 'Tap Take Photo below to launch your phone camera directly, upload an image, or try the Demo Conveyor.',
          code: errName,
          inIframe,
          isDenied: false,
        });
      }
    },
    [cameraFacing]
  );

  // Clean up tracks and demo timers on unmount
  useEffect(() => {
    return () => {
      if (streamRef.current) {
        streamRef.current.getTracks().forEach((t) => t.stop());
        streamRef.current = null;
      }
      demoTimersRef.current.forEach((id) => clearTimeout(id));
    };
  }, []);

  // Pre-warm PP-OCRv5 mobile session once when scanner mounts so first capture is snappy
  useEffect(() => {
    if (mode === 'camera' || mode === 'upload') {
      preloadFastOCR();
    }
  }, [mode]);

  const switchMode = (nextMode) => {
    if (nextMode !== 'camera') {
      stopCamera();
    }
    if (nextMode !== 'demo') {
      setDemoAutoRun(false);
    }
    setMode(nextMode);
    if (nextMode === 'camera' && !cameraActive) {
      startCamera(cameraFacing);
    }
  };

  // Process any captured canvas or image URL through barcode detection + OCR + date parser
  const analyzeImageSource = useCallback(
    async (imageUrl, sourceElementForBarcode = null) => {
      const scanStartedAt = typeof performance !== 'undefined' ? performance.now() : Date.now();
      setCapturedImageUrl(imageUrl);
      setIsScanningImage(true);
      setRawOcrText('');
      setOcrProgress({ progress: 10, status: 'Preparing image...' });

      // Shrink large 12MP mobile camera photos once up front for speed & memory safety
      let workUrl = imageUrl;
      if (!sourceElementForBarcode && typeof imageUrl === 'string' && imageUrl.startsWith('data:image/')) {
        try {
          workUrl = await downscaleImageDataUrl(imageUrl, 1024);
        } catch {
          workUrl = imageUrl;
        }
      }

      setOcrProgress({ progress: 16, status: 'Checking for barcode...' });
      let detectedCode = '';
      let productMeta = null;

      try {
        // Barcode step
        if (sourceElementForBarcode) {
          detectedCode = await detectBarcodeFromElement(sourceElementForBarcode);
        } else {
          const img = new Image();
          img.crossOrigin = 'anonymous';
          await new Promise((resolve, reject) => {
            img.onload = resolve;
            img.onerror = reject;
            img.src = workUrl;
          });
          detectedCode = await detectBarcodeFromElement(img);
        }

        if (detectedCode) {
          playCheckoutBeep('barcode', audioEnabled);
          setOcrProgress({ progress: 25, status: `Barcode ${detectedCode} found — looking up product...` });
          productMeta = await lookupProductByBarcode(detectedCode, barcodeCache);
          if (productMeta?.name) {
            speakCue(productMeta.name, audioEnabled);
          }
          setOcrProgress({ progress: 30, status: `Barcode matched — reading date stamp...` });
        } else {
          setOcrProgress({ progress: 28, status: 'No barcode detected — reading label text...' });
        }
      } catch {
        setOcrProgress({ progress: 28, status: 'Reading label text...' });
      }
      // Yield a paint tick so mobile browsers render the barcode result before WASM OCR runs
      await new Promise((resolve) => setTimeout(resolve, 25));

      // Fast-first OCR step (PP-OCRv5 at 768px, 6s time budget, stops as soon as EXP locks)
      let ocrText = '';
      let ocrEngine = '';
      try {
        const res = await extractTextWithOCR(
          workUrl,
          (p) => {
            setOcrProgress({
              progress: Math.max(28, Math.min(98, p.progress)),
              status: p.status,
            });
          },
          { fastMode: true, timeBudgetMs: 6000 }
        );
        ocrText = typeof res === 'string' ? res : res?.text || '';
        const elapsedSec = (
          ((typeof performance !== 'undefined' ? performance.now() : Date.now()) - scanStartedAt) /
          1000
        ).toFixed(1);
        ocrEngine = `${typeof res === 'string' ? 'OCR' : res?.engine || 'PP-OCRv5 Fast'} (${elapsedSec}s)`;
      } catch {
        ocrText = '';
        ocrEngine = '';
      }

      setRawOcrText(ocrText);
      let parsed = parseExpiryFromOCR(ocrText);

      // Hybrid Stage-2: escalate to self-hosted GLM-OCR (0.9B, MIT) when on-device PP-OCRv5/v4
      // misses, returns low confidence, OR yields a suspicious date (e.g. >4 yrs out, EXP <= MFD, or missing MFD despite label keyword).
      const expDaysAway = parsed.isoDate ? Math.round((new Date(`${parsed.isoDate}T00:00:00`).getTime() - Date.now()) / 86400000) : null;
      const isSuspicious =
        (expDaysAway !== null && expDaysAway > 1465) ||
        (parsed.isoDate && parsed.mfdDate && parsed.isoDate <= parsed.mfdDate) ||
        (!parsed.mfdDate && /\b(?:mfd|mfg|pkd|pkg|prod\.?\s*date|p\s*:)/i.test(ocrText));
      if ((!parsed.isoDate || parsed.confidence === 'low' || isSuspicious) && getGlmOcrEndpoint()) {
        try {
          const glmRes = await extractTextWithGLMServer(imageUrl, (p) => {
            setOcrProgress({
              progress: Math.max(85, Math.min(98, p.progress)),
              status: p.status,
            });
          });
          if (glmRes?.text) {
            const glmParsed = parseExpiryFromOCR(glmRes.text);
            if (glmParsed.isoDate && glmParsed.confidence !== 'low') {
              ocrText = glmRes.text;
              ocrEngine = glmRes.engine;
              parsed = glmParsed;
              setRawOcrText(ocrText);
            }
          }
        } catch (err) {
          console.warn('GLM-OCR server fallback skipped:', err);
        }
      }

      if (parsed.isoDate) {
        playCheckoutBeep('date', audioEnabled);
        speakCue(`Expires ${formatShortDate(parsed.isoDate)}`, audioEnabled);
      } else if (!detectedCode) {
        playCheckoutBeep('error', audioEnabled);
      }

      // Smart product name & MRP guess if no barcode product matched
      const fallbackName =
        productMeta?.name ||
        guessNameFromText(ocrText) ||
        '';
      const extractedPrice = productMeta?.price ?? extractPriceFromOCR(ocrText) ?? '';

      setDraft({
        ...EMPTY_DRAFT,
        name: fallbackName,
        brand: productMeta?.brand || '',
        barcode: detectedCode,
        category: productMeta?.category || inferCategory(ocrText || fallbackName),
        zone: productMeta?.zone || inferZone(ocrText || fallbackName),
        emoji: productMeta?.emoji || inferEmoji(ocrText || fallbackName),
        price: extractedPrice,
        openedDays: productMeta?.openedDays || 3,
        storageTip:
          productMeta?.storageTip || 'Verify the extracted date and adjust storage zone if needed.',
        expiryDate: parsed.isoDate || '',
        ocrSource: parsed.source,
        ocrEngine,
        confidence: parsed.confidence,
        matchedSnippet: parsed.matchedSnippet,
        mfdDate: parsed.mfdDate || '',
        lookupSource: productMeta?.source || (detectedCode ? 'New barcode (save once to remember)' : `No barcode detected • ${ocrEngine || 'Photo OCR scan'}`),
      });

      setOcrProgress({ progress: 100, status: 'Scan complete' });
      setIsScanningImage(false);
    },
    [audioEnabled, barcodeCache]
  );

  // Capture frame from live camera video
  const handleCameraCapture = useCallback(async () => {
    const video = videoRef.current;
    if (!video || !cameraActive || isScanningImage) return;

    const canvas = document.createElement('canvas');
    const w = video.videoWidth || 960;
    const h = video.videoHeight || 540;
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d');
    ctx.drawImage(video, 0, 0, w, h);

    setFlash(true);
    setTimeout(() => setFlash(false), 450);

    const dataUrl = canvas.toDataURL('image/jpeg', 0.9);
    await analyzeImageSource(dataUrl, canvas);
  }, [cameraActive, isScanningImage, analyzeImageSource]);

  // Non-blocking FIFO background worker: resolves items marked `verifying: true`
  // using full multi-angle PP-OCRv5/v4 (+ GLM-OCR if configured) without blocking the next scan.
  const drainAsyncQueue = useCallback(async () => {
    if (asyncWorkerRunningRef.current) return;
    asyncWorkerRunningRef.current = true;
    try {
      while (asyncQueueRef.current.length > 0) {
        const job = asyncQueueRef.current.shift();
        setAsyncQueueCount(asyncQueueRef.current.length + 1);
        const { audioEnabled: aOn, onUpdateItem: updateFn, notify: toast } = counterDepsRef.current;

        let ocrText = '';
        let parsed = { isoDate: '', confidence: 'low', mfdDate: '' };
        let engine = '';

        try {
          const fullRes = await extractTextWithOCR(job.fullDataUrl, undefined, {
            fastMode: false,
            timeBudgetMs: 25000,
          });
          ocrText = typeof fullRes === 'string' ? fullRes : fullRes?.text || '';
          engine = typeof fullRes === 'string' ? 'OCR' : fullRes?.engine || 'PP-OCRv5 ONNX';
          parsed = parseExpiryFromOCR(ocrText);
        } catch {
          // Continue to GLM-OCR fallback if configured
        }

        const expDaysAway = parsed.isoDate
          ? Math.round((new Date(`${parsed.isoDate}T00:00:00`).getTime() - Date.now()) / 86400000)
          : null;
        const isSuspicious =
          (expDaysAway !== null && expDaysAway > 1465) ||
          (parsed.isoDate && parsed.mfdDate && parsed.isoDate <= parsed.mfdDate) ||
          (!parsed.mfdDate && /\b(?:mfd|mfg|pkd|pkg|prod\.?\s*date|p\s*:)/i.test(ocrText));

        if ((!parsed.isoDate || parsed.confidence === 'low' || isSuspicious) && getGlmOcrEndpoint()) {
          try {
            const glmRes = await extractTextWithGLMServer(job.fullDataUrl);
            if (glmRes?.text) {
              const glmParsed = parseExpiryFromOCR(glmRes.text);
              if (glmParsed.isoDate && glmParsed.confidence !== 'low') {
                ocrText = glmRes.text;
                parsed = glmParsed;
                engine = glmRes.engine;
              }
            }
          } catch {
            // Keep best on-device parse
          }
        }

        const patch = { verifying: false };
        if (parsed.isoDate) {
          patch.expiryDate = parsed.isoDate;
          playCheckoutBeep('date', aOn);
        }
        if (job.needsName) {
          const guessed = guessNameFromText(ocrText);
          if (guessed) {
            patch.name = guessed;
            patch.emoji = inferEmoji(guessed);
            patch.category = inferCategory(ocrText || guessed);
            patch.zone = inferZone(ocrText || guessed);
          }
        }
        const extractedPrice = extractPriceFromOCR(ocrText);
        if (job.needsPrice && extractedPrice) {
          patch.price = extractedPrice;
        }

        updateFn?.(job.id, patch);
        if (parsed.isoDate) {
          toast?.(`Verified expiry: ${formatShortDate(parsed.isoDate)}${engine ? ` (${engine})` : ''}`, 'success');
        } else {
          toast?.(`Could not lock date automatically — tap item to edit`, 'warn');
        }
      }
    } finally {
      asyncWorkerRunningRef.current = false;
      setAsyncQueueCount(0);
    }
  }, []);

  // Sub-second Continuous Counter Mode:
  // 1) Barcode-first detection on every tick (Beep #1 + instant tape entry)
  // 2) Frame motion/stability gate + Laplacian blur skip
  // 3) Tight center ROI crop (~768px) -> fast single-pass PP-OCRv5
  // 4) Non-blocking async queue for hard/low-confidence stamps
  useEffect(() => {
    if (!autoCapture || !cameraActive || mode !== 'camera') {
      setCounterStatus('idle');
      return undefined;
    }

    counterPrevSigRef.current = null;
    counterStableSinceRef.current = 0;
    counterSawMotionRef.current = true;
    setCounterStatus('ready');
    preloadFastOCR();

    const captureFullSnapshot = (video) => {
      const c = document.createElement('canvas');
      c.width = video.videoWidth || 960;
      c.height = video.videoHeight || 540;
      c.getContext('2d').drawImage(video, 0, 0, c.width, c.height);
      return c.toDataURL('image/jpeg', 0.85);
    };

    const tick = async () => {
      const video = videoRef.current;
      if (!video || video.readyState < 2 || counterBusyRef.current) return;

      const sig = sampleFrameSignature(video);
      if (!sig) return;
      const motion = computeFrameMotion(counterPrevSigRef.current, sig);
      counterPrevSigRef.current = sig;

      const now = Date.now();
      const { audioEnabled: aOn, barcodeCache: cache, onAddItem: addFn, onUpdateItem: updateFn } = counterDepsRef.current;

      // Layer 1: Barcode-first (instant supermarket beep + optimistic add)
      try {
        const code = await detectBarcodeFromElement(video);
        const last = counterLastBarcodeRef.current;
        if (code && (code !== last.code || now - last.ts > 5000)) {
          counterBusyRef.current = true;
          counterLastBarcodeRef.current = { code, ts: now };
          counterSawMotionRef.current = false;
          setCounterStatus('barcode');
          setFlash(true);
          setTimeout(() => setFlash(false), 260);
          playCheckoutBeep('barcode', aOn);

          const meta = await lookupProductByBarcode(code, cache);
          if (meta?.name) speakCue(meta.name, aOn);

          const fullDataUrl = captureFullSnapshot(video);
          const itemId = addFn(
            {
              name: meta?.name || `Barcode #${code.slice(-6)}`,
              brand: meta?.brand || 'Scanned Item',
              category: meta?.category || 'Pantry',
              zone: meta?.zone || 'Pantry',
              emoji: meta?.emoji || '📦',
              qty: 1,
              unit: '1 pack',
              expiryDate: addDaysToISO('', 5),
              opened: false,
              openedDays: meta?.openedDays || 3,
              price: meta?.price || 60,
              barcode: code,
              key: matchIngredientKey(meta?.name || ''),
              storageTip: meta?.storageTip || 'Verifying expiry date in background...',
              verifying: true,
            },
            true
          );

          // Try fast ROI OCR immediately; if low-confidence, queue full frame and release camera for next item
          const roiCanvas = cropVideoRoiToCanvas(video, DEFAULT_COUNTER_ROI, 768);
          let resolvedFast = false;
          if (roiCanvas) {
            try {
              setCounterStatus('ocr');
              const fast = await extractTextFastROI(roiCanvas);
              setCounterLastMs(fast.ms);
              if (fast.parsed.isoDate && fast.parsed.confidence !== 'low') {
                updateFn?.(itemId, { expiryDate: fast.parsed.isoDate, verifying: false });
                playCheckoutBeep('date', aOn);
                speakCue(`Expires ${formatShortDate(fast.parsed.isoDate)}`, aOn);
                resolvedFast = true;
              }
            } catch {
              // Fall through to async queue
            }
          }
          if (!resolvedFast) {
            setCounterStatus('queued');
            asyncQueueRef.current.push({
              id: itemId,
              fullDataUrl,
              needsName: !meta?.name,
              needsPrice: !meta?.price,
            });
            setAsyncQueueCount(asyncQueueRef.current.length);
            drainAsyncQueue();
          }
          counterBusyRef.current = false;
          return;
        }
      } catch {
        // Continue to motion/ROI gating
      }

      // Layer 2: Frame motion / stability gate (only run OCR after a new item settles)
      if (motion > 0.045) {
        counterSawMotionRef.current = true;
        counterStableSinceRef.current = 0;
        setCounterStatus('motion');
        return;
      }

      if (!counterSawMotionRef.current) {
        setCounterStatus('ready');
        return;
      }

      if (counterStableSinceRef.current === 0) {
        counterStableSinceRef.current = now;
        return;
      }
      if (now - counterStableSinceRef.current < 180) return;

      const roiCanvas = cropVideoRoiToCanvas(video, DEFAULT_COUNTER_ROI, 768);
      if (!roiCanvas) return;

      // Blur / sharpness gate: skip motion-blurred frames automatically
      const sharpness = computeSharpnessScore(roiCanvas);
      if (sharpness < 45) {
        setCounterStatus('blur');
        return;
      }

      // Layer 3: Tight-ROI fast OCR
      counterBusyRef.current = true;
      counterSawMotionRef.current = false;
      setCounterStatus('ocr');

      try {
        const fast = await extractTextFastROI(roiCanvas);
        setCounterLastMs(fast.ms);
        const guessedName = guessNameFromText(fast.text);
        const extractedPrice = extractPriceFromOCR(fast.text);

        if (fast.parsed.isoDate && fast.parsed.confidence !== 'low') {
          setFlash(true);
          setTimeout(() => setFlash(false), 260);
          playCheckoutBeep('date', aOn);
          const name = guessedName || 'Scanned Item';
          speakCue(`${name}, expires ${formatShortDate(fast.parsed.isoDate)}`, aOn);
          addFn(
            {
              name,
              brand: 'Counter Scan',
              category: inferCategory(fast.text || name),
              zone: inferZone(fast.text || name),
              emoji: inferEmoji(fast.text || name),
              qty: 1,
              unit: '1 pack',
              expiryDate: fast.parsed.isoDate,
              opened: false,
              openedDays: 3,
              price: extractedPrice || 60,
              barcode: '',
              key: matchIngredientKey(name),
              storageTip: `Auto-locked via ${fast.engine} (${fast.ms} ms).`,
              verifying: false,
            },
            true
          );
        } else if (fast.score >= 3 || (fast.text && fast.text.length >= 6)) {
          // Layer 4: Push optimistic row immediately so user can grab Item #2 right away
          setFlash(true);
          setTimeout(() => setFlash(false), 220);
          playCheckoutBeep('barcode', aOn);
          const fullDataUrl = captureFullSnapshot(video);
          const name = guessedName || 'Scanned Item';
          const itemId = addFn(
            {
              name,
              brand: 'Counter Scan',
              category: inferCategory(fast.text || name),
              zone: inferZone(fast.text || name),
              emoji: inferEmoji(fast.text || name),
              qty: 1,
              unit: '1 pack',
              expiryDate: fast.parsed.isoDate || addDaysToISO('', 5),
              opened: false,
              openedDays: 3,
              price: extractedPrice || 60,
              barcode: '',
              key: matchIngredientKey(name),
              storageTip: 'Verifying expiry date in background...',
              verifying: true,
            },
            true
          );
          setCounterStatus('queued');
          asyncQueueRef.current.push({
            id: itemId,
            fullDataUrl,
            needsName: !guessedName,
            needsPrice: !extractedPrice,
          });
          setAsyncQueueCount(asyncQueueRef.current.length);
          drainAsyncQueue();
        }
      } catch {
        // Stay responsive on transient inference error
      } finally {
        counterBusyRef.current = false;
      }
    };

    const timer = setInterval(() => {
      void tick();
    }, 220);
    return () => clearInterval(timer);
  }, [autoCapture, cameraActive, mode, drainAsyncQueue]);

  // Handle uploaded or mobile-captured image file
  const handleImageFile = async (file) => {
    if (!file || !file.type.startsWith('image/')) {
      notify('Please pick an image file (JPG, PNG, or WebP).', 'warn');
      return;
    }
    const reader = new FileReader();
    reader.onload = async () => {
      const dataUrl = String(reader.result || '');
      await analyzeImageSource(dataUrl);
    };
    reader.readAsDataURL(file);
  };

  // Generate a crisp realistic sample packaging label canvas so users can test real OCR in 1 click
  const handleRunSamplePackagingOCR = async () => {
    const canvas = document.createElement('canvas');
    canvas.width = 900;
    canvas.height = 520;
    const ctx = canvas.getContext('2d');

    ctx.fillStyle = '#faf8f2';
    ctx.fillRect(0, 0, 900, 520);
    ctx.strokeStyle = '#145341';
    ctx.lineWidth = 10;
    ctx.strokeRect(24, 24, 852, 472);

    ctx.fillStyle = '#145341';
    ctx.fillRect(54, 54, 792, 92);
    ctx.fillStyle = '#ffffff';
    ctx.font = 'bold 46px sans-serif';
    ctx.fillText('AMUL TAAZA TONED MILK', 82, 116);

    ctx.fillStyle = '#18211d';
    ctx.font = 'bold 34px monospace';
    ctx.fillText('MRP RS 56.00 (INCL. TAXES)', 82, 224);

    const pkdIso = addDaysToISO('', -3);
    const expIso = addDaysToISO('', 4);
    const fmtSlash = (iso) => {
      const [y, m, d] = iso.split('-');
      return `${d}/${m}/${y}`;
    };

    ctx.fillStyle = '#0f172a';
    ctx.font = 'bold 40px monospace';
    ctx.fillText(`PKD ${fmtSlash(pkdIso)}`, 82, 314);
    ctx.fillText(`USE BY ${fmtSlash(expIso)}`, 82, 382);
    ctx.fillStyle = '#5c6962';
    ctx.font = '26px monospace';
    ctx.fillText('BATCH #AT209   KEEP REFRIGERATED', 82, 446);

    const dataUrl = canvas.toDataURL('image/png');
    await analyzeImageSource(dataUrl, canvas);
  };

  const handleManualBarcodeLookup = async () => {
    if (!draft?.barcode?.trim()) return;
    setLookingUpBarcode(true);
    const meta = await lookupProductByBarcode(draft.barcode.trim(), barcodeCache);
    setLookingUpBarcode(false);
    if (meta) {
      playCheckoutBeep('barcode', audioEnabled);
      setDraft((prev) => ({
        ...prev,
        name: meta.name,
        brand: meta.brand || prev.brand,
        category: meta.category || prev.category,
        zone: meta.zone || prev.zone,
        emoji: meta.emoji || prev.emoji,
        price: meta.price || prev.price,
        storageTip: meta.storageTip || prev.storageTip,
        lookupSource: meta.source,
      }));
      notify(`Matched "${meta.name}" via ${meta.source}`, 'success');
    } else {
      notify('Barcode not found online — type the name once and FreshBeep will remember it.', 'warn');
    }
  };

  const handleConfirmDraft = () => {
    if (!draft || !draft.name.trim()) {
      notify('Enter a product name first.', 'warn');
      return;
    }
    const cleanCode = draft.barcode?.trim();
    if (cleanCode) {
      onSaveBarcodeMemory(cleanCode, {
        name: draft.name.trim(),
        brand: draft.brand.trim() || 'Custom Saved',
        category: draft.category,
        zone: draft.zone,
        emoji: draft.emoji,
        price: Number(draft.price) || 60,
        openedDays: Number(draft.openedDays) || 3,
        storageTip: draft.storageTip,
      });
    }

    onAddItem({
      name: draft.name.trim(),
      brand: draft.brand.trim() || 'Kitchen Scan',
      category: draft.category,
      zone: draft.zone,
      emoji: draft.emoji || inferEmoji(draft.name),
      qty: Math.max(1, Number(draft.qty) || 1),
      unit: draft.unit || '1 pack',
      expiryDate: draft.expiryDate || addDaysToISO('', 5),
      opened: false,
      openedDays: Number(draft.openedDays) || 3,
      price: Number(draft.price) || 60,
      barcode: cleanCode || '',
      key: matchIngredientKey(draft.name),
      storageTip: draft.storageTip,
    });

    playCheckoutBeep('complete', audioEnabled);
    setDraft(null);
    setCapturedImageUrl('');
    setRawOcrText('');
    setOcrProgress({ progress: 0, status: '' });
  };

  // Demo Conveyor hands-free sequence
  const runDemoScanOnce = useCallback(
    (indexToUse) => {
      demoTimersRef.current.forEach((id) => clearTimeout(id));
      demoTimersRef.current = [];

      const item = DEMO_CONVEYOR_ITEMS[indexToUse % DEMO_CONVEYOR_ITEMS.length];
      setDemoCurrent(item);
      setDemoParsed(null);
      setResetProgress(0);
      setDemoPhase('barcode');

      playCheckoutBeep('barcode', audioEnabled);
      speakCue(item.name, audioEnabled);

      const t1 = setTimeout(() => {
        const parsed = parseExpiryFromOCR(item.ocrSample);
        setDemoParsed(parsed);
        setDemoPhase('date');
        playCheckoutBeep('date', audioEnabled);
        if (parsed.isoDate) {
          speakCue(`Expires ${formatShortDate(parsed.isoDate)}`, audioEnabled);
        }

        onAddItem(
          {
            ...item,
            expiryDate: parsed.isoDate || addDaysToISO('', 5),
            opened: false,
            key: matchIngredientKey(item.name),
          },
          true
        );
      }, 950);

      const t2 = setTimeout(() => {
        setDemoPhase('reset');
        setResetProgress(100);
      }, 1750);

      const t3 = setTimeout(() => {
        const nextIdx = (indexToUse + 1) % DEMO_CONVEYOR_ITEMS.length;
        setDemoIndex(nextIdx);
        setDemoPhase('idle');
        setResetProgress(0);
      }, 3250);

      demoTimersRef.current = [t1, t2, t3];
    },
    [audioEnabled, onAddItem]
  );

  // Clean auto-run start/stop
  useEffect(() => {
    if (demoAutoRun && mode === 'demo' && demoPhase === 'idle') {
      runDemoScanOnce(demoIndex);
    }
  }, [demoAutoRun, mode, demoPhase, demoIndex, runDemoScanOnce]);

  const handleQuickProduce = (preset) => {
    const days = produceStorage === 'fridge' ? preset.fridgeDays : preset.counterDays;
    const expiryDate = addDaysToISO('', days);
    playCheckoutBeep('complete', audioEnabled);
    speakCue(`${preset.name}. ${days} days fresh`, audioEnabled);
    onAddItem({
      key: preset.key,
      name: preset.name,
      brand: 'Fresh Produce',
      category: 'Produce',
      zone: produceStorage === 'fridge' ? 'Fridge' : 'Pantry',
      emoji: preset.emoji,
      qty: 1,
      unit: '1 pack',
      expiryDate,
      opened: false,
      openedDays: days,
      price: preset.price,
      barcode: '',
      storageTip: preset.storageTip,
    });
  };

  return (
    <div>
      <header className="page-header">
        <div>
          <h1 className="page-title">Home Checkout Scanner</h1>
          <p className="page-subtitle">
            Run the live camera to capture a frame, upload or take a photo of packaging for real barcode + date OCR, or try the hands-free checkout demo.
          </p>
        </div>
        <div className="header-actions">
          <div className="mode-tabs" role="tablist" aria-label="Scanner modes">
            <button
              id="tab-camera"
              className={`mode-tab ${mode === 'camera' ? 'active' : ''}`}
              onClick={() => switchMode('camera')}
              role="tab"
              aria-selected={mode === 'camera'}
            >
              <Camera size={16} />
              Live Camera
            </button>
            <button
              id="tab-upload"
              className={`mode-tab ${mode === 'upload' ? 'active' : ''}`}
              onClick={() => switchMode('upload')}
              role="tab"
              aria-selected={mode === 'upload'}
            >
              <Upload size={16} />
              Upload / Photo
            </button>
            <button
              id="tab-demo"
              className={`mode-tab ${mode === 'demo' ? 'active' : ''}`}
              onClick={() => switchMode('demo')}
              role="tab"
              aria-selected={mode === 'demo'}
            >
              <ScanBarcode size={16} />
              Demo Conveyor
            </button>
          </div>
        </div>
      </header>

      <div className="scanner-grid">
        {/* Left Main Scanner Card */}
        <div>
          <div className="card card-pad">
            {/* LIVE CAMERA MODE */}
            {mode === 'camera' && (
              <div>
                <div className="viewport-frame">
                  <video
                    ref={videoRef}
                    playsInline
                    muted
                    autoPlay
                    style={{
                      display: cameraActive ? 'block' : 'none',
                      transform: cameraFacing === 'user' ? 'scaleX(-1)' : 'none',
                    }}
                  />

                  <div className="viewport-overlay-top">
                    <div className="hud-tag">
                      <span className={`hud-dot ${cameraActive ? (autoCapture ? 'amber' : '') : 'idle'}`} />
                      {cameraActive
                        ? autoCapture
                          ? counterStatus === 'motion'
                            ? 'Counter Mode • Stabilizing item...'
                            : counterStatus === 'blur'
                              ? 'Counter Mode • Hold steady (blur skipped)'
                              : counterStatus === 'barcode'
                                ? 'Counter Mode • Barcode locked!'
                                : counterStatus === 'ocr'
                                  ? 'Counter Mode • Fast ROI scan...'
                                  : counterStatus === 'queued'
                                    ? 'Counter Mode • Queued — next item ready'
                                    : 'Counter Mode • Ready for next item'
                          : 'Camera live — ready to capture'
                        : 'Camera paused'}
                    </div>
                    {cameraActive && (
                      <div className="hud-tag mono">
                        {autoCapture && asyncQueueCount > 0
                          ? `BG QUEUE: ${asyncQueueCount}`
                          : autoCapture && counterLastMs != null
                            ? `${counterLastMs} ms`
                            : cameraFacing === 'environment'
                              ? 'REAR CAM'
                              : 'FRONT CAM'}
                      </div>
                    )}
                  </div>

                  {cameraActive && (
                    <div className="scan-reticle">
                      <span className="scan-corner tl" />
                      <span className="scan-corner tr" />
                      <span className="scan-corner bl" />
                      <span className="scan-corner br" />
                      <span className="scan-laser" />
                    </div>
                  )}

                  {flash && <div className="viewport-flash" />}

                  {!cameraActive && (
                    <div className="camera-empty">
                      <div className="camera-empty-icon">
                        <Camera size={28} />
                      </div>
                      <h3 style={{ fontSize: '1.08rem', color: '#fff', fontWeight: 600 }}>
                        Place your phone on the counter & scan
                      </h3>
                      <p style={{ fontSize: '0.86rem', color: '#bccac3' }}>
                        Start the live camera to click & capture grocery images directly — barcodes and printed EXP/MFD dates are read automatically.
                      </p>
                      {cameraError && (
                        <div
                          style={{
                            display: 'flex',
                            flexDirection: 'column',
                            gap: 8,
                            padding: '12px 14px',
                            borderRadius: 12,
                            background: 'rgba(191, 39, 39, 0.24)',
                            border: '1px solid rgba(252, 165, 165, 0.38)',
                            color: '#fee2e2',
                            fontSize: '0.8rem',
                            textAlign: 'left',
                            width: '100%',
                          }}
                        >
                          <div style={{ display: 'flex', alignItems: 'center', gap: 7, fontWeight: 700, color: '#fff' }}>
                            <AlertCircle size={15} style={{ flexShrink: 0, color: '#fca5a5' }} />
                            <span>{cameraError.title}</span>
                          </div>
                          <span style={{ lineHeight: 1.45, color: '#fecaca' }}>{cameraError.detail}</span>
                          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginTop: 2 }}>
                            {cameraError.inIframe && (
                              <a
                                href={typeof window !== 'undefined' ? window.location.href : '#'}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="btn btn-primary btn-sm"
                                style={{ textDecoration: 'none' }}
                              >
                                Open in Browser
                              </a>
                            )}
                            <button
                              type="button"
                              className="btn btn-secondary btn-sm"
                              style={{ background: '#fff', color: '#18211d' }}
                              onClick={() => takePhotoInputRef.current?.click()}
                            >
                              <Camera size={14} />
                              Take Photo Now
                            </button>
                          </div>
                        </div>
                      )}
                      <div
                        style={{
                          display: 'inline-flex',
                          gap: 6,
                          padding: 4,
                          borderRadius: 999,
                          background: 'rgba(255,255,255,0.1)',
                          border: '1px solid rgba(255,255,255,0.18)',
                        }}
                        role="group"
                        aria-label="Choose camera lens"
                      >
                        <button
                          type="button"
                          className={`btn btn-sm ${cameraFacing === 'environment' ? 'btn-primary' : ''}`}
                          style={
                            cameraFacing === 'environment'
                              ? { borderRadius: 999, minHeight: 30, padding: '4px 12px', fontSize: '0.78rem' }
                              : { borderRadius: 999, minHeight: 30, padding: '4px 12px', fontSize: '0.78rem', color: '#e2e8f0' }
                          }
                          onClick={() => {
                            setCameraFacing('environment');
                            startCamera('environment');
                          }}
                        >
                          Back Camera
                        </button>
                        <button
                          type="button"
                          className={`btn btn-sm ${cameraFacing === 'user' ? 'btn-primary' : ''}`}
                          style={
                            cameraFacing === 'user'
                              ? { borderRadius: 999, minHeight: 30, padding: '4px 12px', fontSize: '0.78rem' }
                              : { borderRadius: 999, minHeight: 30, padding: '4px 12px', fontSize: '0.78rem', color: '#e2e8f0' }
                          }
                          onClick={() => {
                            setCameraFacing('user');
                            startCamera('user');
                          }}
                        >
                          Front Camera
                        </button>
                      </div>
                      <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', justifyContent: 'center', marginTop: 4 }}>
                        <button id="btn-start-camera" className="btn btn-primary" onClick={() => startCamera(cameraFacing)}>
                          <Camera size={16} />
                          {cameraError ? `Retry ${cameraFacing === 'user' ? 'Front' : 'Back'} Camera` : `Start ${cameraFacing === 'user' ? 'Front' : 'Back'} Camera`}
                        </button>
                        <button className="btn btn-secondary" onClick={() => setMode('upload')}>
                          <Upload size={16} />
                          Upload / Take Photo
                        </button>
                      </div>
                    </div>
                  )}
                </div>

                {/* Camera Controls */}
                <div className="camera-controls">
                  <div className="camera-controls-primary">
                    {cameraActive ? (
                      <>
                        <button
                          id="btn-capture-frame"
                          className="btn btn-primary"
                          onClick={handleCameraCapture}
                          disabled={isScanningImage}
                        >
                          <Zap size={16} />
                          {isScanningImage ? 'Scanning frame...' : 'Capture & Scan'}
                        </button>
                        <button
                          className={`btn ${autoCapture ? 'btn-warm' : 'btn-soft'}`}
                          onClick={() => setAutoCapture((v) => !v)}
                        >
                          <RefreshCw size={15} />
                          {autoCapture ? 'Auto-Capture: ON' : 'Hands-Free Auto'}
                        </button>
                        <button
                          className="btn btn-secondary"
                          onClick={() => {
                            const next = cameraFacing === 'environment' ? 'user' : 'environment';
                            setCameraFacing(next);
                            startCamera(next);
                          }}
                          title={`Switch to ${cameraFacing === 'environment' ? 'Front' : 'Back'} camera`}
                        >
                          <SwitchCamera size={16} />
                          {cameraFacing === 'environment' ? 'Front' : 'Back'}
                        </button>
                        <button className="btn btn-secondary" onClick={stopCamera}>
                          <Square size={14} />
                          Stop
                        </button>
                      </>
                    ) : (
                      <button className="btn btn-soft btn-sm" onClick={handleRunSamplePackagingOCR}>
                        <Sparkles size={14} />
                        Test OCR with Sample Milk Label
                      </button>
                    )}
                  </div>
                  <button
                    className="btn btn-secondary btn-sm"
                    onClick={() => takePhotoInputRef.current?.click()}
                  >
                    <Camera size={14} />
                    Native Camera Shot
                  </button>
                </div>

                {cameraActive && videoDevices.length >= 2 && (
                  <div
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      gap: 8,
                      marginTop: 10,
                      flexWrap: 'wrap',
                    }}
                  >
                    <label
                      htmlFor="camera-lens-select"
                      style={{ fontSize: '0.76rem', fontWeight: 600, color: 'var(--ink-secondary)' }}
                    >
                      Lens:
                    </label>
                    <select
                      id="camera-lens-select"
                      className="select"
                      style={{ width: 'auto', minWidth: 180, minHeight: 34, padding: '4px 10px', fontSize: '0.78rem' }}
                      value={activeDeviceId}
                      onChange={(e) => {
                        const id = e.target.value;
                        const picked = videoDevices.find((d) => d.deviceId === id);
                        const guessedFacing = /front|user|selfie/i.test(picked?.label || '') ? 'user' : 'environment';
                        setActiveDeviceId(id);
                        setCameraFacing(guessedFacing);
                        startCamera(guessedFacing, id);
                      }}
                    >
                      {videoDevices.map((d, idx) => (
                        <option key={d.deviceId || idx} value={d.deviceId}>
                          {d.label || `Camera ${idx + 1}`}
                        </option>
                      ))}
                    </select>
                  </div>
                )}
              </div>
            )}

            {/* UPLOAD / TAKE PHOTO MODE */}
            {mode === 'upload' && (
              <div>
                <div
                  className={`upload-dropzone ${dragging ? 'dragging' : ''}`}
                  onDragOver={(e) => {
                    e.preventDefault();
                    setDragging(true);
                  }}
                  onDragLeave={() => setDragging(false)}
                  onDrop={(e) => {
                    e.preventDefault();
                    setDragging(false);
                    const file = e.dataTransfer.files?.[0];
                    handleImageFile(file);
                  }}
                >
                  <div className="dropzone-icon">
                    <ImageIcon size={26} />
                  </div>
                  <div>
                    <h3 style={{ fontSize: '1.08rem', fontWeight: 700, color: 'var(--ink)' }}>
                      Upload a photo or snap the package
                    </h3>
                    <p style={{ fontSize: '0.86rem', color: 'var(--ink-secondary)', marginTop: 4, maxWidth: 440 }}>
                      Works on milk pouches, paneer packs, spice jars, and boxes. FreshBeep scans both barcodes and printed EXP / MFD / Best Before dates right in your browser.
                    </p>
                  </div>

                  <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', justifyContent: 'center' }}>
                    <button
                      id="btn-take-photo"
                      className="btn btn-primary"
                      onClick={() => takePhotoInputRef.current?.click()}
                    >
                      <Camera size={16} />
                      Take Photo
                    </button>
                    <button
                      id="btn-upload-image"
                      className="btn btn-secondary"
                      onClick={() => uploadInputRef.current?.click()}
                    >
                      <Upload size={16} />
                      Upload Image
                    </button>
                    <button
                      id="btn-sample-ocr"
                      className="btn btn-soft"
                      onClick={handleRunSamplePackagingOCR}
                      disabled={isScanningImage}
                    >
                      <Sparkles size={15} />
                      Try Sample Label OCR
                    </button>
                  </div>
                  <p style={{ fontSize: '0.75rem', color: 'var(--ink-muted)' }}>
                    Or drag &amp; drop JPG, PNG, or WebP here • Photos stay locally on your device
                  </p>
                </div>
              </div>
            )}

            {/* Shared hidden file inputs */}
            <input
              ref={uploadInputRef}
              type="file"
              accept="image/*"
              style={{ display: 'none' }}
              onChange={(e) => {
                handleImageFile(e.target.files?.[0]);
                e.target.value = '';
              }}
            />
            <input
              ref={takePhotoInputRef}
              type="file"
              accept="image/*"
              capture="environment"
              style={{ display: 'none' }}
              onChange={(e) => {
                handleImageFile(e.target.files?.[0]);
                e.target.value = '';
              }}
            />

            {/* OCR / Capture Analysis Result Panel (shown for Camera + Upload modes) */}
            {mode !== 'demo' && (isScanningImage || draft || capturedImageUrl) && (
              <div className="scan-result-panel">
                <div className="ocr-header-row">
                  {capturedImageUrl && (
                    <img
                      src={capturedImageUrl}
                      alt="Captured grocery packaging"
                      className="ocr-thumb"
                    />
                  )}
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' }}>
                      <strong style={{ fontSize: '0.94rem' }}>
                        {isScanningImage ? ocrProgress.status || 'Analyzing image...' : 'Review & Confirm Item'}
                      </strong>
                      {draft?.confidence && (
                        <span
                          className={`status-pill ${
                            draft.confidence === 'high'
                              ? 'fresh'
                              : draft.confidence === 'medium'
                                ? 'soon'
                                : 'urgent'
                          }`}
                        >
                          <span className="status-dot" />
                          {draft.confidence === 'high'
                            ? 'Date matched'
                            : draft.confidence === 'medium'
                              ? 'Verify date'
                              : 'Pick date manually'}
                        </span>
                      )}
                    </div>

                    {isScanningImage && (
                      <div className="progress-track">
                        <div className="progress-fill" style={{ width: `${ocrProgress.progress}%` }} />
                      </div>
                    )}

                    {!isScanningImage && draft && (
                      <p style={{ fontSize: '0.78rem', color: 'var(--ink-secondary)', marginTop: 4 }}>
                        {draft.ocrSource}
                        {draft.matchedSnippet ? ` • "${draft.matchedSnippet}"` : ''}
                        {draft.mfdDate ? ` • MFD/PKD: ${formatFriendlyDate(draft.mfdDate)}` : ''}
                      </p>
                    )}
                    {!isScanningImage && draft?.lookupSource && (
                      <p style={{ fontSize: '0.74rem', color: 'var(--primary)', fontWeight: 600, marginTop: 2 }}>
                        Source: {draft.lookupSource}
                      </p>
                    )}
                  </div>
                </div>

                {!isScanningImage && draft && (
                  <>
                    <div className="scan-form-grid">
                      <label className="field">
                        <span className="field-label">Product Name</span>
                        <input
                          className="input"
                          value={draft.name}
                          onChange={(e) => setDraft({ ...draft, name: e.target.value, emoji: inferEmoji(e.target.value) })}
                          placeholder="e.g. Amul Taaza Milk"
                        />
                      </label>

                      <label className="field">
                        <span className="field-label">Expiry / Best Before Date</span>
                        <input
                          type="date"
                          className="input"
                          value={draft.expiryDate}
                          onChange={(e) => setDraft({ ...draft, expiryDate: e.target.value })}
                        />
                        <div style={{ display: 'flex', gap: 5, flexWrap: 'wrap', alignItems: 'center', marginTop: 4 }}>
                          {draft.mfdDate && (
                            <span style={{ fontSize: '0.68rem', color: 'var(--primary)', fontWeight: 600, marginRight: 2 }}>
                              From MFD:
                            </span>
                          )}
                          {[
                            { label: '+3d', days: 3 },
                            { label: '+7d', days: 7 },
                            { label: '+1m', months: 1 },
                            { label: '+6m', months: 6 },
                            { label: '+1y', months: 12 },
                            { label: '+2y', months: 24 },
                            { label: '+3y', months: 36 },
                          ].map((p) => (
                            <button
                              key={p.label}
                              type="button"
                              className="btn btn-secondary btn-sm"
                              style={{ padding: '3px 8px', minHeight: 28, fontSize: '0.73rem' }}
                              onClick={() => {
                                const base = draft.mfdDate || '';
                                const nextExp = p.months ? addMonthsToISO(base, p.months) : addDaysToISO(base, p.days);
                                setDraft({ ...draft, expiryDate: nextExp });
                              }}
                              title={
                                draft.mfdDate
                                  ? `Add ${p.label} from MFD (${formatFriendlyDate(draft.mfdDate)})`
                                  : `Add ${p.label} from today`
                              }
                            >
                              {p.label}
                            </button>
                          ))}
                        </div>
                      </label>

                      <label className="field">
                        <span className="field-label">Barcode / QR Code (EAN / UPC / QR)</span>
                        <div style={{ display: 'flex', gap: 6 }}>
                          <input
                            className="input mono"
                            value={draft.barcode}
                            onChange={(e) => setDraft({ ...draft, barcode: e.target.value })}
                            placeholder="Optional barcode"
                          />
                          <button
                            type="button"
                            className="btn btn-secondary btn-sm"
                            onClick={handleManualBarcodeLookup}
                            disabled={lookingUpBarcode || !draft.barcode}
                            title="Lookup on Open Food Facts"
                          >
                            <Search size={14} />
                          </button>
                        </div>
                      </label>

                      <label className="field">
                        <span className="field-label">Storage Zone</span>
                        <select
                          className="select"
                          value={draft.zone}
                          onChange={(e) => setDraft({ ...draft, zone: e.target.value })}
                        >
                          {ZONES.map((z) => (
                            <option key={z} value={z}>
                              {z}
                            </option>
                          ))}
                        </select>
                      </label>

                      <label className="field">
                        <span className="field-label">Quantity &amp; Price (₹)</span>
                        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 6 }}>
                          <input
                            type="number"
                            min="1"
                            className="input"
                            value={draft.qty}
                            onChange={(e) => setDraft({ ...draft, qty: e.target.value })}
                          />
                          <input
                            type="number"
                            min="1"
                            className="input"
                            value={draft.price}
                            onChange={(e) => setDraft({ ...draft, price: e.target.value })}
                            placeholder="₹"
                          />
                        </div>
                      </label>

                      <label className="field">
                        <span className="field-label">Brand</span>
                        <input
                          className="input"
                          value={draft.brand}
                          onChange={(e) => setDraft({ ...draft, brand: e.target.value })}
                          placeholder="e.g. Amul, MTR, Local"
                        />
                      </label>
                    </div>

                    {rawOcrText && (
                      <div className="ocr-raw">
                        <div style={{ fontSize: '0.68rem', textTransform: 'uppercase', letterSpacing: '0.06em', color: 'var(--ink-muted)', marginBottom: 4 }}>
                          Raw OCR Readout
                        </div>
                        {rawOcrText}
                      </div>
                    )}

                    <div style={{ display: 'flex', gap: 8, marginTop: 14, flexWrap: 'wrap' }}>
                      <button id="btn-confirm-scanned-item" className="btn btn-primary" onClick={handleConfirmDraft}>
                        <Check size={16} />
                        Add to {draft.zone}
                      </button>
                      {capturedImageUrl && (
                        <button
                          type="button"
                          className="btn btn-soft"
                          onClick={async () => {
                            try {
                              const rotated = await rotateImageDataUrl(capturedImageUrl, 90);
                              await analyzeImageSource(rotated);
                            } catch {
                              notify('Could not rotate image.', 'warn');
                            }
                          }}
                          disabled={isScanningImage}
                        >
                          <RotateCw size={15} />
                          Rotate 90° &amp; Re-scan
                        </button>
                      )}
                      {capturedImageUrl && (
                        <button
                          className="btn btn-soft"
                          onClick={async () => {
                            if (isScanningImage) return;
                            try {
                              setIsScanningImage(true);
                              setOcrProgress({ progress: 15, status: 'Starting HD Deep Scan (PP-OCRv5 Server)...' });
                              const res = await extractTextWithServerOCR(capturedImageUrl, (p) => {
                                setOcrProgress({ progress: Math.max(15, Math.min(98, p.progress)), status: p.status });
                              });
                              const text = res?.text || '';
                              setRawOcrText(text);
                              const parsed = parseExpiryFromOCR(text);
                              if (parsed.isoDate) {
                                playCheckoutBeep('date', audioEnabled);
                                speakCue(`Expires ${formatShortDate(parsed.isoDate)}`, audioEnabled);
                              } else {
                                playCheckoutBeep('error', audioEnabled);
                              }
                              setDraft((prev) => ({
                                ...(prev || EMPTY_DRAFT),
                                expiryDate: parsed.isoDate || prev?.expiryDate || '',
                                mfdDate: parsed.mfdDate || prev?.mfdDate || '',
                                ocrSource: parsed.source,
                                ocrEngine: res?.engine || 'PP-OCRv5 HD Server',
                                confidence: parsed.confidence,
                                matchedSnippet: parsed.matchedSnippet,
                              }));
                              setOcrProgress({ progress: 100, status: 'HD scan complete' });
                            } catch (err) {
                              console.warn('HD Deep Scan failed:', err);
                              notify('HD Deep Scan could not load. Check connection and try again.', 'warn');
                            } finally {
                              setIsScanningImage(false);
                            }
                          }}
                          disabled={isScanningImage}
                          title="Uses larger open-source PP-OCRv5 Server ONNX model (₹0/scan, cached after first download)"
                        >
                          <Search size={15} />
                          Deep Scan (HD)
                        </button>
                      )}
                      <button
                        className="btn btn-secondary"
                        onClick={() => {
                          setDraft(null);
                          setCapturedImageUrl('');
                          setRawOcrText('');
                        }}
                      >
                        Clear
                      </button>
                    </div>
                  </>
                )}
              </div>
            )}

            {/* DEMO CONVEYOR MODE */}
            {mode === 'demo' && (
              <div>
                <div className="conveyor-stage">
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                    <span className="hud-tag">
                      <span className={`hud-dot ${demoPhase === 'idle' ? 'idle' : demoPhase === 'reset' ? 'amber' : ''}`} />
                      {demoPhase === 'idle' && 'Ready for next grocery item'}
                      {demoPhase === 'barcode' && 'Beep 1 — Barcode recognized'}
                      {demoPhase === 'date' && 'Beep 2 — Expiry date locked in'}
                      {demoPhase === 'reset' && 'Auto-resetting in 1.5s...'}
                    </span>
                    <span className="hud-tag mono">
                      Item {demoIndex + 1} / {DEMO_CONVEYOR_ITEMS.length}
                    </span>
                  </div>

                  <div style={{ margin: '20px 0' }}>
                    {demoCurrent ? (
                      <div className="conveyor-packet">
                        <div className="packet-emoji">{demoCurrent.emoji}</div>
                        <div style={{ flex: 1, minWidth: 0 }}>
                          <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                            <strong style={{ fontSize: '1.12rem', color: '#fff' }}>{demoCurrent.name}</strong>
                            <span className="mono" style={{ fontSize: '0.72rem', color: '#86efac' }}>
                              #{demoCurrent.barcode}
                            </span>
                          </div>
                          <p style={{ fontSize: '0.82rem', color: '#b7c7bf', marginTop: 4 }}>
                            {demoCurrent.brand} • {demoCurrent.unit} • Zone: {demoCurrent.zone}
                          </p>
                          <div
                            className="mono"
                            style={{
                              marginTop: 8,
                              padding: '7px 10px',
                              borderRadius: 8,
                              background: 'rgba(0,0,0,0.28)',
                              fontSize: '0.74rem',
                              color: demoPhase === 'barcode' ? '#9ca3af' : '#dcfce7',
                              whiteSpace: 'pre-line',
                            }}
                          >
                            {demoPhase === 'barcode'
                              ? 'Reading printed expiry / MFD text...'
                              : `${demoCurrent.ocrSample}\n→ Parsed: ${demoParsed?.isoDate ? formatFriendlyDate(demoParsed.isoDate) : 'checking...'}`}
                          </div>
                        </div>
                      </div>
                    ) : (
                      <div style={{ textAlign: 'center', padding: '26px 12px' }}>
                        <div style={{ fontSize: '2.2rem', marginBottom: 8 }}>🛒</div>
                        <p style={{ fontSize: '1.02rem', fontWeight: 600, color: '#fff' }}>
                          Hear the hands-free supermarket checkout loop
                        </p>
                        <p style={{ fontSize: '0.84rem', color: '#b7c7bf', marginTop: 4 }}>
                          Beep 1 identifies the barcode + speaks the name. Beep 2 parses the printed date, adds it to inventory, and auto-resets.
                        </p>
                      </div>
                    )}
                  </div>

                  <div>
                    <div className="scan-steps-row">
                      <div className={`scan-step-pill ${demoPhase === 'barcode' ? 'active' : demoPhase !== 'idle' ? 'done' : ''}`}>
                        <strong>1. Barcode Beep</strong>
                        <div style={{ fontSize: '0.71rem', marginTop: 2 }}>ID + Voice readout</div>
                      </div>
                      <div className={`scan-step-pill ${demoPhase === 'date' ? 'active' : demoPhase === 'reset' ? 'done' : ''}`}>
                        <strong>2. Date OCR</strong>
                        <div style={{ fontSize: '0.71rem', marginTop: 2 }}>MFD / EXP / BB parse</div>
                      </div>
                      <div className={`scan-step-pill ${demoPhase === 'reset' ? 'active' : ''}`}>
                        <strong>3. Auto-Reset</strong>
                        <div style={{ fontSize: '0.71rem', marginTop: 2 }}>No tapping needed</div>
                      </div>
                    </div>
                    {demoPhase === 'reset' && (
                      <div className="progress-track" style={{ background: 'rgba(255,255,255,0.14)', marginTop: 12 }}>
                        <div
                          className="progress-fill"
                          style={{
                            width: `${resetProgress}%`,
                            background: '#4ade80',
                            transition: 'width 1.45s linear',
                          }}
                        />
                      </div>
                    )}
                  </div>
                </div>

                <div className="demo-controls">
                  <button
                    id="btn-scan-next-demo"
                    className="btn btn-primary"
                    onClick={() => runDemoScanOnce(demoIndex)}
                    disabled={demoPhase !== 'idle'}
                  >
                    <Volume2 size={16} />
                    Scan Next Item
                  </button>
                  <button
                    className={`btn ${demoAutoRun ? 'btn-danger-soft' : 'btn-soft'}`}
                    onClick={() => setDemoAutoRun((v) => !v)}
                  >
                    {demoAutoRun ? <Pause size={15} /> : <Play size={15} />}
                    {demoAutoRun ? 'Pause Continuous Loop' : 'Run Hands-Free Loop'}
                  </button>
                </div>
              </div>
            )}
          </div>

          {/* Quick-Add Fresh Produce (No Barcode Fallback) */}
          <div className="card card-pad" style={{ marginTop: 20 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
              <div>
                <h2 style={{ fontFamily: 'var(--font-display)', fontSize: '1.22rem', fontWeight: 600 }}>
                  Fresh Produce Quick-Add
                </h2>
                <p style={{ fontSize: '0.82rem', color: 'var(--ink-secondary)', marginTop: 2 }}>
                  No barcode or expiry date? Tap once to estimate shelf life automatically.
                </p>
              </div>
              <div className="mode-tabs">
                <button
                  className={`mode-tab ${produceStorage === 'fridge' ? 'active' : ''}`}
                  style={{ padding: '6px 11px', fontSize: '0.79rem' }}
                  onClick={() => setProduceStorage('fridge')}
                >
                  Fridge
                </button>
                <button
                  className={`mode-tab ${produceStorage === 'counter' ? 'active' : ''}`}
                  style={{ padding: '6px 11px', fontSize: '0.79rem' }}
                  onClick={() => setProduceStorage('counter')}
                >
                  Counter
                </button>
              </div>
            </div>

            <div className="produce-grid">
              {PRODUCE_PRESETS.map((p) => {
                const days = produceStorage === 'fridge' ? p.fridgeDays : p.counterDays;
                return (
                  <button key={p.key} className="produce-tile" onClick={() => handleQuickProduce(p)}>
                    <span className="produce-emoji">{p.emoji}</span>
                    <span className="produce-name">{p.name.replace(/\s*\(.+\)/, '')}</span>
                    <span className="produce-days">~{days}d {produceStorage}</span>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Collapsible Date-Parser Lab */}
          <div className="card card-pad" style={{ marginTop: 20 }}>
            <button
              style={{
                width: '100%',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                textAlign: 'left',
              }}
              onClick={() => setShowLab((v) => !v)}
            >
              <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                <div
                  style={{
                    width: 34,
                    height: 34,
                    borderRadius: 10,
                    background: 'var(--accent-warm-soft)',
                    color: '#9e4521',
                    display: 'grid',
                    placeItems: 'center',
                  }}
                >
                  <FlaskConical size={17} />
                </div>
                <div>
                  <h3 style={{ fontSize: '0.96rem', fontWeight: 700 }}>Expiry Date-Parser Lab</h3>
                  <p style={{ fontSize: '0.78rem', color: 'var(--ink-secondary)' }}>
                    Test messy dot-matrix EXP, PKD/MFD, and &ldquo;Best before X months&rdquo; strings
                  </p>
                </div>
              </div>
              {showLab ? <ChevronUp size={18} /> : <ChevronDown size={18} />}
            </button>

            {showLab && (
              <div style={{ marginTop: 16 }}>
                <div className="chip-row" style={{ marginBottom: 10 }}>
                  {OCR_TEST_PRESETS.map((preset) => (
                    <button
                      key={preset.label}
                      className={`chip ${labInput === preset.text ? 'active' : ''}`}
                      onClick={() => setLabInput(preset.text)}
                    >
                      {preset.label}
                    </button>
                  ))}
                </div>
                <textarea
                  className="textarea mono"
                  rows={3}
                  value={labInput}
                  onChange={(e) => setLabInput(e.target.value)}
                  style={{ fontSize: '0.82rem' }}
                />
                <div
                  style={{
                    marginTop: 12,
                    padding: '12px 14px',
                    borderRadius: 12,
                    background: 'var(--bg)',
                    display: 'flex',
                    justifyContent: 'space-between',
                    alignItems: 'center',
                    gap: 10,
                    flexWrap: 'wrap',
                  }}
                >
                  <div>
                    <div style={{ fontSize: '0.74rem', color: 'var(--ink-muted)', fontWeight: 600 }}>
                      PARSED EXPIRY
                    </div>
                    <div style={{ fontWeight: 700, fontSize: '1.02rem', marginTop: 2 }}>
                      {labParsed.isoDate ? formatFriendlyDate(labParsed.isoDate) : 'No date detected'}
                    </div>
                    {labParsed.mfdDate && (
                      <div style={{ fontSize: '0.8rem', fontWeight: 600, color: 'var(--primary)', marginTop: 2 }}>
                        MFD / PKD: {formatFriendlyDate(labParsed.mfdDate)}
                      </div>
                    )}
                    <div style={{ fontSize: '0.78rem', color: 'var(--ink-secondary)', marginTop: 2 }}>
                      {labParsed.source}
                    </div>
                  </div>
                  <span
                    className={`status-pill ${
                      labParsed.confidence === 'high'
                        ? 'fresh'
                        : labParsed.confidence === 'medium'
                          ? 'soon'
                          : 'urgent'
                    }`}
                  >
                    {labParsed.confidence.toUpperCase()} CONFIDENCE
                  </span>
                </div>
              </div>
            )}
          </div>
        </div>

        {/* Right Column: Live Receipt / Recent Scan Tape */}
        <aside className="card card-pad tape-aside">
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
            <div>
              <h2 style={{ fontFamily: 'var(--font-display)', fontSize: '1.22rem', fontWeight: 600 }}>
                Scan Tape
              </h2>
              <p style={{ fontSize: '0.78rem', color: 'var(--ink-muted)' }}>
                {recentTape.length === 0 ? 'Waiting for first beep' : `${recentTape.length} item${recentTape.length > 1 ? 's' : ''} scanned`}
              </p>
            </div>
            {recentTape.length > 0 && (
              <button className="btn btn-secondary btn-sm" onClick={onUndoLast}>
                <Undo2 size={14} />
                Undo
              </button>
            )}
          </div>

          {recentTape.length === 0 ? (
            <div className="empty-state" style={{ padding: '32px 12px' }}>
              <div style={{ fontSize: '1.9rem', marginBottom: 6 }}>🧾</div>
              <p style={{ fontSize: '0.84rem' }}>
                Scanned items appear here automatically like a supermarket receipt.
              </p>
            </div>
          ) : (
            <div className="tape-list">
              {recentTape.map((item) => {
                const tier = getFreshnessTier(item.expiryDate);
                return (
                  <div key={item.id} className="tape-item">
                    <div className="tape-emoji">{item.emoji}</div>
                    <div style={{ flex: 1, minWidth: 0 }}>
                      <div style={{ fontSize: '0.86rem', fontWeight: 600, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                        {item.name}
                      </div>
                      <div style={{ fontSize: '0.74rem', color: 'var(--ink-muted)' }}>
                        {item.verifying
                          ? `${item.zone} • Verifying date…`
                          : `${item.zone} • Exp ${formatShortDate(item.expiryDate)}`}
                      </div>
                    </div>
                    {item.verifying ? (
                      <span className="status-pill soon">Verifying…</span>
                    ) : (
                      <span className={`status-pill ${tier.key}`}>{tier.days <= 0 ? 'Now' : `${tier.days}d`}</span>
                    )}
                  </div>
                );
              })}
            </div>
          )}

          <div
            style={{
              marginTop: 18,
              paddingTop: 14,
              borderTop: '1px solid var(--border)',
              fontSize: '0.78rem',
              color: 'var(--ink-secondary)',
              display: 'flex',
              flexDirection: 'column',
              gap: 6,
            }}
          >
            <div style={{ fontWeight: 700, color: 'var(--ink)' }}>Quick Checkout Tips</div>
            <div>• First beep confirms product; second beep locks expiry.</div>
            <div>• New barcodes you save once are remembered locally forever.</div>
            <div>• Use the Sample Label OCR button to test <strong>PP-OCRv5 ONNX</strong> without a photo handy.</div>
            <div>• Crop or move closer to the date stamp for highest accuracy on jars and pouches.</div>
          </div>
        </aside>
      </div>
    </div>
  );
}

function extractPriceFromOCR(raw = '') {
  if (!raw || !raw.trim()) return null;
  // Remove unit-price expressions (e.g. "₹2.65/mL", "Rs 0.50 per g") so they never beat the actual MRP
  const cleaned = raw
    .replace(/(?:₹|rs\.?|inr)\s*\d+(?:\.\d{1,2})?\s*(?:\/|per)\s*(?:ml|g|gm|gms|kg|l|ltr|unit|pc|pcs|pack|tab|cap)/gi, ' ')
    .replace(/\b\d+(?:\.\d{1,2})?\s*\/\s*(?:ml|g|gm|kg|l|ltr|unit|pc)\b/gi, ' ');

  const candidates = [];
  // Prefer explicit MRP / M.R.P. / NRP / OCR-mangled MNRPR / IARPR matches first
  for (const m of cleaned.matchAll(/\b(?:M\.?\s*R\.?\s*P\.?|NRP|[IM]A?N?RPR)\s*[:.=₹-]?\s*(?:RS\.?|INR|₹)?\s*[:.=₹-]?\s*(\d{1,5})(?:[.,]\d{1,2})?/gi)) {
    const val = parseInt(m[1], 10);
    if (val >= 5 && val <= 15000) candidates.push({ val, rank: 2 });
  }
  // Indian rupee suffix notation: "599/-" (very common on two-column packaging tables)
  for (const m of cleaned.matchAll(/\b(\d{2,5})\s*\/-\b|\b(\d{2,5})\s*\/-(?!\w)/g)) {
    const val = parseInt(m[1] || m[2], 10);
    if (val >= 5 && val <= 15000) candidates.push({ val, rank: 2 });
  }
  // Fallback to explicit ₹ / Rs. / INR amounts
  for (const m of cleaned.matchAll(/(?:₹|\bRS\.?|\bINR)\s*[:.=]?\s*(\d{1,5})(?:[.,]\d{1,2})?/gi)) {
    const val = parseInt(m[1], 10);
    if (val >= 5 && val <= 15000) candidates.push({ val, rank: 1 });
  }
  if (candidates.length === 0) return null;
  // Sort by explicit MRP rank first, then largest value (avoids picking small tax/unit values)
  candidates.sort((a, b) => b.rank - a.rank || b.val - a.val);
  return candidates[0].val;
}

function guessNameFromText(raw = '') {
  if (!raw || !raw.trim()) return '';
  const metadataNoiseRe =
    /\b(?:NET\s*(?:QTY|WT|VOL|WEIGHT)|INCL\.?\s*(?:OF\s*)?ALL\s*TAXES|UNIT\s*SALE\s*PRICE|PER\s*(?:ML|GM?|KG|UNIT)|MFD\s*BY|MANUFACTURED\s*BY|MARKETED\s*BY|CUSTOMER\s*CARE|TOLL\s*FREE|EMAIL|WWW\.|\.COM|ADDRESS|PIN\s*CODE|FSSAI|LIC\.?\s*NO|BATCH\s*NO|KEEP\s*(?:OUT|AWAY|IN\s*A\s*COOL)|FOR\s*EXTERNAL\s*USE|INGREDIENTS|DIRECTIONS)\b/i;

  // Cut flattened PP-OCRv5 strings before packaging metadata (MRP, PKD, MFD, EXP, B.NO, B.HO, etc.)
  const stripped = raw
    .split(/\r?\n/)
    .filter((line) => !metadataNoiseRe.test(line))
    .map((line) =>
      line
        .replace(/\b(?:M\.?\s*R\.?\s*P\.?|NRP|RS\.?|INR|PKD|PKG|MFD|MFG|EXP(?:IRY)?|EXD|USE\s*(?:BY|BEFORE)|BEST\s*BEFORE|BBD|B\.?\s*[NH]O\.?|BATCH|LOT|KEEP\s*REFRIGERATED)\b.*$/i, '')
        .replace(/\(.*$/, '')
        .replace(/\b\d{1,2}[./-]\d{1,2}(?:[./-]\d{2,4})?\b/g, ' ')
        .replace(/\b\d{1,2}[./-]?20[2-3]\d\S*/g, ' ')
        .replace(/\b(?=[a-zA-Z0-9]*\d)(?=[a-zA-Z0-9]*[a-zA-Z])[a-zA-Z0-9]+\b/g, ' ')
        .replace(/\b[a-zA-Z]{1,2}\b/g, ' ')
        .replace(/\b(?:INSERT\s*STRAW|TEAR\s*HERE|OPEN\s*HERE|CUT\s*HERE|PULL\s*TAB|SHAKE\s*WELL)\b/gi, ' ')
        .replace(/[^a-zA-Z\s\-&]/g, ' ')
        .replace(/\s+/g, ' ')
        .trim()
    )
    .filter((l) => {
      if (l.length < 4) return false;
      const words = l.split(/\s+/).filter(Boolean);
      const realWords = words.filter((w) => w.length >= 3 && /[aeiou]/i.test(w));
      if (realWords.length === 0) return false;
      // Reject garbled lines with very low vowel ratio (typical of skewed/blurred OCR)
      const letters = l.replace(/[^a-zA-Z]/g, '');
      const vowels = (letters.match(/[aeiou]/gi) || []).length;
      if (letters.length >= 6 && vowels / letters.length < 0.22) return false;
      return true;
    });

  if (stripped.length === 0) return '';
  const best = stripped[0].length > 36 ? stripped[0].slice(0, 36).trim() : stripped[0];
  return best
    .toLowerCase()
    .replace(/\b\w/g, (c) => c.toUpperCase());
}
