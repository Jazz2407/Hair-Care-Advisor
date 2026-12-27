import { formatFriendlyDate } from './dateParser.js';

export const DATE_TYPES = [
  { key: 'use_by', label: 'Use by' },
  { key: 'best_before', label: 'Best before' },
  { key: 'mfd_only', label: 'MFD only' },
  { key: 'unknown', label: 'Date unknown' },
];

export const WASTE_REASONS = ['Forgotten', 'Unused', 'Spoiled', 'Other'];

export const CURRENCIES = [
  { code: 'INR', symbol: '₹', label: 'INR (₹)' },
  { code: 'AED', symbol: 'AED ', label: 'AED' },
  { code: 'USD', symbol: '$', label: 'USD ($)' },
];

export function formatMoney(amount, currencyCode = 'INR') {
  const num = Number(amount);
  if (!Number.isFinite(num) || num < 0) return '—';
  const cfg = CURRENCIES.find((c) => c.code === currencyCode) || CURRENCIES[0];
  const fixed = Number.isInteger(num) ? String(num) : num.toFixed(2);
  return `${cfg.symbol}${fixed}`;
}

export function getDateTypeLabel(dateType = '') {
  const found = DATE_TYPES.find((d) => d.key === dateType);
  return found ? found.label : 'Best before';
}

function startOfDay(date) {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate());
}

export function getItemStatus(item, now = new Date()) {
  const expiryIso = item?.expiryDate || '';
  const dateType = item?.dateType || (expiryIso ? 'best_before' : item?.mfdDate ? 'mfd_only' : 'unknown');
  const dateTypeLabel = getDateTypeLabel(dateType);

  if (!expiryIso || !/^\d{4}-\d{2}-\d{2}$/.test(expiryIso)) {
    const mfdText = item?.mfdDate ? `MFD ${formatFriendlyDate(item.mfdDate)}` : 'Date unknown';
    return {
      key: 'unknown',
      label: item?.mfdDate ? 'MFD only' : 'Date unknown',
      days: null,
      dateTypeLabel,
      summary: mfdText,
    };
  }

  const [y, m, d] = expiryIso.split('-').map(Number);
  const expDate = new Date(y, m - 1, d);
  const today = startOfDay(now);
  const diffDays = Math.round((expDate.getTime() - today.getTime()) / (24 * 60 * 60 * 1000));
  const friendly = formatFriendlyDate(expiryIso);

  if (diffDays < 0) {
    return {
      key: 'expired',
      label: 'Expired',
      days: diffDays,
      dateTypeLabel,
      summary: `${dateTypeLabel} ${friendly} (${Math.abs(diffDays)}d ago)`,
    };
  }

  if (diffDays <= 3) {
    const when = diffDays === 0 ? 'today' : diffDays === 1 ? 'tomorrow' : `in ${diffDays} days`;
    return {
      key: 'soon',
      label: 'Expires soon',
      days: diffDays,
      dateTypeLabel,
      summary: `${dateTypeLabel} ${when} (${friendly})`,
    };
  }

  return {
    key: 'fresh',
    label: 'Fresh',
    days: diffDays,
    dateTypeLabel,
    summary: `${dateTypeLabel} ${friendly}`,
  };
}

export function sortByPriority(items = [], now = new Date()) {
  const rank = { expired: 0, soon: 1, fresh: 2, unknown: 3 };
  return [...items].sort((a, b) => {
    const sa = getItemStatus(a, now);
    const sb = getItemStatus(b, now);
    if (rank[sa.key] !== rank[sb.key]) return rank[sa.key] - rank[sb.key];
    if (sa.days !== null && sb.days !== null) return sa.days - sb.days;
    return String(a.name || '').localeCompare(String(b.name || ''));
  });
}

