const MONTH_MAP = {
  jan: 0, january: 0,
  feb: 1, february: 1,
  mar: 2, march: 2,
  apr: 3, april: 3,
  may: 4,
  jun: 5, june: 5,
  jul: 6, july: 6,
  aug: 7, august: 7,
  sep: 8, sept: 8, september: 8,
  oct: 9, october: 9,
  nov: 10, november: 10,
  dec: 11, december: 11,
};

const WORD_NUM = {
  one: 1, two: 2, three: 3, four: 4, five: 5, six: 6,
  seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12,
  fifteen: 15, eighteen: 18, twenty: 20, twentyfour: 24,
  'twenty four': 24, 'twenty-four': 24, thirty: 30,
  thirtysix: 36, 'thirty six': 36, 'thirty-six': 36,
};

function normalizeYear(y) {
  const num = parseInt(y, 10);
  if (Number.isNaN(num)) return null;
  if (num < 100) return num >= 20 && num <= 40 ? 2000 + num : null;
  if (num >= 2020 && num <= 2040) return num;
  return null;
}

function makeSafeDate(year, monthIdx, day) {
  if (year === null || monthIdx < 0 || monthIdx > 11) return null;
  const maxDay = new Date(year, monthIdx + 1, 0).getDate();
  const safeDay = Math.min(Math.max(1, day), maxDay);
  const d = new Date(year, monthIdx, safeDay);
  return Number.isNaN(d.getTime()) ? null : d;
}

function addMonthsClamped(origDate, months) {
  const targetYear = origDate.getFullYear() + Math.floor((origDate.getMonth() + months) / 12);
  const targetMonth = (origDate.getMonth() + months) % 12;
  const maxDay = new Date(targetYear, targetMonth + 1, 0).getDate();
  return new Date(targetYear, targetMonth, Math.min(origDate.getDate(), maxDay));
}

