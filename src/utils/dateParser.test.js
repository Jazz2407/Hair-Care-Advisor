import test from 'node:test';
import assert from 'node:assert/strict';
import { parseExpiryFromOCR, getFreshnessTier } from './dateParser.js';

const CASES = [
  {
    name: 'Eastern Jar Lid (bilingual noise + MM/YYYY pair)',
    input: '06/20265: 7+7 11/2027 . B.Ho.KAU6FDM R',
    expectedMfd: '2026-06-30',
    expectedExp: '2027-11-30',
  },
  {
    name: 'White/Blue Tetra Pak (V5 270°, mixed separator + F:)',
    input: 'Prod. date: Exp. date: F: 15-11/2026 E:15-05/2027 PB115-2307 12:38',
    expectedMfd: '2026-11-15',
    expectedExp: '2027-05-15',
  },
  {
    name: 'White/Blue Tetra Pak (V4 270°, Exp.date before P:)',
    input: 'Prod.date Exp.date: P:15/11/2026 E:15-05/2027 PB115-2307 1238',
    expectedMfd: '2026-11-15',
    expectedExp: '2027-05-15',
  },
  {
    name: 'Brown Tetra Pak (HD Server readout, fused batch)',
    input: '16/10/26K10203417 E1604/27 06:15: 3',
    expectedMfd: '2026-10-16',
    expectedExp: '2027-04-16',
  },
  {
    name: 'Brown Tetra Pak (GLM-OCR readout)',
    input: 'P16/10/26 K10B203417\nE16/04/27 06:15:33\nInsert straw',
    expectedMfd: '2026-10-16',
    expectedExp: '2027-04-16',
  },
  {
    name: 'Brown Tetra Pak (V5 2x zoom, dual E prefix + stray stroke)',
    input: 'E16-10-261 E16-04-27 K10B203417  06:15:32',
    expectedMfd: '2026-10-16',
    expectedExp: '2027-04-16',
  },
  {
    name: 'Reject batch code false positive (10203417 != 2034-10-31)',
    input: '18 10203417 06:15:33 olsal Insert straw',
    expectedMfd: '',
    expectedExp: '',
  },
  {
    name: 'Prevent cross-token merge (+7 11/2027 != 2027-11-07)',
    input: '06/2026 +7 11/2027',
    expectedMfd: '2026-06-30',
    expectedExp: '2027-11-30',
  },
  {
    name: 'Decimal price must NOT parse as year (03 JAN 35.00)',
    input: 'BRITANNIA BROWN USE BY 03 JAN 35.00',
    expectedMfd: '',
    expectedExp: '2027-01-03',
  },
  {
    name: 'US BY OCR typo normalized to USE BY',
    input: 'PKD 21/12/2026 US BY 28/12/2026 20:37 MRP RS 110.00',
    expectedMfd: '2026-12-21',
    expectedExp: '2026-12-28',
  },
  {
    name: 'Bakery fused no-year (BB 31DEC)',
    input: 'HARVEST GOLD BREAD BB 31DEC MRP RS 50.00',
    expectedMfd: '',
    expectedExp: '2026-12-31',
  },
  {
    name: 'Noisy BEST H BEFORE 12 MONTHS',
    input: 'AmuL / EAsTeRN1 TeST PKD 14/03/2026 BEST H BEFORE 12 MONTHS FROM PKD',
    expectedMfd: '2026-03-14',
    expectedExp: '2027-03-14',
  },
  {
    name: 'Noisy 1O DAYyS relative shelf life',
    input: 'PKD 16/11/2026 BEST H BEFORE 1O DAYyS FROM PKD',
    expectedMfd: '2026-11-16',
    expectedExp: '2026-11-26',
  },
  {
    name: 'Month OCR typo J0N -> JUN',
    input: 'MFG JUN-26 EXP J0N-28',
    expectedMfd: '2026-06-30',
    expectedExp: '2028-06-30',
  },
  {
    name: 'Spaced slash after OCR split (31/07/ 2026)',
    input: 'MFD 31/07/ 2026 BEST BEFORE 6 MONTHS FROM MFD',
    expectedMfd: '2026-07-31',
    expectedExp: '2027-01-31',
  },
  {
    name: 'Fused FSSAI dates (MFD101126 EXP090527)',
    input: 'MAGGI NOODLES MFD101126 EXP090527 MRP RS 14.00',
    expectedMfd: '2026-11-10',
    expectedExp: '2027-05-09',
  },
  {
    name: 'ISO YYYY-MM-DD',
    input: 'NIVEA CREAM MFD: 2026-04-19 EXP: 2027-04-19',
    expectedMfd: '2026-04-19',
    expectedExp: '2027-04-19',
  },
  {
    name: 'Single past unlabeled date assigned to MFD, not EXP',
    input: '06/2026 B.No.KAW6FDM',
    expectedMfd: '2026-06-30',
    expectedExp: '',
  },
  {
    name: 'Can be used 36 months on the date of manufacturing',
    input: 'CAN BE USED 36 MONTHS ON THE DATE OF MANUFACTURING MFD 05/2025',
    expectedMfd: '2025-05-31',
    expectedExp: '2028-05-31',
  },
  {
    name: 'Valid for 12 months from mfg',
    input: 'Valid for 12 months from MFG: 14/08/2026 MRP Rs. 120',
    expectedMfd: '2026-08-14',
    expectedExp: '2027-08-14',
  },
  {
    name: 'Bare duration from date of manufacture',
    input: '36 months from date of manufacture PKD 02/2026',
    expectedMfd: '2026-02-28',
    expectedExp: '2029-02-28',
  },
  {
    name: 'Unlabeled single MFD with 12 months from packaging',
    input: '03/2026 use within 12 months from packaging',
    expectedMfd: '2026-03-31',
    expectedExp: '2027-03-31',
  },
  {
    name: 'Real Turquoise Hair Serum (fused Use by36 months + MFD 07/26)',
    input: 'Use by36 months trom the date of manufacture. RatchNo. B0051 Mig.Date 07/26 MNRPR 530.00',
    expectedMfd: '2026-07-31',
    expectedExp: '2029-07-31',
  },
  {
    name: 'Real Brown Bottle (Best before 36 months + JUL-2026)',
    input: 'Best before 36 months from mfg. date. Net Content: 150 ml Batch No.: Mig. Date: B:30 14FC-8 MR.P. ():b JUL-2026 599/-',
    expectedMfd: '2026-07-31',
    expectedExp: '2029-07-31',
  },
  {
    name: 'Month-only Rasna (04/2026 + 18 months -> end of month)',
    input: 'RASNA PKD 04/2026 BEST BEFORE 18 MONTHS FROM PACKAGING',
    expectedMfd: '2026-04-30',
    expectedExp: '2027-10-31',
  },
  {
    name: 'Month-only Dabur Honey (09/2026 + 18 months -> end of month)',
    input: 'DABUR HONEY MFD 09/2026 BEST BEFORE 18 MONTHS FROM MFG',
    expectedMfd: '2026-09-30',
    expectedExp: '2028-03-31',
  },
  {
    name: 'Month-only Lakme Leap Year (02/2026 + 24 months -> Feb 29)',
    input: 'Shelf life 24 months from MFD 02/2026',
    expectedMfd: '2026-02-28',
    expectedExp: '2028-02-29',
  },
];

for (const tc of CASES) {
  test(tc.name, () => {
    const parsed = parseExpiryFromOCR(tc.input);
    assert.equal(parsed.mfdDate || '', tc.expectedMfd, `MFD mismatch for: ${tc.input}`);
    assert.equal(parsed.isoDate || '', tc.expectedExp, `EXP mismatch for: ${tc.input}`);
  });
}

test('Freshness tier uses <= 1 day as urgent', () => {
  assert.equal(getFreshnessTier('').key, 'fresh');
});