const MEAL_CATALOG = [
  {
    id: 'egg-fried-rice',
    title: 'Egg fried rice',
    ingredients: ['rice', 'egg', 'onion'],
    keywords: { rice: /rice|basmati/i, egg: /egg/i, onion: /onion/i },
  },
  {
    id: 'tomato-omelette',
    title: 'Tomato omelette',
    ingredients: ['egg', 'tomato', 'onion'],
    keywords: { egg: /egg/i, tomato: /tomato/i, onion: /onion/i },
  },
  {
    id: 'paneer-bhurji',
    title: 'Paneer bhurji',
    ingredients: ['paneer', 'tomato', 'onion'],
    keywords: { paneer: /paneer/i, tomato: /tomato/i, onion: /onion/i },
  },
  {
    id: 'curd-rice',
    title: 'Curd rice',
    ingredients: ['curd', 'rice'],
    keywords: { curd: /curd|dahi|yogurt|yoghurt/i, rice: /rice/i },
  },
  {
    id: 'milk-oats-bowl',
    title: 'Warm milk & oats',
    ingredients: ['milk', 'oats'],
    keywords: { milk: /milk/i, oats: /oats/i },
  },
  {
    id: 'bread-toast',
    title: 'Butter & garlic toast',
    ingredients: ['bread', 'butter'],
    keywords: { bread: /bread|pav/i, butter: /butter/i },
  },
  {
    id: 'mushroom-stir-fry',
    title: 'Mushroom stir fry',
    ingredients: ['mushroom', 'onion'],
    keywords: { mushroom: /mushroom/i, onion: /onion/i },
  },
  {
    id: 'masala-noodles',
    title: 'Veggie masala noodles',
    ingredients: ['noodles', 'tomato', 'onion'],
    keywords: { noodles: /maggi|noodle|yippee|pasta/i, tomato: /tomato/i, onion: /onion/i },
  },
];

export function suggestMealsFromInventory(items = [], now = new Date()) {
  const usable = items.filter((item) => {
    const qty = Number(item.qty ?? 1);
    if (qty <= 0) return false;
    const status = getItemStatus(item, now);
    const dateType = item.dateType || 'best_before';
    if (status.key === 'expired' && dateType === 'use_by') return false;
    return true;
  });

  return MEAL_CATALOG.map((meal) => {
    const have = [];
    const missing = [];
    let usesExpiringSoon = false;

    for (const ing of meal.ingredients) {
      const re = meal.keywords[ing] || new RegExp(ing, 'i');
      const match = usable.find((it) => re.test(`${it.name || ''} ${it.key || ''}`));
      if (match) {
        have.push(ing);
        if (getItemStatus(match, now).key === 'soon') usesExpiringSoon = true;
      } else {
        missing.push(ing);
      }
    }

    return {
      ...meal,
      have,
      missing,
      canCookNow: missing.length === 0,
      usesExpiringSoon,
      score: have.length * 2 + (usesExpiringSoon ? 3 : 0) - missing.length,
    };
  }).sort((a, b) => Number(b.canCookNow) - Number(a.canCookNow) || b.score - a.score);
}

export function computeWasteInsights(wasteLog = []) {
  const reasonCounts = {};
  let totalValue = 0;
  for (const entry of wasteLog) {
    const reason = WASTE_REASONS.includes(entry.reason) ? entry.reason : 'Other';
    reasonCounts[reason] = (reasonCounts[reason] || 0) + 1;
    const val = Number(entry.value);
    if (Number.isFinite(val) && val > 0) totalValue += val;
  }
  let topReason = '';
  let topReasonCount = 0;
  for (const [r, c] of Object.entries(reasonCounts)) {
    if (c > topReasonCount) {
      topReason = r;
      topReasonCount = c;
    }
  }
  return {
    count: wasteLog.length,
    totalValue: Math.round(totalValue * 100) / 100,
    reasonCounts,
    topReason,
    topReasonCount,
  };
}

export function computeEqualSplit(totalAmount, members = [], paidBy = '') {
  const total = Number(totalAmount);
  const cleanMembers = members.map((m) => String(m || '').trim()).filter(Boolean);
  if (!Number.isFinite(total) || total <= 0 || cleanMembers.length === 0) {
    return { perPerson: 0, shares: [] };
  }
  const perPerson = Math.round((total / cleanMembers.length) * 100) / 100;
  const payer = paidBy || cleanMembers[0];
  return {
    perPerson,
    payer,
    shares: cleanMembers.map((name) => ({
      name,
      amount: perPerson,
      owes: name === payer ? 0 : perPerson,
      settled: name === payer,
    })),
  };
}

export function isEligibleForSurplus(item, now = new Date()) {
  if (!item) return { eligible: false, reason: 'Missing item' };
  const status = getItemStatus(item, now);
  if (status.key === 'expired') return { eligible: false, reason: 'Expired items are blocked' };
  if (status.key === 'unknown') return { eligible: false, reason: 'Date required before sharing' };
  const zone = String(item.zone || '').toLowerCase();
  if (zone !== 'pantry' && zone !== 'spice rack') {
    return { eligible: false, reason: 'Pilot allows sealed shelf-stable items only' };
  }
  return { eligible: true, reason: 'Eligible (confirm intact seal & label)' };
}
