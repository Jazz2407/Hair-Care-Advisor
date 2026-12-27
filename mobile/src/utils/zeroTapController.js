import {
  formatShortDate,
  parseExpiryFromOCR,
} from '../../../src/utils/dateParser.js';
import {
  extractPriceFromOCR,
  guessNameFromText,
} from '../../../src/utils/scannerHelpers.js';

/**
 * Pure Zero-Tap Live Checkout Controller for continuous camera scanning.
 * Handles cooldown/deduplication so holding the same product (e.g. Paneer)
 * never double-adds, fuses barcode/QR metadata with live ML Kit OCR text,
 * builds spoken audio cues, and calculates 2-day expiry reminder schedules.
 */
export function createZeroTapController({
  cooldownMs = 4000,
  nowFn = () => Date.now(),
} = {}) {
  const recentKeys = new Map(); // fingerprint -> lastCapturedMs

  function pruneExpired(now) {
    for (const [k, ts] of recentKeys.entries()) {
      if (now - ts >= cooldownMs) {
        recentKeys.delete(k);
      }
    }
  }

  function buildFingerprint({ barcode = '', name = '', mfdDate = '', expiryDate = '' }) {
    const cleanCode = String(barcode || '').trim();
    if (cleanCode) return `code:${cleanCode}`;
    const cleanName = String(name || '').trim().toLowerCase().replace(/\s+/g, ' ');
    return `item:${cleanName}|${mfdDate || ''}|${expiryDate || ''}`;
  }

  /**
   * Process a live camera detection event (barcode/QR and/or OCR text from Google ML Kit / Apple Vision).
   * Returns { accepted: false, reason } if skipped (duplicate / insufficient data),
   * or { accepted: true, item, speechCue, reminderAt, banner } if captured.
   */
  function processFrame({
    barcode = '',
    productMeta = null,
    ocrText = '',
  } = {}) {
    const now = nowFn();
    pruneExpired(now);

    const cleanCode = String(barcode || '').trim();
    const parsed = parseExpiryFromOCR(ocrText || '');
    const guessedName = productMeta?.name || guessNameFromText(ocrText || '') || '';
    const price = productMeta?.price ?? extractPriceFromOCR(ocrText || '');

    // Must have at least a barcode/QR, a high/medium expiry date, or a detected MFD date
    if (!cleanCode && !parsed.isoDate && !parsed.mfdDate) {
      return { accepted: false, reason: 'no_signal' };
    }

    const displayName = guessedName || (cleanCode ? `Item #${cleanCode.slice(-6)}` : 'Scanned Product');
    const fp = buildFingerprint({
      barcode: cleanCode,
      name: displayName,
      mfdDate: parsed.mfdDate,
      expiryDate: parsed.isoDate,
    });

    if (recentKeys.has(fp)) {
      return { accepted: false, reason: 'cooldown', fingerprint: fp };
    }

    recentKeys.set(fp, now);

    const item = {
      id: `mob-${now}-${Math.random().toString(36).slice(2, 6)}`,
      name: displayName,
      barcode: cleanCode,
      mfdDate: parsed.mfdDate || '',
      expiryDate: parsed.isoDate || '',
      confidence: parsed.confidence,
      rule: parsed.rule,
      price: price ?? null,
      zone: inferMobileZone(displayName, ocrText),
      capturedAt: new Date(now).toISOString(),
    };

    const speechCue = item.expiryDate
      ? `${item.name} added, expires ${formatShortDate(item.expiryDate)}`
      : item.mfdDate
        ? `${item.name} added. MFD ${formatShortDate(item.mfdDate)} found. Please confirm expiry.`
        : `${item.name} captured.`;

    const banner = item.expiryDate
      ? `Captured ${item.name} • Exp ${formatShortDate(item.expiryDate)} — show next item!`
      : `Captured ${item.name} — verify expiry date`;

    return {
      accepted: true,
      item,
      speechCue,
      banner,
      reminderAt: computeReminderTimestamp(item.expiryDate),
    };
  }

  function reset() {
    recentKeys.clear();
  }

  return { processFrame, reset, activeCooldownCount: () => recentKeys.size };
}

export function inferMobileZone(name = '', ocrText = '') {
  const t = `${name} ${ocrText}`.toLowerCase();
  if (/(milk|paneer|curd|dahi|yogurt|yoghurt|butter|cheese|cream|chicken|fish|egg|mushroom|tofu|batter)/.test(t)) {
    return 'Fridge';
  }
  if (/(frozen|ice cream|peas|nugget)/.test(t)) return 'Freezer';
  if (/(masala|spice|turmeric|chilli|cumin|eastern|everest|mdh|mtr)/.test(t)) return 'Spice Rack';
  return 'Pantry';
}

/**
 * Schedule a bundled morning reminder 2 days before expiry at 09:00 local time.
 * Returns null if no expiry date is set or the reminder is already in the past.
 */
export function computeReminderTimestamp(expiryIso, nowMs = Date.now()) {
  if (!expiryIso || !/^\d{4}-\d{2}-\d{2}$/.test(expiryIso)) return null;
  const dt = new Date(`${expiryIso}T09:00:00`);
  if (Number.isNaN(dt.getTime())) return null;
  dt.setDate(dt.getDate() - 2);
  return dt.getTime() > nowMs ? dt.toISOString() : null;
}
