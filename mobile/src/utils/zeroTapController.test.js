import test from 'node:test';
import assert from 'node:assert/strict';
import {
  computeReminderTimestamp,
  createZeroTapController,
} from './zeroTapController.js';

test('Zero-tap sequence: Paneer -> duplicate Paneer skipped -> Honey -> Milk QR -> Serum MFD+36mo', () => {
  let clock = 1_000_000;
  const ctrl = createZeroTapController({
    cooldownMs: 4000,
    nowFn: () => clock,
  });

  // 1) Paneer barcode + live OCR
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
  assert.match(r1.speechCue, /Amul Malai Paneer added/i);

  // 2) Same Paneer still in front of camera 1s later -> MUST be ignored!
  clock += 1000;
  const r1Dup = ctrl.processFrame({
    barcode: '8901262010016',
    productMeta: { name: 'Amul Malai Paneer', price: 90 },
    ocrText: 'PKD 26/12/2026 USE BY 05/01/2027',
  });
  assert.equal(r1Dup.accepted, false);
  assert.equal(r1Dup.reason, 'cooldown');

  // 3) User swaps to Dabur Honey right away -> MUST be accepted immediately!
  clock += 500;
  const r2 = ctrl.processFrame({
    ocrText: 'DABUR HONEY\nMFD 09/2026\nBEST BEFORE 18 MONTHS FROM MFG\nMRP Rs 245',
  });
  assert.equal(r2.accepted, true);
  assert.equal(r2.item.name, 'Dabur Honey');
  assert.equal(r2.item.mfdDate, '2026-09-30');
  assert.equal(r2.item.expiryDate, '2028-03-31');
  assert.equal(r2.item.price, 245);
  assert.equal(r2.item.zone, 'Pantry');

  // 4) Turquoise Hair Serum (explicit PRODUCT: label + Use by 36 months + MNRPR 530)
  clock += 500;
  const r3 = ctrl.processFrame({
    ocrText: 'PRODUCT: Hair Serum\nUse by36 months trom the date of manufacture.\nMfg. Date 07/26\nMNRPR 530.00\n₹2.65/mL',
  });
  assert.equal(r3.accepted, true);
  assert.equal(r3.item.name, 'Hair Serum');
  assert.equal(r3.item.mfdDate, '2026-07-31');
  assert.equal(r3.item.expiryDate, '2029-07-31');
  assert.equal(r3.item.price, 530);

  // 5) After cooldown expires, scanning the same Paneer barcode is allowed again
  clock += 5000;
  const r1Again = ctrl.processFrame({
    barcode: '8901262010016',
    productMeta: { name: 'Amul Malai Paneer', price: 90 },
    ocrText: 'PKD 26/12/2026 USE BY 05/01/2027',
  });
  assert.equal(r1Again.accepted, true);
});

test('Rejects empty frames and garbled Cyanmgntayel noise without creating junk items', () => {
  const ctrl = createZeroTapController();
  const rEmpty = ctrl.processFrame({ ocrText: '   ' });
  assert.equal(rEmpty.accepted, false);
  assert.equal(rEmpty.reason, 'no_signal');

  const rNoise = ctrl.processFrame({ ocrText: 'Cyanmgntayel B0051' });
  assert.equal(rNoise.accepted, false);
  assert.equal(rNoise.reason, 'no_signal');
});

test('Computes 2-day morning reminder timestamp for future expiry dates', () => {
  const now = new Date('2026-12-27T10:00:00').getTime();
  const reminder = computeReminderTimestamp('2027-01-05', now);
  assert.ok(reminder);
  assert.ok(reminder.startsWith('2027-01-03'));

  // Past expiry returns null
  assert.equal(computeReminderTimestamp('2026-12-20', now), null);
});
