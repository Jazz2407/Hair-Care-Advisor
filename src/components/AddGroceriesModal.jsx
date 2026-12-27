import { useState } from 'react';
import { X, ScanLine, QrCode, Edit3 } from 'lucide-react';
import { addDaysToISO, addMonthsToISO } from '../utils/dateParser';
import { DATE_TYPES, CURRENCIES } from '../utils/freshmateHelpers';

const ZONES = ['Fridge', 'Freezer', 'Pantry', 'Spice Rack'];

export default function AddGroceriesModal({ open, onClose, onLaunchScanner, onSaveManual, currency }) {
  const [step, setStep] = useState('choose'); // choose | code | manual
  const [name, setName] = useState('');
  const [qty, setQty] = useState('1');
  const [unit, setUnit] = useState('pack');
  const [zone, setZone] = useState('Fridge');
  const [dateType, setDateType] = useState('best_before');
  const [expiryDate, setExpiryDate] = useState('');
  const [mfdDate, setMfdDate] = useState('');
  const [price, setPrice] = useState('');
  const [barcode, setBarcode] = useState('');

  if (!open) return null;

  const currencyCfg = CURRENCIES.find((c) => c.code === currency) || CURRENCIES[0];

  function resetAndClose() {
    setStep('choose');
    setName('');
    setQty('1');
    setUnit('pack');
    setZone('Fridge');
    setDateType('best_before');
    setExpiryDate('');
    setMfdDate('');
    setPrice('');
    setBarcode('');
    onClose();
  }

  function handleSave(e) {
    e.preventDefault();
    const finalDateType = expiryDate ? dateType : mfdDate ? 'mfd_only' : 'unknown';
    onSaveManual({
      name: name.trim() || 'Grocery item',
      qty: Math.max(0.1, Number(qty) || 1),
      unit: unit.trim() || 'pack',
      zone,
      dateType: finalDateType,
      expiryDate: finalDateType === 'unknown' || finalDateType === 'mfd_only' ? '' : expiryDate,
      mfdDate,
      price: Number(price) > 0 ? Number(price) : null,
      barcode: barcode.trim(),
      opened: false,
      openedDays: 3,
      storageTip: 'Added manually via FreshMate review form.',
    });
    resetAndClose();
  }

  return (
    <div className="fm-modal-backdrop" onClick={resetAndClose}>
      <div className="fm-modal" onClick={(e) => e.stopPropagation()}>
        <div className="fm-section-head" style={{ marginBottom: 14 }}>
          <div>
            <h2 style={{ fontFamily: 'var(--font-display)', fontSize: '1.35rem' }}>
              {step === 'choose' ? 'Add groceries' : step === 'code' ? 'Scan product code' : 'Review item'}
            </h2>
            <p className="fm-page-sub">
              {step === 'choose'
                ? 'Select a capture method'
                : step === 'code'
                  ? 'Barcode or compatible 2D code'
                  : 'Check details before saving'}
            </p>
          </div>
          <div style={{ display: 'inline-flex', gap: 8 }}>
            {step !== 'choose' && (
              <button className="fm-btn-secondary" onClick={() => setStep('choose')}>Back</button>
            )}
            <button className="icon-btn" onClick={resetAndClose} aria-label="Close add groceries">
              <X size={18} />
            </button>
          </div>
        </div>

        {step === 'choose' && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
            <button
              className="fm-method-card primary"
              onClick={() => {
                resetAndClose();
                onLaunchScanner();
              }}
            >
              <ScanLine size={22} color="#237a57" />
              <div>
                <strong style={{ fontSize: '1rem' }}>Scan receipt / pack date</strong>
                <div className="fm-page-sub">
                  Open live camera or upload a photo to extract MFD, Use by, and Best before dates
                </div>
              </div>
            </button>

            <button className="fm-method-card" onClick={() => setStep('code')}>
              <QrCode size={22} color="#237a57" />
              <div>
                <strong style={{ fontSize: '1rem' }}>Enter product code</strong>
                <div className="fm-page-sub">
                  Barcode or compatible 2D code — never assumes a standard barcode contains expiry
                </div>
              </div>
            </button>

            <button className="fm-method-card" onClick={() => setStep('manual')}>
              <Edit3 size={22} color="#237a57" />
              <div>
                <strong style={{ fontSize: '1rem' }}>Enter manually</strong>
                <div className="fm-page-sub">Works without a scan or camera permission</div>
              </div>
            </button>

            <p className="fm-page-sub" style={{ textAlign: 'center', marginTop: 4 }}>
              Camera permission is requested only when needed.
            </p>
          </div>
        )}

        {step === 'code' && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
            <div className="fm-card-amber" style={{ fontSize: '0.85rem', color: 'var(--soon)' }}>
              Standard EAN/UPC barcodes do not include expiry dates. Enter the code and confirm the printed date next.
            </div>
            <div>
              <label className="fm-label">Barcode / 2D code</label>
              <input
                className="fm-input"
                placeholder="e.g. 8901262010016"
                value={barcode}
                onChange={(e) => setBarcode(e.target.value)}
              />
            </div>
            <button className="fm-btn-primary" onClick={() => setStep('manual')}>
              Continue to review
            </button>
          </div>
        )}

        {step === 'manual' && (
          <form onSubmit={handleSave} style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
            <div>
              <label className="fm-label">Product</label>
              <input
                className="fm-input"
                placeholder="e.g. Milk"
                value={name}
                onChange={(e) => setName(e.target.value)}
                required
              />
            </div>

            <div className="fm-grid-2">
              <div>
                <label className="fm-label">Quantity</label>
                <input
                  className="fm-input"
                  type="number"
                  step="0.1"
                  value={qty}
                  onChange={(e) => setQty(e.target.value)}
                />
              </div>
              <div>
                <label className="fm-label">Unit</label>
                <input
                  className="fm-input"
                  placeholder="litre, pcs, pack"
                  value={unit}
                  onChange={(e) => setUnit(e.target.value)}
                />
              </div>
            </div>

            <div>
              <label className="fm-label">Date type</label>
              <div className="fm-pill-row">
                {DATE_TYPES.map((dt) => (
                  <button
                    type="button"
                    key={dt.key}
                    className={`fm-pill ${dateType === dt.key ? 'active' : ''}`}
                    onClick={() => {
                      setDateType(dt.key);
                      if (dt.key === 'unknown') setExpiryDate('');
                    }}
                  >
                    {dt.label}
                  </button>
                ))}
              </div>
            </div>

            {dateType !== 'unknown' && dateType !== 'mfd_only' && (
              <div>
                <label className="fm-label">Date on pack</label>
                <input
                  className="fm-input"
                  type="date"
                  value={expiryDate}
                  onChange={(e) => setExpiryDate(e.target.value)}
                />
                <div className="fm-pill-row" style={{ marginTop: 8 }}>
                  {[
                    { label: '+3d', fn: () => addDaysToISO('', 3) },
                    { label: '+7d', fn: () => addDaysToISO('', 7) },
                    { label: '+1m', fn: () => addMonthsToISO(new Date().toISOString().slice(0, 10), 1) },
                    { label: '+6m', fn: () => addMonthsToISO(mfdDate || new Date().toISOString().slice(0, 10), 6) },
                    { label: '+1y', fn: () => addMonthsToISO(mfdDate || new Date().toISOString().slice(0, 10), 12) },
                    { label: '+3y', fn: () => addMonthsToISO(mfdDate || new Date().toISOString().slice(0, 10), 36) },
                  ].map((b) => (
                    <button
                      type="button"
                      key={b.label}
                      className="fm-btn-secondary"
                      style={{ padding: '5px 10px', fontSize: '0.78rem' }}
                      onClick={() => setExpiryDate(b.fn())}
                    >
                      {b.label}
                    </button>
                  ))}
                </div>
              </div>
            )}

            <div>
              <label className="fm-label">MFD date (optional)</label>
              <input
                className="fm-input"
                type="date"
                value={mfdDate}
                onChange={(e) => setMfdDate(e.target.value)}
              />
            </div>

            <div>
              <label className="fm-label">Storage location</label>
              <div className="fm-pill-row">
                {ZONES.map((z) => (
                  <button
                    type="button"
                    key={z}
                    className={`fm-pill ${zone === z ? 'active' : ''}`}
                    onClick={() => setZone(z)}
                  >
                    {z}
                  </button>
                ))}
              </div>
            </div>

            <div>
              <label className="fm-label">Price (optional, {currencyCfg.code})</label>
              <input
                className="fm-input"
                type="number"
                step="0.01"
                placeholder={`e.g. ${currencyCfg.symbol}60`}
                value={price}
                onChange={(e) => setPrice(e.target.value)}
              />
            </div>

            <button type="submit" className="fm-add-cta" style={{ marginTop: 6 }}>
              Save to kitchen
            </button>
          </form>
        )}
      </div>
    </div>
  );
}
