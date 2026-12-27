import React, { useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { CameraView, useCameraPermissions } from 'expo-camera';
import * as Haptics from 'expo-haptics';
import { COLORS, RADII } from '../theme.js';
import {
  addMonthsToISO,
  formatFriendlyDate,
  parseExpiryFromOCR,
} from '../utils/dateParser.js';
import {
  computeBase64Digest,
  createZeroTapController,
  inferMobileZone,
} from '../utils/zeroTapController.js';
import { extractPriceFromOCR, guessNameFromText } from '../utils/scannerHelpers.js';
import { CURRENCIES, DATE_TYPES } from '../utils/kitchenHelpers.js';

const ZONES = ['Fridge', 'Freezer', 'Pantry', 'Spice Rack'];

function isoPlusDays(days) {
  const d = new Date();
  d.setDate(d.getDate() + days);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function filterBlocksToGuideBox(result, photo) {
  const fullText = String(result?.text || '').trim();
  const blocks = Array.isArray(result?.blocks) ? result.blocks : [];
  const imgW = Number(photo?.width) || 0;
  const imgH = Number(photo?.height) || 0;
  if (!blocks.length || imgW <= 0 || imgH <= 0) return fullText;

  const inside = blocks.filter((block) => {
    const f = block?.frame;
    if (!f || !Number.isFinite(f.left) || !Number.isFinite(f.top)) return false;
    const cx = (f.left + (Number(f.width) || 0) / 2) / imgW;
    const cy = (f.top + (Number(f.height) || 0) / 2) / imgH;
    return cy >= 0.18 && cy <= 0.82 && cx >= 0.04 && cx <= 0.96;
  });

  if (!inside.length) return fullText;
  const filteredText = inside
    .map((b) => String(b?.text || '').trim())
    .filter(Boolean)
    .join('\n');
  if (!filteredText) return fullText;

  const parsedFiltered = parseExpiryFromOCR(filteredText);
  if (parsedFiltered.isoDate || parsedFiltered.mfdDate) return filteredText;
  return fullText;
}

function stripOcrServiceNotices(text = '') {
  return String(text || '')
    .replace(/\[Note:[^\]]*\]/gi, ' ')
    .replace(/Get your own free OCR API key[^\n]*/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export default function CaptureModal({
  visible,
  onClose,
  onSaveItem,
  settings,
  currency,
  hasNativeMlKit,
  getMLKit,
}) {
  const [permission, requestPermission] = useCameraPermissions();
  const [step, setStep] = useState('choose'); // 'choose' | 'scan' | 'code' | 'review'
  const [facing, setFacing] = useState('back');
  const [torch, setTorch] = useState(false);
  const [autoScan, setAutoScan] = useState(true);
  const [isReading, setIsReading] = useState(false);
  const [banner, setBanner] = useState('Align date inside box — holds 2 matching reads');
  const [bannerTone, setBannerTone] = useState('idle');
  const [lastRawText, setLastRawText] = useState('');

  // Review form state
  const [productName, setProductName] = useState('');
  const [quantity, setQuantity] = useState('1');
  const [unitLabel, setUnitLabel] = useState('pack');
  const [zone, setZone] = useState('Fridge');
  const [expiryDate, setExpiryDate] = useState('');
  const [mfdDate, setMfdDate] = useState('');
  const [dateType, setDateType] = useState('best_before');
  const [price, setPrice] = useState('');
  const [barcode, setBarcode] = useState('');
  const [scanNote, setScanNote] = useState('');
  const [engineUsed, setEngineUsed] = useState('Manual entry');
  const [rawText, setRawText] = useState('');

  const cameraRef = useRef(null);
  const busyRef = useRef(false);
  const lastDigestRef = useRef('');
  const controllerRef = useRef(null);
  if (!controllerRef.current) {
    controllerRef.current = createZeroTapController({
      cooldownMs: 4000,
      requiredVotes: hasNativeMlKit ? 2 : 1,
      allowRelativeFromToday: false,
    });
  }

  const currencyCfg = CURRENCIES.find((c) => c.code === currency) || CURRENCIES[0];

  useEffect(() => {
    if (!visible) {
      setStep('choose');
      setTorch(false);
      setIsReading(false);
      busyRef.current = false;
      lastDigestRef.current = '';
      controllerRef.current.reset();
    }
  }, [visible]);

  function openReviewWithDraft(draft = {}) {
    setProductName(draft.name || '');
    setQuantity(String(draft.qty ?? 1));
    setUnitLabel(draft.unit || 'pack');
    setZone(draft.zone || inferMobileZone(draft.name || '', draft.rawText || ''));
    setExpiryDate(draft.expiryDate || '');
    setMfdDate(draft.mfdDate || '');
    setDateType(
      draft.dateType ||
        (draft.expiryDate ? 'best_before' : draft.mfdDate ? 'mfd_only' : 'unknown')
    );
    setPrice(draft.price ? String(draft.price) : '');
    setBarcode(draft.barcode || '');
    setScanNote(draft.note || '');
    setEngineUsed(draft.engine || 'Manual entry');
    setRawText(draft.rawText || '');
    setStep('review');
  }

  async function recognizeTextFromPhoto(photo) {
    const endpoint = (settings?.customEndpoint || '').trim();
    if (endpoint && photo?.base64) {
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), 30000);
      try {
        const res = await fetch(endpoint, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            image: `data:image/jpeg;base64,${photo.base64}`,
            rotateDeg: 0,
            mode: 'text',
          }),
          signal: ctrl.signal,
        });
        if (!res.ok) throw new Error(`Server returned ${res.status}`);
        const json = await res.json();
        return { text: String(json?.text || '').trim(), engine: 'GLM-OCR Server' };
      } finally {
        clearTimeout(timer);
      }
    }

    const mlKit = await getMLKit();
    if (mlKit?.recognize && photo?.uri) {
      const result = await mlKit.recognize(photo.uri);
      return {
        text: filterBlocksToGuideBox(result, photo),
        engine: 'Google ML Kit (Offline)',
      };
    }

    const form = new FormData();
    form.append('base64Image', `data:image/jpeg;base64,${photo.base64}`);
    form.append('language', 'eng');
    form.append('OCREngine', '2');
    form.append('scale', 'true');
    form.append('isOverlayRequired', 'false');

    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 20000);
    try {
      const res = await fetch('https://api.ocr.space/parse/image', {
        method: 'POST',
        headers: { apikey: (settings?.ocrSpaceKey || '').trim() || 'helloworld' },
        body: form,
        signal: ctrl.signal,
      });
      if (!res.ok) {
        if (res.status === 429) {
          throw new Error('HTTP 429 rate limit — use ML Kit APK or add a free OCR.space key');
        }
        throw new Error(`OCR service HTTP ${res.status}`);
      }
      const json = await res.json();
      const raw = (json?.ParsedResults || []).map((r) => r?.ParsedText || '').join('\n').trim();
      return { text: stripOcrServiceNotices(raw), engine: 'OCR.space Cloud' };
    } finally {
      clearTimeout(timer);
    }
  }

  async function scanCurrentFrame(manual = false) {
    if (busyRef.current || !cameraRef.current || !permission?.granted || step !== 'scan') return;
    busyRef.current = true;
    setIsReading(true);
    if (manual) {
      setBanner('Reading date on pack...');
      setBannerTone('idle');
    }

    try {
      const needBase64 = !hasNativeMlKit || Boolean((settings?.customEndpoint || '').trim());
      const photo = await cameraRef.current.takePictureAsync({
        base64: needBase64,
        quality: hasNativeMlKit ? 0.78 : 0.65,
        shutterSound: false,
      });
      if (!photo?.uri && !photo?.base64) {
        if (manual) {
          setBanner('Could not capture frame — hold steady and retry.');
          setBannerTone('warn');
        }
        return;
      }

      if (needBase64 && photo?.base64) {
        const digest = computeBase64Digest(photo.base64);
        if (!manual && digest && digest === lastDigestRef.current) return;
        lastDigestRef.current = digest;
      }

      const { text: ocrText, engine } = await recognizeTextFromPhoto(photo);
      setLastRawText(ocrText);

      if (!ocrText) {
        if (manual) {
          openReviewWithDraft({
            note: 'We could not find a date — enter it below or mark as unknown.',
            engine,
          });
        }
        return;
      }

      const result = controllerRef.current.processFrame({
        barcode: '',
        productMeta: null,
        ocrText,
        bypassVoting: manual,
      });

      if (!result.accepted) {
        if (result.reason === 'confirming') {
          const candDate = result.candidate?.expiryDate || result.candidate?.mfdDate || '';
          const label = candDate ? formatFriendlyDate(candDate) : 'date';
          setBanner(`Confirming ${label} (${result.votes}/${result.required}) — hold steady…`);
          setBannerTone('idle');
        } else if (result.reason === 'needs_mfd') {
          setBanner('Found duration only — point at MFD date');
          setBannerTone('warn');
          if (manual) {
            openReviewWithDraft({
              name: guessNameFromText(ocrText) || '',
              price: extractPriceFromOCR(ocrText),
              rawText: ocrText,
              dateType: 'unknown',
              engine,
              note: 'Found shelf-life wording only. Enter the MFD or expiry date below.',
            });
          }
        } else if (manual) {
          openReviewWithDraft({
            name: guessNameFromText(ocrText) || '',
            price: extractPriceFromOCR(ocrText),
            rawText: ocrText,
            dateType: 'unknown',
            engine,
            note: 'We could not find a date — kept captured text so you can complete it.',
          });
        }
        return;
      }

      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
      const inferredType = /\buse\s*by\b/i.test(ocrText)
        ? 'use_by'
        : result.item.expiryDate
          ? 'best_before'
          : result.item.mfdDate
            ? 'mfd_only'
            : 'unknown';

      openReviewWithDraft({
        name: result.item.name === 'Scanned Product' ? '' : result.item.name,
        zone: result.item.zone,
        expiryDate: result.item.expiryDate,
        mfdDate: result.item.mfdDate,
        dateType: inferredType,
        price: result.item.price,
        rawText: result.item.rawText,
        engine,
        note: result.item.source || 'Please confirm details before saving.',
      });
    } catch (err) {
      setBanner(`Scan error: ${err?.message || 'OCR failed'}`);
      setBannerTone('warn');
    } finally {
      busyRef.current = false;
      setIsReading(false);
    }
  }

  useEffect(() => {
    if (!visible || step !== 'scan' || !autoScan || !permission?.granted) return undefined;
    const useFastOfflineLoop = hasNativeMlKit && !String(settings?.customEndpoint || '').trim();
    const timer = setInterval(() => {
      if (!busyRef.current) scanCurrentFrame(false);
    }, useFastOfflineLoop ? 750 : 3500);
    return () => clearInterval(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [visible, step, autoScan, permission?.granted, settings, hasNativeMlKit]);

  function handleSave() {
    const cleanName = productName.trim() || 'Grocery item';
    const qtyNum = Math.max(0.1, Number(quantity) || 1);
    const parsedPrice = Number(price);
    const finalDateType = expiryDate ? dateType : mfdDate ? 'mfd_only' : 'unknown';

    onSaveItem({
      name: cleanName,
      qty: qtyNum,
      unit: unitLabel.trim() || 'pack',
      zone,
      expiryDate: finalDateType === 'unknown' || finalDateType === 'mfd_only' ? '' : expiryDate,
      mfdDate,
      dateType: finalDateType,
      price: Number.isFinite(parsedPrice) && parsedPrice > 0 ? parsedPrice : null,
      barcode: barcode.trim(),
      engine: engineUsed,
      rawText,
    });
    onClose();
  }

  return (
    <Modal visible={visible} animationType="slide" transparent onRequestClose={onClose}>
      <View style={styles.backdrop}>
        <View style={styles.sheet}>
          <View style={styles.header}>
            <View>
              <Text style={styles.title}>
                {step === 'choose'
                  ? 'Add groceries'
                  : step === 'scan'
                    ? 'Scan pack date'
                    : step === 'code'
                      ? 'Product code'
                      : 'Review item'}
              </Text>
              <Text style={styles.subtitle}>
                {step === 'choose'
                  ? 'Select a capture method'
                  : step === 'scan'
                    ? hasNativeMlKit
                      ? 'Offline Google ML Kit • No internet needed'
                      : 'Cloud OCR fallback'
                    : step === 'code'
                      ? 'Barcode or compatible 2D code'
                      : 'Check details before saving'}
              </Text>
            </View>
            <Pressable
              onPress={step === 'choose' ? onClose : () => setStep('choose')}
              hitSlop={10}
            >
              <Text style={styles.closeLink}>{step === 'choose' ? 'Close' : 'Back'}</Text>
            </Pressable>
          </View>

          {step === 'choose' && (
            <View style={{ gap: 12 }}>
              <Pressable
                style={styles.methodCardPrimary}
                onPress={() => {
                  controllerRef.current.reset();
                  lastDigestRef.current = '';
                  setBanner('Align date inside box — holds 2 matching reads');
                  setBannerTone('idle');
                  setStep('scan');
                }}
              >
                <Text style={styles.methodTitle}>Scan pack date / receipt</Text>
                <Text style={styles.methodSub}>
                  {hasNativeMlKit
                    ? 'Offline camera OCR reads MFD, Use by, and Best before dates'
                    : 'Reads printed MFD, Use by, and Best before dates'}
                </Text>
              </Pressable>

              <Pressable style={styles.methodCard} onPress={() => setStep('code')}>
                <Text style={styles.methodTitle}>Scan product code</Text>
                <Text style={styles.methodSub}>
                  Barcode or compatible 2D code (never assumes a standard barcode has expiry)
                </Text>
              </Pressable>

              <Pressable
                style={styles.methodCard}
                onPress={() =>
                  openReviewWithDraft({
                    dateType: 'best_before',
                    engine: 'Manual entry',
                    note: '',
                  })
                }
              >
                <Text style={styles.methodTitle}>Enter manually</Text>
                <Text style={styles.methodSub}>Works without a scan or camera permission</Text>
              </Pressable>

              <Text style={styles.footerHint}>Camera permission is requested only when needed.</Text>
            </View>
          )}

          {step === 'scan' && (
            <View style={{ gap: 10 }}>
              {!permission?.granted ? (
                <View style={styles.permBox}>
                  <Text style={styles.permTitle}>Camera access needed</Text>
                  <Text style={styles.permBody}>
                    Allow camera access to scan printed dates on packaging directly on your phone.
                  </Text>
                  <Pressable style={styles.primaryBtn} onPress={requestPermission}>
                    <Text style={styles.primaryBtnText}>Allow camera</Text>
                  </Pressable>
                </View>
              ) : (
                <View style={styles.cameraWrap}>
                  <CameraView
                    ref={cameraRef}
                    style={StyleSheet.absoluteFill}
                    facing={facing}
                    enableTorch={torch}
                    autofocus="on"
                  />
                  <View
                    style={[
                      styles.banner,
                      bannerTone === 'warn' && { backgroundColor: 'rgba(138, 90, 0, 0.94)' },
                    ]}
                  >
                    <Text style={styles.bannerText}>{banner}</Text>
                  </View>

                  <View style={styles.guideBox}>
                    {isReading && <ActivityIndicator size="small" color="#4ade80" />}
                    <Text style={styles.guideHint}>Align MFD / Use by / Best before</Text>
                  </View>

                  <View style={styles.controlsRow}>
                    <Pressable
                      style={[styles.ctrlBtn, autoScan && { backgroundColor: COLORS.green }]}
                      onPress={() => setAutoScan((v) => !v)}
                    >
                      <Text style={styles.ctrlText}>{autoScan ? 'Auto: ON' : 'Auto: OFF'}</Text>
                    </Pressable>
                    <Pressable
                      style={[styles.ctrlBtn, { backgroundColor: COLORS.greenDark }]}
                      onPress={() => scanCurrentFrame(true)}
                      disabled={isReading}
                    >
                      <Text style={styles.ctrlText}>{isReading ? 'Reading…' : 'Capture'}</Text>
                    </Pressable>
                    <Pressable
                      style={[styles.ctrlBtn, torch && { backgroundColor: COLORS.amberText }]}
                      onPress={() => setTorch((t) => !t)}
                    >
                      <Text style={styles.ctrlText}>{torch ? 'Light ON' : 'Light'}</Text>
                    </Pressable>
                    <Pressable
                      style={styles.ctrlBtn}
                      onPress={() => setFacing((f) => (f === 'back' ? 'front' : 'back'))}
                    >
                      <Text style={styles.ctrlText}>{facing === 'back' ? 'Front' : 'Back'}</Text>
                    </Pressable>
                  </View>
                </View>
              )}

              {lastRawText ? (
                <View style={styles.rawBox}>
                  <Text style={styles.rawLabel}>LAST READ</Text>
                  <Text style={styles.rawText} numberOfLines={2}>
                    {lastRawText.replace(/\s+/g, ' ')}
                  </Text>
                </View>
              ) : null}

              <Pressable
                style={styles.secondaryBtn}
                onPress={() =>
                  openReviewWithDraft({
                    name: guessNameFromText(lastRawText) || '',
                    price: extractPriceFromOCR(lastRawText),
                    rawText: lastRawText,
                    dateType: 'unknown',
                    note: 'Enter date manually or mark as unknown.',
                  })
                }
              >
                <Text style={styles.secondaryBtnText}>Can&apos;t read clearly? Enter manually</Text>
              </Pressable>
            </View>
          )}

          {step === 'code' && (
            <View style={{ gap: 10 }}>
              <View style={styles.infoAmber}>
                <Text style={styles.infoAmberText}>
                  Standard EAN/UPC barcodes do not contain expiry dates. Confirm the printed pack date on the next screen.
                </Text>
              </View>
              <Text style={styles.fieldLabel}>BARCODE / 2D CODE NUMBER</Text>
              <TextInput
                style={styles.input}
                placeholder="e.g. 8901262010016"
                value={barcode}
                onChangeText={setBarcode}
                keyboardType="numeric"
              />
              <Pressable
                style={styles.primaryBtn}
                onPress={() =>
                  openReviewWithDraft({
                    barcode,
                    dateType: 'unknown',
                    engine: 'Product code entry',
                    note: 'Please confirm the product name and printed date on pack.',
                  })
                }
              >
                <Text style={styles.primaryBtnText}>Continue to review</Text>
              </Pressable>
            </View>
          )}

          {step === 'review' && (
            <ScrollView showsVerticalScrollIndicator={false} contentContainerStyle={{ paddingBottom: 16 }}>
              {scanNote ? (
                <View style={styles.infoAmber}>
                  <Text style={styles.infoAmberText}>{scanNote}</Text>
                </View>
              ) : null}

              <Text style={styles.fieldLabel}>PRODUCT</Text>
              <TextInput
                style={styles.input}
                placeholder="e.g. Amul Taaza Milk"
                value={productName}
                onChangeText={setProductName}
              />

              <View style={styles.twoCol}>
                <View style={{ flex: 1 }}>
                  <Text style={styles.fieldLabel}>QUANTITY</Text>
                  <TextInput
                    style={styles.input}
                    placeholder="1"
                    keyboardType="decimal-pad"
                    value={quantity}
                    onChangeText={setQuantity}
                  />
                </View>
                <View style={{ flex: 1 }}>
                  <Text style={styles.fieldLabel}>UNIT</Text>
                  <TextInput
                    style={styles.input}
                    placeholder="litre, pcs, pack"
                    value={unitLabel}
                    onChangeText={setUnitLabel}
                  />
                </View>
              </View>

              <Text style={styles.fieldLabel}>DATE TYPE</Text>
              <View style={styles.chipWrap}>
                {DATE_TYPES.map((dt) => (
                  <Pressable
                    key={dt.key}
                    style={[styles.chip, dateType === dt.key && styles.chipActive]}
                    onPress={() => {
                      setDateType(dt.key);
                      if (dt.key === 'unknown') setExpiryDate('');
                    }}
                  >
                    <Text style={[styles.chipText, dateType === dt.key && styles.chipTextActive]}>
                      {dt.label}
                    </Text>
                  </Pressable>
                ))}
              </View>

              {dateType !== 'unknown' && dateType !== 'mfd_only' && (
                <>
                  <Text style={styles.fieldLabel}>DATE ON PACK (YYYY-MM-DD)</Text>
                  <TextInput
                    style={styles.input}
                    placeholder="e.g. 2027-01-05"
                    value={expiryDate}
                    onChangeText={setExpiryDate}
                  />
                  <View style={styles.chipWrap}>
                    {[
                      { label: '+2d', fn: () => isoPlusDays(2) },
                      { label: '+7d', fn: () => isoPlusDays(7) },
                      { label: '+1m', fn: () => addMonthsToISO(isoPlusDays(0), 1) },
                      { label: '+6m', fn: () => addMonthsToISO(mfdDate || isoPlusDays(0), 6) },
                      { label: '+1y', fn: () => addMonthsToISO(mfdDate || isoPlusDays(0), 12) },
                      { label: '+3y', fn: () => addMonthsToISO(mfdDate || isoPlusDays(0), 36) },
                    ].map((b) => (
                      <Pressable
                        key={b.label}
                        style={styles.quickBtn}
                        onPress={() => setExpiryDate(b.fn())}
                      >
                        <Text style={styles.quickBtnText}>{b.label}</Text>
                      </Pressable>
                    ))}
                  </View>
                </>
              )}

              <Text style={styles.fieldLabel}>MFD DATE (OPTIONAL, YYYY-MM-DD)</Text>
              <TextInput
                style={styles.input}
                placeholder="e.g. 2026-07-31"
                value={mfdDate}
                onChangeText={setMfdDate}
              />

              <Text style={styles.fieldLabel}>STORAGE LOCATION</Text>
              <View style={styles.chipWrap}>
                {ZONES.map((z) => (
                  <Pressable
                    key={z}
                    style={[styles.chip, zone === z && styles.chipActive]}
                    onPress={() => setZone(z)}
                  >
                    <Text style={[styles.chipText, zone === z && styles.chipTextActive]}>{z}</Text>
                  </Pressable>
                ))}
              </View>

              <Text style={styles.fieldLabel}>PRICE (OPTIONAL, {currencyCfg.code})</Text>
              <TextInput
                style={styles.input}
                placeholder={`e.g. ${currencyCfg.symbol}60`}
                keyboardType="decimal-pad"
                value={price}
                onChangeText={setPrice}
              />

              <Pressable style={[styles.primaryBtn, { marginTop: 18 }]} onPress={handleSave}>
                <Text style={styles.primaryBtnText}>Save to kitchen</Text>
              </Pressable>
            </ScrollView>
          )}
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: { flex: 1, backgroundColor: 'rgba(32, 44, 40, 0.55)', justifyContent: 'flex-end' },
  sheet: {
    backgroundColor: COLORS.cream,
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    padding: 18,
    maxHeight: '92%',
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 14,
  },
  title: { fontSize: 20, fontWeight: '800', color: COLORS.charcoal },
  subtitle: { fontSize: 12, color: COLORS.muted, marginTop: 2 },
  closeLink: { fontSize: 14, fontWeight: '700', color: COLORS.green },
  methodCardPrimary: {
    backgroundColor: COLORS.greenSoft,
    borderRadius: RADII.md,
    padding: 16,
    borderWidth: 1,
    borderColor: '#C4DFD2',
  },
  methodCard: {
    backgroundColor: COLORS.surface,
    borderRadius: RADII.md,
    padding: 16,
    borderWidth: 1,
    borderColor: COLORS.border,
  },
  methodTitle: { fontSize: 16, fontWeight: '800', color: COLORS.charcoal },
  methodSub: { fontSize: 13, color: COLORS.muted, marginTop: 4, lineHeight: 18 },
  footerHint: { fontSize: 12, color: COLORS.muted, textAlign: 'center', marginTop: 4 },
  permBox: {
    padding: 20,
    borderRadius: RADII.md,
    backgroundColor: COLORS.charcoal,
    alignItems: 'center',
    gap: 10,
  },
  permTitle: { fontSize: 17, fontWeight: '700', color: COLORS.white },
  permBody: { fontSize: 13, color: '#D3DBD7', textAlign: 'center', lineHeight: 19 },
  cameraWrap: {
    height: 310,
    borderRadius: RADII.lg,
    overflow: 'hidden',
    backgroundColor: '#000',
    justifyContent: 'space-between',
    padding: 12,
  },
  banner: {
    backgroundColor: 'rgba(32, 44, 40, 0.85)',
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: RADII.sm,
  },
  bannerText: { color: COLORS.white, fontSize: 12, fontWeight: '700', textAlign: 'center' },
  guideBox: {
    alignSelf: 'center',
    width: '88%',
    height: 118,
    borderRadius: RADII.md,
    borderWidth: 2,
    borderColor: '#4ade80',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
  },
  guideHint: {
    color: '#dcfce7',
    fontSize: 11,
    fontWeight: '700',
    backgroundColor: 'rgba(0,0,0,0.52)',
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: RADII.pill,
  },
  controlsRow: { flexDirection: 'row', gap: 6 },
  ctrlBtn: {
    flex: 1,
    backgroundColor: 'rgba(32, 44, 40, 0.85)',
    paddingVertical: 9,
    borderRadius: RADII.pill,
    alignItems: 'center',
  },
  ctrlText: { color: COLORS.white, fontSize: 11, fontWeight: '700' },
  rawBox: { backgroundColor: COLORS.surfaceMuted, borderRadius: RADII.sm, padding: 10 },
  rawLabel: { fontSize: 10, fontWeight: '800', color: COLORS.muted, letterSpacing: 0.5 },
  rawText: { fontSize: 12, color: COLORS.charcoal, marginTop: 2 },
  infoAmber: {
    backgroundColor: COLORS.amberSoft,
    borderRadius: RADII.sm,
    padding: 10,
    marginBottom: 6,
  },
  infoAmberText: { fontSize: 12, color: COLORS.amberText, fontWeight: '600', lineHeight: 17 },
  fieldLabel: { fontSize: 11, fontWeight: '800', color: COLORS.muted, marginTop: 12, letterSpacing: 0.4 },
  input: {
    marginTop: 6,
    backgroundColor: COLORS.surface,
    borderWidth: 1,
    borderColor: COLORS.border,
    borderRadius: RADII.sm,
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontSize: 14,
    color: COLORS.charcoal,
  },
  twoCol: { flexDirection: 'row', gap: 10 },
  chipWrap: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 8 },
  chip: {
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: RADII.pill,
    backgroundColor: COLORS.surface,
    borderWidth: 1,
    borderColor: COLORS.border,
  },
  chipActive: { backgroundColor: COLORS.green, borderColor: COLORS.green },
  chipText: { fontSize: 12, fontWeight: '700', color: COLORS.charcoal },
  chipTextActive: { color: COLORS.white },
  quickBtn: {
    backgroundColor: COLORS.greenSoft,
    paddingHorizontal: 11,
    paddingVertical: 7,
    borderRadius: RADII.sm,
  },
  quickBtnText: { fontSize: 12, fontWeight: '700', color: COLORS.greenDark },
  primaryBtn: {
    backgroundColor: COLORS.green,
    paddingVertical: 13,
    paddingHorizontal: 18,
    borderRadius: RADII.sm,
    alignItems: 'center',
  },
  primaryBtnText: { color: COLORS.white, fontSize: 15, fontWeight: '700' },
  secondaryBtn: {
    backgroundColor: COLORS.surface,
    borderWidth: 1,
    borderColor: COLORS.border,
    paddingVertical: 11,
    borderRadius: RADII.sm,
    alignItems: 'center',
  },
  secondaryBtnText: { color: COLORS.charcoal, fontSize: 13, fontWeight: '700' },
});
