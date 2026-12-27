import test from 'node:test';
import assert from 'node:assert/strict';
import {
  computeEqualSplit,
  computeWasteInsights,
  filterKitchenItems,
  formatMoney,
  getItemStatus,
  isEligibleForSurplus,
  sortByPriority,
  suggestMealsFromInventory,
} from './kitchenHelpers.js';

const NOW = new Date('2026-12-27T10:00:00');

test('getItemStatus returns explicit text labels for Fresh, Expires soon, Expired, and Date unknown', () => {
  assert.equal(getItemStatus({ expiryDate: '2026-12-25', dateType: 'use_by' }, NOW).label, 'Expired');
  assert.equal(getItemStatus({ expiryDate: '2026-12-28', dateType: 'use_by' }, NOW).label, 'Expires soon');
  assert.equal(getItemStatus({ expiryDate: '2027-01-10', dateType: 'best_before' }, NOW).label, 'Fresh');
  assert.equal(getItemStatus({ expiryDate: '', mfdDate: '' }, NOW).label, 'Date unknown');
});

test('sortByPriority puts Expired -> Expires soon -> Fresh -> Date unknown', () => {
  const items = [
    { name: 'Tomatoes', expiryDate: '' },
    { name: 'Eggs', expiryDate: '2027-01-05' },
    { name: 'Milk', expiryDate: '2026-12-28' },
    { name: 'Bread', expiryDate: '2026-12-26' },
  ];
  const ordered = sortByPriority(items, NOW).map((i) => i.name);
  assert.deepEqual(ordered, ['Bread', 'Milk', 'Eggs', 'Tomatoes']);
});

test('filterKitchenItems filters by Expiring soon, zone, unknown date, and search query', () => {
  const items = [
    { name: 'Milk', zone: 'Fridge', expiryDate: '2026-12-28' },
    { name: 'Rice', zone: 'Pantry', expiryDate: '2027-06-01' },
    { name: 'Tomatoes', zone: 'Fridge', expiryDate: '' },
  ];
  assert.equal(filterKitchenItems(items, 'soon', '', NOW).length, 1);
  assert.equal(filterKitchenItems(items, 'Fridge', '', NOW).length, 2);
  assert.equal(filterKitchenItems(items, 'unknown', '', NOW).length, 1);
  assert.equal(filterKitchenItems(items, 'all', 'rice', NOW)[0].name, 'Rice');
});

test('suggestMealsFromInventory excludes expired use-by items', () => {
  const items = [
    { name: 'Eggs', qty: 6, expiryDate: '2026-12-29', dateType: 'best_before' },
    { name: 'Tomatoes', qty: 3, expiryDate: '2026-12-25', dateType: 'use_by' }, // expired use-by!
    { name: 'Rice', qty: 1, expiryDate: '2027-06-01', dateType: 'best_before' },
  ];
  const meals = suggestMealsFromInventory(items, NOW);
  const omelette = meals.find((m) => m.id === 'tomato-omelette');
  assert.ok(omelette);
  assert.ok(omelette.missing.includes('tomato'));
  assert.ok(!omelette.have.includes('tomato'));
});

test('computeWasteInsights sums only recorded values and finds top reason', () => {
  const insights = computeWasteInsights([
    { reason: 'Forgotten', value: 10 },
    { reason: 'Forgotten', value: 8 },
    { reason: 'Spoiled', value: null },
  ]);
  assert.equal(insights.count, 3);
  assert.equal(insights.totalValue, 18);
  assert.equal(insights.topReason, 'Forgotten');
  assert.equal(insights.topReasonCount, 2);
});

test('computeEqualSplit splits purchase evenly across household members', () => {
  const split = computeEqualSplit(36, ['Roopesh', 'Hari', 'Jai'], 'Roopesh');
  assert.equal(split.perPerson, 12);
  assert.equal(split.shares.find((s) => s.name === 'Roopesh').owes, 0);
  assert.equal(split.shares.find((s) => s.name === 'Hari').owes, 12);
});

test('isEligibleForSurplus blocks expired and chilled items, allows sealed pantry items', () => {
  assert.equal(isEligibleForSurplus({ zone: 'Pantry', expiryDate: '2026-12-20' }, NOW).eligible, false);
  assert.equal(isEligibleForSurplus({ zone: 'Fridge', expiryDate: '2027-02-15' }, NOW).eligible, false);
  assert.equal(isEligibleForSurplus({ zone: 'Pantry', expiryDate: '2027-02-15' }, NOW).eligible, true);
});

test('formatMoney formats INR, AED, and USD cleanly', () => {
  assert.equal(formatMoney(180, 'INR'), '₹180');
  assert.equal(formatMoney(36, 'AED'), 'AED 36');
  assert.equal(formatMoney(12.5, 'USD'), '$12.50');
});
