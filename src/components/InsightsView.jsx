import { useState } from 'react';
import { Check, Plus, Trash2, RotateCcw, Database } from 'lucide-react';
import { ZONES } from '../data/seedData';

export default function InsightsView({
  stats,
  shoppingList,
  barcodeCache,
  onToggleShopItem,
  onAddShopItem,
  onRemoveShopItem,
  onMoveCheckedToInventory,
  onDeleteBarcodeMemory,
}) {
  const [newItemName, setNewItemName] = useState('');
  const [newItemZone, setNewItemZone] = useState('Fridge');

  const totalHandled = stats.itemsRescued + stats.itemsWasted;
  const rescueRate = totalHandled > 0 ? Math.round((stats.itemsRescued / totalHandled) * 100) : 100;
  const maxBar = Math.max(1, ...stats.weeklyHistory.map((w) => Math.max(w.saved, w.wasted)));
  const checkedCount = shoppingList.filter((s) => s.checked).length;
  const savedCodes = Object.entries(barcodeCache);

  const handleAdd = (e) => {
    e.preventDefault();
    if (!newItemName.trim()) return;
    onAddShopItem(newItemName.trim(), newItemZone, 'Added manually');
    setNewItemName('');
  };

  return (
    <div>
      <header className="page-header">
        <div>
          <h1 className="page-title">Insights &amp; Shopping List</h1>
          <p className="page-subtitle">
            See how much money you rescued from expiring groceries, restock checked items in one tap, and manage saved barcodes.
          </p>
        </div>
      </header>

      <div className="summary-strip">
        <div className="kpi-card">
          <div className="kpi-label">Saved This Month</div>
          <div className="kpi-value primary">₹{stats.savedValue.toLocaleString('en-IN')}</div>
          <div className="kpi-hint">Groceries rescued on time</div>
        </div>
        <div className="kpi-card">
          <div className="kpi-label">Rescue Rate</div>
          <div className="kpi-value fresh">{rescueRate}%</div>
          <div className="kpi-hint">{stats.itemsRescued} used vs {stats.itemsWasted} tossed</div>
        </div>
        <div className="kpi-card">
          <div className="kpi-label">Wasted Value</div>
          <div className="kpi-value urgent">₹{stats.wastedValue.toLocaleString('en-IN')}</div>
          <div className="kpi-hint">Down 66% since week 1</div>
        </div>
        <div className="kpi-card">
          <div className="kpi-label">Barcode Memory</div>
          <div className="kpi-value">{savedCodes.length}</div>
          <div className="kpi-hint">Remembered locally offline</div>
        </div>
      </div>

      <div className="insights-grid">
        {/* Left: Weekly Chart + Learned Barcodes */}
        <div style={{ display: 'flex', flexDirection: 'column', gap: 20 }}>
          <section className="card card-pad">
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 18, flexWrap: 'wrap', gap: 10 }}>
              <div>
                <h2 style={{ fontFamily: 'var(--font-display)', fontSize: '1.22rem', fontWeight: 600 }}>
                  Saved vs. Wasted (₹)
                </h2>
                <p style={{ fontSize: '0.8rem', color: 'var(--ink-secondary)' }}>
                  Weekly grocery rescue momentum
                </p>
              </div>
              <div style={{ display: 'flex', gap: 12, fontSize: '0.78rem', fontWeight: 600 }}>
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5, color: 'var(--primary)' }}>
                  <span style={{ width: 10, height: 10, borderRadius: 3, background: 'var(--primary)' }} /> Saved
                </span>
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5, color: 'var(--accent-warm)' }}>
                  <span style={{ width: 10, height: 10, borderRadius: 3, background: 'var(--accent-warm)' }} /> Wasted
                </span>
              </div>
            </div>

            <div style={{ width: '100%', overflowX: 'auto' }}>
              <svg viewBox="0 0 520 210" style={{ width: '100%', height: 'auto', display: 'block' }} role="img" aria-label="Bar chart of weekly saved versus wasted grocery value">
                {[0, 0.25, 0.5, 0.75, 1].map((frac) => {
                  const y = 165 - frac * 135;
                  return (
                    <g key={frac}>
                      <line x1="36" y1={y} x2="500" y2={y} stroke="rgba(24,33,29,0.08)" strokeDasharray="3 4" />
                      <text x="30" y={y + 4} textAnchor="end" fontSize="10" fill="#76847d">
                        ₹{Math.round(maxBar * frac)}
                      </text>
                    </g>
                  );
                })}

                {stats.weeklyHistory.map((wk, idx) => {
                  const groupX = 72 + idx * 108;
                  const savedH = Math.max(4, (wk.saved / maxBar) * 135);
                  const wastedH = Math.max(4, (wk.wasted / maxBar) * 135);
                  return (
                    <g key={wk.label}>
                      <rect
                        x={groupX}
                        y={165 - savedH}
                        width="28"
                        height={savedH}
                        rx="6"
                        fill="#145341"
                      />
                      <text x={groupX + 14} y={160 - savedH} textAnchor="middle" fontSize="10" fontWeight="600" fill="#145341">
                        ₹{wk.saved}
                      </text>

                      <rect
                        x={groupX + 34}
                        y={165 - wastedH}
                        width="28"
                        height={wastedH}
                        rx="6"
                        fill="#c9643a"
                      />
                      <text x={groupX + 48} y={160 - wastedH} textAnchor="middle" fontSize="10" fontWeight="600" fill="#9e4521">
                        ₹{wk.wasted}
                      </text>

                      <text x={groupX + 31} y="190" textAnchor="middle" fontSize="12" fontWeight="600" fill="#4e5c55">
                        {wk.label}
                      </text>
                    </g>
                  );
                })}
              </svg>
            </div>
          </section>

          {/* Local Barcode Cache */}
          <section className="card card-pad">
            <div style={{ display: 'flex', alignItems: 'center', gap: 9, marginBottom: 12 }}>
              <Database size={18} color="var(--primary)" />
              <div>
                <h3 style={{ fontSize: '1rem', fontWeight: 700 }}>Remembered Local Barcodes</h3>
                <p style={{ fontSize: '0.78rem', color: 'var(--ink-secondary)' }}>
                  Regional items saved once so scans work instantly even without Open Food Facts.
                </p>
              </div>
            </div>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 8, maxHeight: 230, overflowY: 'auto' }}>
              {savedCodes.map(([code, meta]) => (
                <div
                  key={code}
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    gap: 10,
                    padding: '9px 11px',
                    borderRadius: 10,
                    background: 'var(--bg)',
                  }}
                >
                  <span style={{ fontSize: '1.2rem' }}>{meta.emoji || '📦'}</span>
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div style={{ fontSize: '0.85rem', fontWeight: 600 }}>{meta.name}</div>
                    <div className="mono" style={{ fontSize: '0.72rem', color: 'var(--ink-muted)' }}>
                      {code} • {meta.zone}
                    </div>
                  </div>
                  <button
                    className="icon-btn"
                    onClick={() => onDeleteBarcodeMemory(code)}
                    title="Forget barcode"
                  >
                    <Trash2 size={14} />
                  </button>
                </div>
              ))}
            </div>
          </section>
        </div>

        {/* Right: Auto-Restock Shopping List */}
        <section className="card card-pad">
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 10, marginBottom: 14 }}>
            <div style={{ flex: 1, minWidth: 0 }}>
              <h2 style={{ fontFamily: 'var(--font-display)', fontSize: '1.22rem', fontWeight: 600 }}>
                Auto-Restock List
              </h2>
              <p style={{ fontSize: '0.8rem', color: 'var(--ink-secondary)' }}>
                Finished or tossed items go here in one tap.
              </p>
            </div>
            {checkedCount > 0 && (
              <button className="btn btn-primary btn-sm" style={{ flexShrink: 0 }} onClick={onMoveCheckedToInventory}>
                <RotateCcw size={14} />
                Restock {checkedCount}
              </button>
            )}
          </div>

          <form onSubmit={handleAdd} className="shop-add-form">
            <input
              className="input"
              placeholder="Add item..."
              value={newItemName}
              onChange={(e) => setNewItemName(e.target.value)}
            />
            <select
              className="select"
              style={{ width: 'auto' }}
              value={newItemZone}
              onChange={(e) => setNewItemZone(e.target.value)}
            >
              {ZONES.map((z) => (
                <option key={z} value={z}>
                  {z}
                </option>
              ))}
            </select>
            <button type="submit" className="btn btn-primary" aria-label="Add shopping item">
              <Plus size={16} />
            </button>
          </form>

          {shoppingList.length === 0 ? (
            <div className="empty-state" style={{ padding: '28px 10px' }}>
              <p style={{ fontSize: '0.86rem' }}>Your shopping list is empty.</p>
            </div>
          ) : (
            <div>
              {shoppingList.map((entry) => (
                <div key={entry.id} className="shop-item">
                  <button
                    className={`shop-check ${entry.checked ? 'checked' : ''}`}
                    onClick={() => onToggleShopItem(entry.id)}
                    aria-label={`Toggle ${entry.name}`}
                  >
                    {entry.checked && <Check size={13} strokeWidth={3} />}
                  </button>
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div
                      style={{
                        fontSize: '0.9rem',
                        fontWeight: 600,
                        textDecoration: entry.checked ? 'line-through' : 'none',
                        color: entry.checked ? 'var(--ink-muted)' : 'var(--ink)',
                      }}
                    >
                      {entry.name}
                    </div>
                    <div style={{ fontSize: '0.74rem', color: 'var(--ink-muted)' }}>
                      {entry.zone} • {entry.reason || entry.qty || 'Restock'}
                    </div>
                  </div>
                  <button
                    className="icon-btn"
                    onClick={() => onRemoveShopItem(entry.id)}
                    aria-label={`Remove ${entry.name}`}
                  >
                    <Trash2 size={14} />
                  </button>
                </div>
              ))}
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
