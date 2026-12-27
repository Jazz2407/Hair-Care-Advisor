// Shared OCR post-processing helpers for product name and MRP extraction.
// Kept pure & DOM-free so both the web app, native mobile app, and Node tests share identical logic.

const METADATA_NOISE_RE =
  /\b(?:NET\s*(?:QTY|WT|VOL|WEIGHT|CONTENT|QUANTITY)|INCL\.?\s*(?:OF\s*)?ALL\s*TAXES|UNIT\s*SALE\s*PRICE|USP|PER\s*(?:ML|GM?|KG|UNIT)|MFD\s*BY|MANUFACTURED\s*BY|MARKETED\s*BY|RGD\.?\s*OFFICE|CUSTOMER\s*CARE|FOR\s*QUERIES|FEEDBACK|TOLL\s*FREE|EMAIL|WWW\.|\.COM|ADDRESS|PIN\s*CODE|FSSAI|LIC\.?\s*NO|BATCH\s*NO|KEEP\s*(?:OUT|AWAY|IN\s*A\s*COOL)|FOR\s*EXTERNAL\s*USE|INGREDIENTS|DIRECTIONS|MADE\s*IN\s*INDIA|DERMATOLOGICALLY|TESTED\s*FORMULATION|FORMULATION|CLINICALLY\s*TESTED|PARABEN\s*FREE|SULPHATE\s*FREE|MINERAL\s*OIL\s*FREE|SILICONE\s*FREE|COLOUR\s*FREE|PETROLEUM\s*FREE|FDA\s*APPROVED|CRUELTY\s*FREE|S?TRENGTH(?:EN|S)?|CUTI?CLE|HAIR\s*SHAFT|OUTER[- ]?MOST|IMITAT(?:E|ING)|REPAIR(?:S|ING)?|RESTOR(?:E|ING)|HYDRAT(?:E|ION|ING)|MOISTUR(?:E|IZING)|FRIZZ|ENRICHED\s*WITH|PROVIDES\s*FRIZZ|TEXTURE\s*FOR|BEST\s*BEFORE|USE\s*(?:BY|BEFORE|WITHIN)|DATE\s*OF\s*MANUFACTUR)\b/i;

const KNOWN_BRAND_OR_PRODUCT_HINTS =
  /\b(?:AMUL|MILK|PANEER|CURD|DAHI|BUTTER|GHEE|CHEESE|YOGURT|YOGHURT|MARMUM|MOTHER\s*DAIRY|NANDINI|AAVIN|MILKY\s*MIST|EPIGAMIA|BREAD|RUSK|PAV|CAKE|BISCUIT|COOKIE|OREO|GOOD\s*DAY|MILK\s*BIKIS|PARLE|BOURBON|MARIE|MILKMAID|COCA[- ]?COLA|PEPSI|SPRITE|7UP|THUMS\s*UP|FANTA|LIMCA|MAAZA|FROOTI|REAL|TROPICANA|PAPER\s*BOAT|APPY\s*FIZZ|SLICE|RED\s*BULL|STING|LAYS|BINGO|KURKURE|HALDIRAM|BIKAJI|DORITOS|PRINGLES|CADBURY|DAIRY\s*MILK|KITKAT|MUNCH|PERK|SNICKERS|FERRERO|MAGGI|YIPPEE|KISSAN|NUTELLA|HONEY|DABUR|EASTERN|EVEREST|MDH|MTR|TATA|AASHIRVAAD|FORTUNE|SAFFOLA|DAAWAT|INDIA\s*GATE|SERUM|SHAMPOO|CONDITIONER|LOTION|CREAM|FACE\s*WASH|SOAP|TOOTHPASTE|COLGATE|SENSODYNE|DOVE|PANTENE|NIVEA|HIMALAYA|DETTOL|SAVLON|VICKS|CROCIN|DOLO|MUSHROOM|CHICKEN|EGG|FISH|TOFU|SPROUTS|BATTER)\b/i;

/**
 * Extract the total MRP from Indian packaging OCR text while ignoring unit prices (e.g. "₹2.65/mL").
 */
export function extractPriceFromOCR(raw = '') {
  if (!raw || !raw.trim()) return null;

  // Remove unit-price expressions so they never compete with the actual MRP
  const cleaned = raw
    .replace(/(?:₹|rs\.?|inr)\s*\d+(?:\.\d{1,2})?\s*(?:\/|per)\s*(?:ml|g|gm|gms|kg|l|ltr|unit|pc|pcs|pack|tab|cap)/gi, ' ')
    .replace(/\b\d+(?:\.\d{1,2})?\s*\/\s*(?:ml|g|gm|kg|l|ltr|unit|pc)\b/gi, ' ');

  const candidates = [];
  // Prefer explicit MRP / M.R.P. / NRP / OCR-mangled MNRPR / IARPR matches first
  for (const m of cleaned.matchAll(/\b(?:M\.?\s*R\.?\s*P\.?|NRP|[IM]A?N?RPR)\s*[:.=₹-]?\s*(?:RS\.?|INR|₹)?\s*[:.=₹-]?\s*(\d{1,5})(?:[.,]\d{1,2})?/gi)) {
    const val = parseInt(m[1], 10);
    if (val >= 5 && val <= 15000) candidates.push({ val, rank: 2 });
  }
  // Indian rupee suffix notation: "599/-"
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
  candidates.sort((a, b) => b.rank - a.rank || b.val - a.val);
  return candidates[0].val;
}