export function formatISODate(date) {
  if (!date) return '';
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function addDaysToISO(iso, days) {
  const base = iso ? new Date(`${iso}T00:00:00`) : new Date();
  base.setDate(base.getDate() + days);
  return formatISODate(base);
}

export function addMonthsToISO(iso, months) {
  const base = iso ? new Date(`${iso}T00:00:00`) : new Date();
  return formatISODate(addMonthsClamped(base, months));
}

export function getDaysRemaining(isoDate) {
  if (!isoDate) return 999;
  const now = new Date();
  now.setHours(0, 0, 0, 0);
  const target = new Date(`${isoDate}T00:00:00`);
  target.setHours(0, 0, 0, 0);
  return Math.round((target.getTime() - now.getTime()) / (1000 * 60 * 60 * 24));
}

export function formatFriendlyDate(isoDate) {
  if (!isoDate) return 'No date';
  const d = new Date(`${isoDate}T00:00:00`);
  if (Number.isNaN(d.getTime())) return isoDate;
  return d.toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' });
}

export function formatShortDate(isoDate) {
  if (!isoDate) return 'No date';
  const d = new Date(`${isoDate}T00:00:00`);
  if (Number.isNaN(d.getTime())) return isoDate;
  return d.toLocaleDateString('en-IN', { day: 'numeric', month: 'short' });
}

export function getFreshnessTier(isoDate) {
  const days = getDaysRemaining(isoDate);
  if (days <= 1) return { key: 'urgent', label: days < 0 ? 'Expired' : days === 0 ? 'Today' : '1 day left', days };
  if (days <= 4) return { key: 'soon', label: `${days} days left`, days };
  return { key: 'fresh', label: `${days} days left`, days };
}

/**
 * Fix common dot-matrix/inkjet OCR glitches inside digit-heavy substrings
 * without mangling English words like "BEST" or "SECONDS".
 */
function cleanDateDigits(str) {
  return str
    .replace(/([0-9./-])O/gi, '$10')
    .replace(/O([0-9./-])/gi, '0$1')
    .replace(/([0-9./-])I(?=[0-9./-]|$)/gi, '$11')
    .replace(/([0-9./-])l(?=[0-9./-]|$)/g, '$11')
    .replace(/([0-9./-])S(?=[0-9./-]|$)/g, '$15')
    .replace(/(^|\s)S([0-9][/.])/g, '$15$2')
    .replace(/([0-9./-])B(?=[0-9./-]|$)/g, '$18')
    .replace(/(^|\s)B([0-9][/.])/g, '$18$2');
}

function preprocessIndianOCR(rawText) {
  let text = rawText
    .replace(/[|¦]/g, '1')
    .replace(/\bexp[il1]r[yv]?\b/gi, 'EXPIRY')
    .replace(/\bus\s*by\b/gi, 'USE BY')
    .replace(/\buse\s*8y\b/gi, 'USE BY')
    .replace(/\b8bd\b/gi, 'BBD')
    .replace(/\bpk[o0]\b/gi, 'PKD')
    .replace(/\bmf[o0]\b/gi, 'MFD')
    .replace(/\bbec\b/gi, 'DEC')
    .replace(/\b0ct\b/gi, 'OCT')
    .replace(/\bn0v\b/gi, 'NOV')
    .replace(/\b5ep\b/gi, 'SEP')
    .replace(/\bju[1i]\b/gi, 'JUL')
    .replace(/\bj0n\b/gi, 'JUN')
    .replace(/\b(\d)o(?=\s*(?:day|week|month|year|mo|yr|wk))/gi, '$10')
    .replace(/\s+/g, ' ')
    .trim();

  // Separate fused FSSAI / Tetra Pak prefixes from adjacent dates: e.g. EXP281226, UB25DEC26, MFD08/26, E05/27, P16/10/26
  text = text.replace(
    /\b(EXPIRY|EXP|EXD|ED|BBD|BB|UB|MFD|MFG|PKD|PKG|PK|MF|EX|E|P|F)(?=\d{2}[./\-\s]?\d{2}|\d{2}[A-Za-z]{3})/gi,
    '$1 '
  );

  // Clean digit glitches iteratively for tokens like 2O26, O5/12/26, 28/12/2B
  text = cleanDateDigits(cleanDateDigits(text));

  // Ignore HH:MM(:SS) pack timestamps on dairy pouches (e.g. "04:30", "14:25:09")
  text = text.replace(/\b\d{1,2}:\d{2}(?::\d{2})?\b/g, ' ');

  // Ignore MRP / ₹ / RS / INR price tokens so they never masquerade as dates
  text = text.replace(/\b(?:MRP|RS\.?|INR|USP)\s*[:.]?\s*₹?\s*\d+(?:[.,]\d{1,2})?(?:\s*\/\s*[a-z]+)?/gi, ' ');
  text = text.replace(/₹\s*\d+(?:[.,]\d{1,2})?(?:\s*\/\s*[a-z]+)?/g, ' ');

  // Ignore Batch / Lot tokens (e.g. "B.NO. 0826", "B#4092", "LOT 19B", "No.KAW6FDM")
  // Stop cleanly before date keywords if placed right after.
  text = text.replace(
    /\b(?:B\.?\s*NO\.?|NO\.|BATCH(?:\s*NO\.?)?|B#|LOT(?:\s*NO\.?)?)\s*[:.#-]?\s*(?!(?:EXP|EXPIRY|EXD|ED|USE\s*BY|USE\s*BEFORE|UB|BEST\s*BEFORE|BBD|BB|MFD|MFG|PKD|PKG|PK|MF)\b)[A-Z0-9-]{2,12}/gi,
    ' '
  );

  return text.replace(/\s+/g, ' ').trim();
}

const EXPIRY_KW_RE =
  /(?:^|[\s,:;•-])(exp(?:iry)?\.?\s*(?:dt\.?|date)?|exd\.?|e\.?d\.?|ex\.?|e|use\s*(?:by|before)(?:\s*dt\.?|\s*date)?|u\.?b\.?|best\s*before(?:\s*dt\.?|\s*date)?|b\.?b\.?d\.?|b\.?b\.?(?:\s*dt\.?|\s*date)?|valid\s*up\s*to)\s*[:.#-]?\s*$/i;

const MFD_KW_RE =
  /(?:^|[\s,:;•-])(mfd\.?\s*(?:dt\.?|date)?|mfg\.?\s*(?:dt\.?|date)?|m\.?f\.?|pkd\.?\s*(?:dt\.?|date)?|pkg\.?\s*(?:dt\.?|date)?|p\.?k\.?|prod(?:uction)?\.?(?:\s*dt\.?|\s*date)?|packed(?:\s*on|\s*dt\.?|\s*date)?|date\s*of\s*(?:mfg|manufacture|pkg|packaging)|p|f)\s*[:.#-]?\s*$/i;

function classifyLookback(lower, index) {
  const windowStr = lower.slice(Math.max(0, index - 30), index);
  // Check nearest keyword by comparing ending match positions against the segment after the last punctuation/digit
  const tail = windowStr.replace(/.*\d{2}\b/, '');
  // Check MFD first when an immediate P:/F:/PKD:/MFD: prefix sits right before the date
  // (prevents "Exp.date: P:15/11/2026" from being misclassified as expiry!)
  if (MFD_KW_RE.test(tail)) return { kind: 'mfd', bonus: 25 };
  if (EXPIRY_KW_RE.test(tail)) return { kind: 'expiry', bonus: 65 };
  // Also allow slightly looser scan when a word sits between keyword and date (e.g. "EXP DATE 28/12/26")
  if (/\b(?:exp|expiry|exd|use\s*by|use\s*before|best\s*before|bbd|valid\s*up\s*to)\b/i.test(tail)) {
    return { kind: 'expiry', bonus: 55 };
  }
  if (/\b(?:mfd|mfg|pkd|pkg|packed|manufacture|packaging)\b/i.test(tail)) {
    return { kind: 'mfd', bonus: 20 };
  }
  return { kind: 'unknown', bonus: 0 };
}

/**
 * Extract expiry/best-before and manufacturing dates from noisy OCR text
 * tailored to FSSAI, Legal Metrology, pharma, and cosmetics packaging in India.
 */
export function parseExpiryFromOCR(rawText = '') {
  if (!rawText || !rawText.trim()) {
    return {
      isoDate: '',
      confidence: 'none',
      source: 'No readable text',
      matchedSnippet: '',
      mfdDate: '',
      rule: 'empty',
    };
  }

  const cleaned = preprocessIndianOCR(rawText);
  const lower = cleaned.toLowerCase();

  // Check relative shelf-life wording:
  // e.g. "BEST BEFORE 6 MONTHS FROM PACKAGING", "CAN BE USED 36 MONTHS ON THE DATE OF MANUFACTURING",
  // "USE WITHIN 12 MONTHS FROM MFG", "VALID FOR 24 MONTHS FROM MFD", "36 MONTHS FROM DATE OF MANUFACTURE"
  const numToken =
    '(\\d+|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|fifteen|eighteen|twenty[\\s-]?four|twenty|thirty[\\s-]?six|thirty)';
  const unitToken = '(day\\w*|d|week\\w*|wk\\w*|month\\w*|mo\\w*|year\\w*|yr\\w*)\\b';
  const relMatch =
    lower.match(
      new RegExp(
        `(?:best\\s*(?:[a-z]\\s+)?before|best\\s*used\\s*(?:within|before|up\\s*to|upto)?|can\\s*be\\s*used\\s*(?:within|for|up\\s*to|upto|before)?|to\\s*be\\s*used\\s*(?:within|for|up\\s*to|upto|before)?|consume\\s*(?:within|before)|use\\s*(?:by|within|in|before|for|up\\s*to|upto)|valid(?:ity)?\\s*(?:for|up\\s*to|upto|is)?|good\\s*(?:for|up\\s*to|upto)|expires?\\s*(?:in|within|after)|expiry\\s*:?|shelf\\s*life|bbd|bb)[^0-9a-z]{0,18}${numToken}\\s*${unitToken}`,
        'i'
      )
    ) ||
    lower.match(
      new RegExp(
        `${numToken}\\s*${unitToken}[^0-9a-z]{0,12}(?:from|trom|on|of|after)\\s+(?:the\\s+)?(?:date\\s+of\\s+)?(?:mfd|mfg|manufactur\\w*|pkd|pkg|packag\\w*|prod\\w*)`,
        'i'
      )
    );

  let relativeOffset = null;
  if (relMatch) {
    const rawNum = relMatch[1].toLowerCase().replace(/\s+/g, ' ');
    const qty = /^\d+$/.test(rawNum) ? parseInt(rawNum, 10) : WORD_NUM[rawNum] || WORD_NUM[rawNum.replace(/[\s-]/g, '')];
    const unit = relMatch[2].toLowerCase();
    if (qty && qty <= 1200) {
      if (unit === 'd' || unit.startsWith('day')) relativeOffset = { days: qty, label: `${qty} day${qty > 1 ? 's' : ''}` };
      else if (unit.startsWith('w')) relativeOffset = { days: qty * 7, label: `${qty} week${qty > 1 ? 's' : ''}` };
      else if (unit.startsWith('m')) relativeOffset = { months: qty, label: `${qty} month${qty > 1 ? 's' : ''}` };
      else if (unit.startsWith('y')) relativeOffset = { months: qty * 12, label: `${qty} year${qty > 1 ? 's' : ''}` };
    }
  }

  const candidates = [];
  const seenSpans = [];

  const overlaps = (start, end) => seenSpans.some((s) => start < s.end && end > s.start);

  const pushCandidate = (date, start, end, snippet, formatScore, monthOnly = false) => {
    if (!date || overlaps(start, end)) return;
    seenSpans.push({ start, end });
    const { kind, bonus } = classifyLookback(lower, start);
    candidates.push({
      date,
      iso: formatISODate(date),
      kind,
      priority: formatScore + bonus,
      snippet: snippet.trim(),
      start,
      monthOnly,
    });
  };

  // 1) DD/MM/YYYY, DD-MM-YY, DD.MM.YYYY, mixed dot-matrix separators (e.g. "15-05/2027", "15-11/2026"),
  //    or strict space-separated DD MM YY (prevents "+7 11/2027" from merging).
  //    Also handles fused batch suffix like "16/10/26K" or stray "K" stroke "16-10-261".
  const dmyRe = /\b(\d{1,2})\s?(?:([./-])\s?(\d{1,2})\s?[./-]|(\s)(\d{1,2})\4)\s?(20[2-3]\d|\d{2})(?=$|[\s,.;:)\-A-Za-z]|\d\b)/g;
  for (const m of cleaned.matchAll(dmyRe)) {
    let day = parseInt(m[1], 10);
    let month = parseInt(m[3] || m[5], 10);
    const yearStr = m[6];
    const year = normalizeYear(yearStr);
    if (!year) continue;
    if (month > 12 && day <= 12) {
      const tmp = month;
      month = day;
      day = tmp;
    }
    if (month >= 1 && month <= 12 && day >= 1 && day <= 31) {
      const start = m.index ?? 0;
      pushCandidate(makeSafeDate(year, month - 1, day), start, start + m[0].length, m[0], 40);
    }
  }

  // 1b) Partial-slash DDMM/YYYY or DDMM-YY (e.g. "PKD 1508/2026" when OCR dropped the first slash)
  const ddmmYRe = /\b(\d{2})(\d{2})[./-](20\d{2}|\d{2})\b/g;
  for (const m of cleaned.matchAll(ddmmYRe)) {
    const start = m.index ?? 0;
    if (overlaps(start, start + m[0].length)) continue;
    const day = parseInt(m[1], 10);
    const month = parseInt(m[2], 10);
    const year = normalizeYear(m[3]);
    if (year && month >= 1 && month <= 12 && day >= 1 && day <= 31) {
      pushCandidate(makeSafeDate(year, month - 1, day), start, start + m[0].length, m[0], 38);
    }
  }

  // 2) YYYY-MM-DD or YYYY/MM/DD
  const ymdRe = /\b(20\d{2})([./-])(\d{1,2})\2(\d{1,2})\b/g;
  for (const m of cleaned.matchAll(ymdRe)) {
    const year = parseInt(m[1], 10);
    const month = parseInt(m[3], 10);
    const day = parseInt(m[4], 10);
    if (month >= 1 && month <= 12 && day >= 1 && day <= 31) {
      const start = m.index ?? 0;
      pushCandidate(makeSafeDate(year, month - 1, day), start, start + m[0].length, m[0], 45);
    }
  }

  // 3) DD MMM YYYY, DD-MMM-YY, fused 25DEC26
  // Skip if the leading digits are actually the year of a preceding MMM-YY (e.g. "Sep-25  Aug-28")
  // or if a 2-digit trailing number is a decimal price (e.g. "03 JAN 35.00")
  const dMonYRe = /\b(\d{1,2})([\s\-/.']*)(jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec)[a-z]*[\s\-/.']*(\d{2,4})\b(?!\.\d)/gi;
  for (const m of cleaned.matchAll(dMonYRe)) {
    const start = m.index ?? 0;
    const before = cleaned.slice(Math.max(0, start - 12), start);
    if (/(?:jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec)[a-z]*[\s\-/.']+$/i.test(before)) {
      continue;
    }
    const day = parseInt(m[1], 10);
    const monthIdx = MONTH_MAP[m[3].toLowerCase()];
    const year = normalizeYear(m[4]);
    if (year !== null && monthIdx !== undefined && day >= 1 && day <= 31 && m[4].length !== 3) {
      pushCandidate(makeSafeDate(year, monthIdx, day), start, start + m[0].length, m[0], 48);
    }
  }

  // 4) Fused numeric DDMMYYYY / DDMMYY (only when right after a known keyword)
  const fusedRe = /\b(\d{2})(\d{2})(20\d{2}|\d{2})\b/g;
  for (const m of cleaned.matchAll(fusedRe)) {
    const start = m.index ?? 0;
    const ctx = classifyLookback(lower, start);
    if (ctx.kind === 'unknown') continue;
    const day = parseInt(m[1], 10);
    const month = parseInt(m[2], 10);
    const year = normalizeYear(m[3]);
    if (year && month >= 1 && month <= 12 && day >= 1 && day <= 31) {
      pushCandidate(makeSafeDate(year, month - 1, day), start, start + m[0].length, m[0], 34);
    }
  }

  // 5) DD MMM / fused DDMMM with no year (common on bakery/bread clips: "USE BY 26 DEC", "BB 31DEC")
  // Ignore trailing decimal prices (e.g. "03 JAN 35.00")
  const dMonNoYearRe = /\b(\d{1,2})[\s\-/.]*(jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec)[a-z]*\b(?![\s\-/.']*\d{2,4}(?!\.\d))/gi;
  for (const m of cleaned.matchAll(dMonNoYearRe)) {
    const start = m.index ?? 0;
    if (overlaps(start, start + m[0].length)) continue;
    const day = parseInt(m[1], 10);
    const monthIdx = MONTH_MAP[m[2].toLowerCase()];
    if (monthIdx === undefined || day < 1 || day > 31) continue;
    const now = new Date();
    let candidate = makeSafeDate(now.getFullYear(), monthIdx, day);
    if (candidate) {
      const diffDays = (candidate.getTime() - now.getTime()) / (1000 * 60 * 60 * 24);
      if (diffDays < -60) {
        candidate = makeSafeDate(now.getFullYear() + 1, monthIdx, day);
      }
      pushCandidate(candidate, start, start + m[0].length, m[0], 30);
    }
  }

  // 6) MMM YYYY / MMM-YY / MMM YY (common on Indian spices, oils & pharma: "AUG-25", "DEC 26")
  const monYRe = /(?<![\d/\-.])\b(jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec)[a-z]*[\s\-/.']+(20\d{2}|\d{2})\b(?![\d/\-.])/gi;
  for (const m of cleaned.matchAll(monYRe)) {
    const start = m.index ?? 0;
    if (overlaps(start, start + m[0].length)) continue;
    const monthIdx = MONTH_MAP[m[1].toLowerCase()];
    const year = normalizeYear(m[2]);
    if (year !== null && monthIdx !== undefined) {
      const endOfMonth = new Date(year, monthIdx + 1, 0);
      pushCandidate(endOfMonth, start, start + m[0].length, m[0], 26, true);
    }
  }

  // 7) MM/YYYY even when followed by fused bilingual/Arabic-Indic OCR noise (e.g. "06/20265:57+7b", "11/20275.5V/1")
  const mmYyyyNoiseRe = /(?<![\d/\-.])(0?[1-9]|1[0-2])[./-](20[2-3]\d)/g;
  for (const m of cleaned.matchAll(mmYyyyNoiseRe)) {
    const start = m.index ?? 0;
    if (overlaps(start, start + m[0].length)) continue;
    const monthIdx = parseInt(m[1], 10) - 1;
    const year = parseInt(m[2], 10);
    const endOfMonth = new Date(year, monthIdx + 1, 0);
    pushCandidate(endOfMonth, start, start + m[0].length, m[0], 26, true);
  }

  // 7a) MM/YY / MM-YY (very common on Indian masala, pharma & cosmetics: "08/26", "07-28")
  const mmYyRe = /(?<![\d/\-.])\b(0?[1-9]|1[0-2])[./-](20\d{2}|\d{2})\b(?![\d/\-.])/g;
  for (const m of cleaned.matchAll(mmYyRe)) {
    const start = m.index ?? 0;
    if (overlaps(start, start + m[0].length)) continue;
    const monthIdx = parseInt(m[1], 10) - 1;
    const year = normalizeYear(m[2]);
    if (year !== null) {
      const endOfMonth = new Date(year, monthIdx + 1, 0);
      pushCandidate(endOfMonth, start, start + m[0].length, m[0], 24, true);
    }
  }

  // 7b) Fused 6-digit MMYYYY (e.g. "062026", "112027" when "/" was dropped in dot-matrix OCR)
  // Negative lookahead (?!\d) prevents matching inside longer batch codes like "10203417"
  const mmYyyyFusedRe = /(?<![\d/\-.])(0[1-9]|1[0-2])(20[2-3]\d)(?!\d)/g;
  for (const m of cleaned.matchAll(mmYyyyFusedRe)) {
    const start = m.index ?? 0;
    if (overlaps(start, start + m[0].length)) continue;
    const monthIdx = parseInt(m[1], 10) - 1;
    const year = parseInt(m[2], 10);
    if (year >= 2020 && year <= 2040) {
      const endOfMonth = new Date(year, monthIdx + 1, 0);
      pushCandidate(endOfMonth, start, start + m[0].length, m[0], 22, true);
    }
  }

  // Prioritize explicit EXP/BB/UB/ED dates
  const expiryCandidates = candidates
    .filter((c) => c.kind === 'expiry')
    .sort((a, b) => b.priority - a.priority || b.date.getTime() - a.date.getTime());

  const mfdCandidates = candidates
    .filter((c) => c.kind === 'mfd')
    .sort((a, b) => b.priority - a.priority || a.date.getTime() - b.date.getTime());

  if (expiryCandidates.length > 0) {
    // If dot-matrix "P" was misread as "E" producing two expiry-labeled dates (e.g. "E16-10-26 E16-04-27"),
    // use the latest date as EXP and the earliest date as MFD.
    const byDateAsc = [...expiryCandidates].sort((a, b) => a.date.getTime() - b.date.getTime());
    const distinctExpDates = [...new Map(byDateAsc.map((c) => [c.iso, c])).values()];
    const best =
      distinctExpDates.length >= 2 && mfdCandidates.length === 0
        ? distinctExpDates[distinctExpDates.length - 1]
        : expiryCandidates[0];
    const earlierUnknown = [...candidates]
      .filter((c) => c.date.getTime() < best.date.getTime() && c.iso !== best.iso)
      .sort((a, b) => a.date.getTime() - b.date.getTime());
    const inferredMfd = mfdCandidates[0]
      ? mfdCandidates[0].iso
      : distinctExpDates.length >= 2
      ? distinctExpDates[0].iso
      : earlierUnknown[0]
      ? earlierUnknown[0].iso
      : '';
    return {
      isoDate: best.iso,
      confidence: 'high',
      source: 'Explicit EXP / Use By / Best Before match',
      matchedSnippet: best.snippet,
      mfdDate: inferredMfd,
      rule: 'explicit-expiry',
    };
  }

  // MFD/PKD + relative shelf life ("BEST BEFORE 6 MONTHS FROM PKD")
  if (mfdCandidates.length > 0 && relativeOffset) {
    const mfdItem = mfdCandidates[0];
    let base = new Date(mfdItem.date.getTime());
    if (relativeOffset.days) base.setDate(base.getDate() + relativeOffset.days);
    if (relativeOffset.months) {
      base = addMonthsClamped(base, relativeOffset.months);
      if (mfdItem.monthOnly) base = new Date(base.getFullYear(), base.getMonth() + 1, 0);
    }
    return {
      isoDate: formatISODate(base),
      confidence: 'high',
      source: `Calculated from MFD/PKD (${mfdItem.snippet}) + ${relativeOffset.label}`,
      matchedSnippet: `${mfdItem.snippet} + ${relativeOffset.label}`,
      mfdDate: mfdItem.iso,
      rule: 'mfd-plus-duration',
    };
  }

  // Two+ distinct unlabeled dates (e.g. Indian pharma "07/23  06/25" or jar lids "06/2026  11/2027")
  const uniqueByIso = [];
  const seenIso = new Set();
  for (const c of [...candidates].sort((a, b) => a.date.getTime() - b.date.getTime())) {
    if (!seenIso.has(c.iso)) {
      seenIso.add(c.iso);
      uniqueByIso.push(c);
    }
  }
  if (uniqueByIso.length >= 2) {
    const earliest = uniqueByIso[0];
    const latest = uniqueByIso[uniqueByIso.length - 1];
    return {
      isoDate: latest.iso,
      confidence: 'high',
      source: `Detected date pair — earliest assumed MFD (${earliest.snippet}), latest assumed EXP`,
      matchedSnippet: `${earliest.snippet} → ${latest.snippet}`,
      mfdDate: earliest.iso,
      rule: 'date-pair',
    };
  }

  // Single date + relative wording when the MFD keyword was clipped/unlabeled
  if (relativeOffset && uniqueByIso.length === 1) {
    const only = uniqueByIso[0];
    let base = new Date(only.date.getTime());
    if (relativeOffset.days) base.setDate(base.getDate() + relativeOffset.days);
    if (relativeOffset.months) {
      base = addMonthsClamped(base, relativeOffset.months);
      if (only.monthOnly) base = new Date(base.getFullYear(), base.getMonth() + 1, 0);
    }
    return {
      isoDate: formatISODate(base),
      confidence: 'high',
      source: `Calculated from date (${only.snippet}) + ${relativeOffset.label}`,
      matchedSnippet: `${only.snippet} + ${relativeOffset.label}`,
      mfdDate: only.iso,
      rule: 'mfd-plus-duration',
    };
  }

  // Relative wording only (assume packed today as quick estimate)
  if (relativeOffset) {
    let base = new Date();
    if (relativeOffset.days) base.setDate(base.getDate() + relativeOffset.days);
    if (relativeOffset.months) base = addMonthsClamped(base, relativeOffset.months);
    return {
      isoDate: formatISODate(base),
      confidence: 'medium',
      source: `Estimated ${relativeOffset.label} from today (no MFD date visible)`,
      matchedSnippet: relMatch[0],
      mfdDate: '',
      rule: 'relative-from-today',
    };
  }

  // Single unlabeled date fallback — also check if a second garbled line contains a later year (e.g. "| 72027" after "06-2026")
  if (candidates.length > 0) {
    const sorted = [...candidates].sort((a, b) => b.priority - a.priority || b.date.getTime() - a.date.getTime());
    const best = sorted[0];
    const bestYear = best.date.getFullYear();
    const laterYearMatches = [...cleaned.matchAll(/\b\d?(20[2-3]\d)\b/g)]
      .map((m) => parseInt(m[1], 10))
      .filter((y) => y > bestYear && y <= bestYear + 5);

    if (laterYearMatches.length > 0) {
      const expYear = Math.max(...laterYearMatches);
      return {
        isoDate: `${expYear}-12-31`,
        confidence: 'medium',
        source: `Found MFD (${best.snippet}) & expiry year ${expYear} — confirm month`,
        matchedSnippet: `${best.snippet} → ${expYear}`,
        mfdDate: best.iso,
        rule: 'year-pair-fallback',
      };
    }

    // Critical fix: a single unlabeled date clearly in the past (>14 days ago)
    // is almost always MFD/PKD, NOT the expiry date!
    if (getDaysRemaining(best.iso) < -14) {
      return {
        isoDate: '',
        confidence: 'medium',
        source: `Detected past date (${best.snippet}) — likely MFD/PKD. Confirm expiry below.`,
        matchedSnippet: best.snippet,
        mfdDate: best.iso,
        rule: 'past-date-mfd',
      };
    }

    return {
      isoDate: best.iso,
      confidence: 'medium',
      source: 'Date detected without EXP label — please confirm',
      matchedSnippet: best.snippet,
      mfdDate: '',
      rule: 'unlabeled-date',
    };
  }

  return {
    isoDate: '',
    confidence: 'low',
    source: 'Could not find a clear expiry date — tap to pick manually',
    matchedSnippet: '',
    mfdDate: '',
    rule: 'no-match',
  };
}
