import test from 'node:test';
import assert from 'node:assert/strict';
import {
  computeBase64Digest,
  computeReminderTimestamp,
  createZeroTapController,
} from './zeroTapController.js';

test('Zero-tap sequence: Paneer -> duplicate skipped -> Honey -> Serum MFD+36mo', () => {
  let clock = 1_000_000;
  const ctrl = createZeroTapController({
    cooldownMs: 12000,
    nowFn: () => clock,
  });

  const r1 = ctrl.processFrame({
    barcode: '8901262010016',
    productMeta: { name: 'Amul Malai Paneer', price: 90 },
    ocrText: 'PKD 26/12/2026 USE BY 05/01/2027',
  });
  assert.equal(r1.accepted, true);
  assert.equal(r1.item.name, 'Amul Malai Paneer');
  assert.equal(r1.item.expiryDate, '2027-01-05');
  assert.equal(r1.item.zone, 'Fridge');
  assert.equal(r1.item.price, 90);
  assert.match(r1.speechCue, /2027/);

  // Same Paneer still in frame -> ignored
  clock += 1000;
  const r1Dup = ctrl.processFrame({
    barcode: '8901262010016',
    productMeta: { name: 'Amul Malai Paneer', price: 90 },
    ocrText: 'PKD 26/12/2026 USE BY 05/01/2027',
  });
  assert.equal(r1Dup.accepted, false);
  assert.equal(r1Dup.reason, 'cooldown');

  // Dabur Honey -> accepted immediately
  clock += 500;
  const r2 = ctrl.processFrame({
    ocrText: 'DABUR HONEY\nMFD 09/2026\nBEST BEFORE 18 MONTHS FROM MFG\nMRP Rs 245',
  });
  assert.equal(r2.accepted, true);
  assert.equal(r2.item.name, 'Dabur Honey');
  assert.equal(r2.item.mfdDate, '2026-09-30');
  assert.equal(r2.item.expiryDate, '2028-03-31');
  assert.equal(r2.item.price, 245);

  // Turquoise Hair Serum -> accepted with full year in banner & rawText saved
  clock += 500;
  const r3 = ctrl.processFrame({
    ocrText: 'PRODUCT: Hair Serum\nUse by36 months trom the date of manufacture.\nMfg. Date 07/26\nMNRPR 530.00\n₹2.65/mL',
  });
  assert.equal(r3.accepted, true);
  assert.equal(r3.item.name, 'Hair Serum');
  assert.equal(r3.item.mfdDate, '2026-07-31');
  assert.equal(r3.item.expiryDate, '2029-07-31');
  assert.equal(r3.item.price, 530);
  assert.match(r3.banner, /2026/);
  assert.match(r3.banner, /2029/);
  assert.ok(r3.item.rawText.includes('Hair Serum'));

  // Same Hair Serum read slightly differently ("Wice Gloss Hair Serum...") -> MUST be deduped by MFD+EXP pair!
  clock += 2000;
  const r3Dup = ctrl.processFrame({
    ocrText: 'Wice Gloss Hair Serum Enriched With\nUse by 36 months from manufacture\nMfg. Date 07/26',
  });
  assert.equal(r3Dup.accepted, false);
  assert.equal(r3Dup.reason, 'cooldown');

  // After cooldown expires, scanning the same Paneer again is allowed
  clock += 13000;
  const r1Again = ctrl.processFrame({
    barcode: '8901262010016',
    productMeta: { name: 'Amul Malai Paneer', price: 90 },
    ocrText: 'PKD 26/12/2026 USE BY 05/01/2027',
  });
  assert.equal(r1Again.accepted, true);
});

test('Rejects empty frames and garbled Cyanmgntayel noise without creating junk items', () => {
  const ctrl = createZeroTapController();
  assert.equal(ctrl.processFrame({ ocrText: '   ' }).accepted, false);
  assert.equal(ctrl.processFrame({ ocrText: 'Cyanmgntayel B0051' }).accepted, false);
});

test('Computes 2-day morning reminder timestamp for future expiry dates', () => {
  const now = new Date('2026-12-27T10:00:00').getTime();
  const reminder = computeReminderTimestamp('2027-01-05', now);
  assert.ok(reminder);
  assert.ok(reminder.startsWith('2027-01-03'));
  assert.equal(computeReminderTimestamp('2026-12-20', now), null);
});

test('Base64 frame digest produces stable key for identical images and differs on new images', () => {
  const a = 'A'.repeat(1200);
  const b = 'B'.repeat(1200);
  assert.equal(computeBase64Digest(a), computeBase64Digest(a));
  assert.notEqual(computeBase64Digest(a), computeBase64Digest(b));
});
