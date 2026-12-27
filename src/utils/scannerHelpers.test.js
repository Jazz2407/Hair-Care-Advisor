import test from 'node:test';
import assert from 'node:assert/strict';
import { extractPriceFromOCR, guessNameFromText } from './scannerHelpers.js';

test('Explicit PRODUCT: label extracts Hair Serum', () => {
  const raw = 'TOLL FREE NO.: 1800 266 8110\nPRODUCT: Hair Serum\nNET QUANTITY: 200 mL\nMfg. Date 07/26';
  assert.equal(guessNameFromText(raw), 'Hair Serum');
});

test('Rejects garbled single-word OCR artifact Cyanmgntayel', () => {
  assert.equal(guessNameFromText('Cyanmgntayel'), '');
  assert.equal(guessNameFromText('B0051 07/26 Cyanmgntayel'), '');
});

test('Extracts clean known Indian grocery product line', () => {
  const raw = 'AMUL TAAZA TONED MILK\nMRP RS 56.00\nPKD 26/12/2026';
  assert.equal(guessNameFromText(raw), 'Amul Taaza Toned Milk');
});

test('Ignores back-of-bottle boilerplate lines', () => {
  const raw = 'Manufactured by XYZ Foods\nCustomer Care 1800-111-222\nIncl. of all taxes\nBatch No B0051';
  assert.equal(guessNameFromText(raw), '');
});

test('Rejects cosmetic boilerplate like Tested Formulation and Paraben Free', () => {
  assert.equal(guessNameFromText('Tested Formulation\nBest before 36 months'), '');
  assert.equal(guessNameFromText('Paraben Free\nSulphate Free\nM.R.P. 599/-'), '');
});

test('Extracts MRP 530 from noisy MNRPR 530.00 and ignores unit price 2.65/mL', () => {
  const raw = 'BatchNo. B0051 Mig.Date 07/26 MNRPR 530.00 (incl of all taxes) ₹2.65/mL';
  assert.equal(extractPriceFromOCR(raw), 530);
});

test('Extracts MRP 599 from Indian 599/- notation and ignores 3.99/ML', () => {
  const raw = 'M.R.P. (₹): 599/-\nU.S.P. (₹): 3.99/ML';
  assert.equal(extractPriceFromOCR(raw), 599);
});

test('Rejects cosmetic marketing fragments like Trength The Hair Cutcle', () => {
  assert.equal(guessNameFromText('Trength The Hair Cutcle\nBest before 36 months'), '');
  assert.equal(guessNameFromText('Enriched With Keratin\nProvides Frizz Control'), '');
});

test('Rejects leading-punctuation and batch-date fragments like - Fisu and BRg02-2028 Fisu', () => {
  assert.equal(guessNameFromText('- Fisu'), '');
  assert.equal(guessNameFromText('BRg02-2028 Fisu'), '');
  assert.equal(guessNameFromText('2028 - Fisu'), '');
});

test('Returns null when no price is present instead of inventing fake ₹65', () => {
  assert.equal(extractPriceFromOCR('PKD 26/12/2026 USE BY 29/12/2026'), null);
});
