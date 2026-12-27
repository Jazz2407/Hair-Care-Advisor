import {
  formatFriendlyDate,
  parseExpiryFromOCR,
} from './dateParser.js';
import {
  extractPriceFromOCR,
  guessNameFromText,
} from './scannerHelpers.js';

/**
 * Pure Zero-Tap Live Checkout Controller for continuous camera scanning.
 * Handles cooldown/deduplication so holding the same product (even if the OCR
 * reads a slightly different line of the label) never double-saves, fuses
 * metadata with live OCR text, builds spoken audio cues with FULL year,
 * and calculates 2-day expiry reminder schedules.
 */
export function createZeroTapController({
  cooldownMs = 12000,
  requiredVotes = 1,
  voteWindowMs = 6000,
  allowRelativeFromToday = true,
  nowFn = () => Date.now(),
} = {}) {
  const recentKeys = new Map(); // fingerprint -> lastCapturedMs
  const pendingVotes = new Map(); // voteKey -> { count, lastSeenMs }

  function pruneExpired(now) {
    for (const [k, ts] of recentKeys.entries()) {
      if (now - ts >= cooldownMs) {
        recentKeys.delete(k);
      }
    }
    for (const [k, entry] of pendingVotes.entries()) {
      if (now - entry.lastSeenMs >= voteWindowMs) {
        pendingVotes.delete(k);
      }
    }
  }

  function buildFingerprints({ barcode = '', name = '', mfdDate = '', expiryDate = '' }) {
    const keys = [];
    const cleanCode = String(barcode || '').trim();
    if (cleanCode) keys.push(`code:${cleanCode}`);
    // Strong date-pair dedupe: catches "Hair Serum" and "Wice Gloss Hair Serum" with the same MFD+EXP
    if (mfdDate && expiryDate) {
      keys.push(`pair:${mfdDate}|${expiryDate}`);
    } else if (mfdDate) {
      const cleanName = String(name || '').trim().toLowerCase().replace(/\s+/g, ' ');
      keys.push(`mfd:${cleanName}|${mfdDate}`);
    } else if (expiryDate) {
      const cleanName = String(name || '').trim().toLowerCase().replace(/\s+/g, ' ');
      keys.push(`exp:${cleanName}|${expiryDate}`);
    }
    return keys;
  }

  function buildVoteKey({ barcode = '', mfdDate = '', expiryDate = '' }) {
    if (mfdDate && expiryDate) return `v:${mfdDate}|${expiryDate}`;
    if (expiryDate) return `v:exp:${expiryDate}`;
    if (mfdDate) return `v:mfd:${mfdDate}`;
    if (barcode) return `v:code:${barcode}`;
    return '';
  }

  /**
   * Process a live camera detection event (OCR text and optional barcode/product metadata).
   * Returns { accepted: false, reason } if skipped (duplicate / insufficient data / confirming / needs_mfd),
   * or { accepted: true, item, speechCue, reminderAt, banner } if captured.
   */
  function processFrame({
    barcode = '',
    productMeta = null,
    ocrText = '',
    bypassVoting = false,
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

    // Block inventing a fake expiry date from today when MFD wasn't actually read
    if (!allowRelativeFromToday && !cleanCode && parsed.rule === 'relative-from-today') {
      return {
        accepted: false,
        reason: 'needs_mfd',
        rule: parsed.rule,
        matchedSnippet: parsed.matchedSnippet || '',
      };
    }

    const displayName = guessedName || (cleanCode ? `Item #${cleanCode.slice(-6)}` : 'Scanned Product');
    const fps = buildFingerprints({
      barcode: cleanCode,
      name: displayName,
      mfdDate: parsed.mfdDate,
      expiryDate: parsed.isoDate,
    });

    const hit = fps.find((k) => recentKeys.has(k));
    if (hit) {
      return { accepted: false, reason: 'cooldown', fingerprint: hit };
    }

    // Multi-frame voting: require consecutive matching date reads before auto-saving
    if (requiredVotes > 1 && !bypassVoting) {
      const voteKey = buildVoteKey({
        barcode: cleanCode,
        mfdDate: parsed.mfdDate,
        expiryDate: parsed.isoDate,
      });
      if (voteKey) {
        const prev = pendingVotes.get(voteKey);
        const count = prev ? prev.count + 1 : 1;
        pendingVotes.set(voteKey, { count, lastSeenMs: now });
        if (count < requiredVotes) {
          return {
            accepted: false,
            reason: 'confirming',
            votes: count,
            required: requiredVotes,
            candidate: {
              name: displayName,
              mfdDate: parsed.mfdDate || '',
              expiryDate: parsed.isoDate || '',
            },
          };
        }
        pendingVotes.clear();
      }
    }

    for (const k of fps) {
      recentKeys.set(k, now);
    }

    const item = {
      id: `mob-${now}-${Math.random().toString(36).slice(2, 6)}`,
      name: displayName,
      barcode: cleanCode,
      mfdDate: parsed.mfdDate || '',
      expiryDate: parsed.isoDate || '',
      confidence: parsed.confidence,
      rule: parsed.rule,
      source: parsed.source || '',
      price: price ?? null,
      zone: inferMobileZone(displayName, ocrText),
      rawText: String(ocrText || '').trim().slice(0, 600),
      capturedAt: new Date(now).toISOString(),
    };

    const speechCue =
      item.mfdDate && item.expiryDate
        ? `${item.name} saved. Manufactured ${formatFriendlyDate(item.mfdDate)}. Expires ${formatFriendlyDate(item.expiryDate)}.`
        : item.expiryDate
          ? `${item.name} saved. Expires ${formatFriendlyDate(item.expiryDate)}.`
          : item.mfdDate
            ? `${item.name} saved. MFD ${formatFriendlyDate(item.mfdDate)}. Please confirm expiry.`
            : `${item.name} captured.`;

    const banner =
      item.mfdDate && item.expiryDate
        ? `Saved ${item.name} • MFD ${formatFriendlyDate(item.mfdDate)} • Exp ${formatFriendlyDate(item.expiryDate)}`
        : item.expiryDate
          ? `Saved ${item.name} • Exp ${formatFriendlyDate(item.expiryDate)}`
          : `Saved ${item.name} • Tap to confirm expiry`;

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
    pendingVotes.clear();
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

/**
 * Lightweight frame digest from a base64 JPEG string so the mobile scanner
 * skips calling OCR when the exact same static frame hasn't changed.
 */
export function computeBase64Digest(b64 = '') {
  if (!b64 || b64.length < 200) return '';
  const len = b64.length;
  // Sample 12 evenly spaced slices across the middle of the JPEG payload
  let out = `${Math.round(len / 512)}:`;
  const start = Math.floor(len * 0.2);
  const end = Math.floor(len * 0.85);
  const step = Math.max(1, Math.floor((end - start) / 12));
  for (let pos = start; pos < end; pos += step) {
    out += b64.slice(pos, pos + 4);
  }
  return out;
}