function titleCase(str) {
  return str
    .toLowerCase()
    .replace(/\b\w/g, (c) => c.toUpperCase());
}

/**
 * Check whether a word looks like garbled OCR (e.g. "Cyanmgntayel" — long run of consonants).
 */
function isGarbledToken(word) {
  if (!word) return true;
  // 4+ consecutive consonants (excluding common endings/clusters) strongly indicates OCR smear
  if (/[bcdfghjklmnpqrstvwxyz]{5,}/i.test(word)) return true;
  // Unusually long single token without spaces on a grocery label
  if (word.length >= 12 && !KNOWN_BRAND_OR_PRODUCT_HINTS.test(word)) return true;
  return false;
}

/**
 * Guess a clean product name from OCR text without returning garbled back-of-bottle fragments.
 * Priority:
 *  1) Explicit "PRODUCT: <name>" label (e.g. "PRODUCT: Hair Serum" -> "Hair Serum")
 *  2) Clean line containing a known Indian brand or grocery keyword
 *  3) Clean short multi-word header line with healthy vowel ratio and zero garbled tokens
 */
export function guessNameFromText(raw = '') {
  if (!raw || !raw.trim()) return '';

  // 1) Explicit "PRODUCT: ..." label printed on personal care / household bottles
  const explicitMatch = raw.match(/\bPRODUCT\s*[:.-]\s*([A-Za-z][A-Za-z\s\-&]{2,34}?)(?=\s*(?:\n|\r|NET\b|QTY\b|MRP\b|M\.?R\.?P|BATCH\b|MFG\b|MFD\b|USE\s*BY|BEST\s*BEFORE|\d{2,}|$))/i);
  if (explicitMatch) {
    const clean = explicitMatch[1].replace(/\s+/g, ' ').trim();
    const words = clean.split(/\s+/);
    if (clean.length >= 3 && words.every((w) => !isGarbledToken(w))) {
      return titleCase(clean);
    }
  }

  const stripped = raw
    .split(/\r?\n/)
    .filter((line) => {
      const t = line.trim();
      if (!t || /^[-–—•|:.,]/.test(t)) return false;
      return !METADATA_NOISE_RE.test(t);
    })
    .map((line) =>
      line
        .replace(/\b(?:M\.?\s*R\.?\s*P\.?|NRP|RS\.?|INR|PKD|PKG|MFD|MFG|EXP(?:IRY)?|EXD|USE\s*(?:BY|BEFORE)|BEST\s*BEFORE|BBD|B\.?\s*[NH]O\.?|BATCH|LOT|KEEP\s*REFRIGERATED)\b.*$/i, '')
        .replace(/\(.*$/, '')
        .replace(/\b\d{1,2}[./-]\d{1,2}(?:[./-]\d{2,4})?\b/g, ' ')
        .replace(/\b\d{1,2}[./-]?20[2-3]\d\S*/g, ' ')
        .replace(/\b20[2-3]\d\b/g, ' ')
        .replace(/\b(?=[a-zA-Z0-9]*\d)(?=[a-zA-Z0-9]*[a-zA-Z])[a-zA-Z0-9]+\b/g, ' ')
        .replace(/\b[a-zA-Z]{1,2}\b/g, ' ')
        .replace(/\b(?:INSERT\s*STRAW|TEAR\s*HERE|OPEN\s*HERE|CUT\s*HERE|PULL\s*TAB|SHAKE\s*WELL)\b/gi, ' ')
        .replace(/[^a-zA-Z\s\-&]/g, ' ')
        .replace(/(?:^|\s)[-–—&]+(?:\s|$)/g, ' ')
        .replace(/^[\s\-–—&]+|[\s\-–—&]+$/g, '')
        .replace(/\s+/g, ' ')
        .trim()
    )
    .filter((l) => {
      if (l.length < 4) return false;
      const words = l.split(/\s+/).filter(Boolean);
      if (words.some(isGarbledToken)) return false;
      const realWords = words.filter((w) => w.replace(/[^a-zA-Z]/g, '').length >= 3 && /[aeiou]/i.test(w));
      if (realWords.length === 0) return false;
      const letters = l.replace(/[^a-zA-Z]/g, '');
      const vowels = (letters.match(/[aeiou]/gi) || []).length;
      if (letters.length >= 6 && vowels / letters.length < 0.25) return false;
      return true;
    });

  if (stripped.length === 0) return '';

  // 2) Prefer a line matching a known Indian brand or grocery keyword
  const brandLine = stripped.find((l) => KNOWN_BRAND_OR_PRODUCT_HINTS.test(l));
  if (brandLine) {
    const trimmed = brandLine.length > 36 ? brandLine.slice(0, 36).trim() : brandLine;
    return titleCase(trimmed);
  }

  // 3) Require at least 2 real alpha words for unlabeled guesses to avoid fragments like "- Fisu" or "Cyanmgntayel"
  const multiWord = stripped.find(
    (l) => l.split(/\s+/).filter((w) => w.replace(/[^a-zA-Z]/g, '').length >= 3 && /[aeiou]/i.test(w)).length >= 2
  );
  if (!multiWord) return '';
  const best = multiWord.length > 36 ? multiWord.slice(0, 36).trim() : multiWord;
  return titleCase(best);
}
