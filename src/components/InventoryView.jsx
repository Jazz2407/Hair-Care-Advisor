import { useMemo, useState } from 'react';
import {
  Search,
  CheckCircle2,
  Snowflake,
  Trash2,
  Lightbulb,
  Plus,
  Minus,
  ScanBarcode,
  Lock,
  LockOpen,
} from 'lucide-react';
import { ZONES } from '../data/seedData';
import { formatShortDate, getFreshnessTier } from '../utils/dateParser';

export default function InventoryView({
  items,
  onUpdateQty,
  onToggleOpened,
  onMoveToFreezer,
  onUpdateZone,
  onConsumeItem,
  onTossItem,
  onGoToScanner,
}) {
  const [zoneFilter, setZoneFilter] = useState('All');
  const [tierFilter, setTierFilter] = useState('all'); // 'all' | 'urgent' | 'soon' | 'fresh'
  const [query, setQuery] = useState('');
  const [sortBy, setSortBy] = useState('expiry'); // 'expiry' | 'name' | 'value'

  const counts = useMemo(() => {
    let urgent = 0;
    let soon = 0;
    let fresh = 0;
    for (const item of items) {
      const t = getFreshnessTier(item.expiryDate).key;
      if (t === 'urgent') urgent++;
      else if (t === 'soon') soon++;
      else fresh++;
    }
    return { total: items.length, urgent, soon, fresh };
  }, [items]);

  const filtered = useMemo(() => {
    return items
      .filter((item) => (zoneFilter === 'All' ? true : item.zone === zoneFilter))
      .filter((item) => (tierFilter === 'all' ? true : getFreshnessTier(item.expiryDate).key === tierFilter))
      .filter((item) => {
        if (!query.trim()) return true;
        const q = query.toLowerCase();
        return (
          item.name.toLowerCase().includes(q) ||
          (item.brand || '').toLowerCase().includes(q) ||
          item.zone.toLowerCase().includes(q)
        );
      })
      .sort((a, b) => {
        if (sortBy === 'name') return a.name.localeCompare(b.name);
        if (sortBy === 'value') return (b.price || 0) - (a.price || 0);
        return getFreshnessTier(a.expiryDate).days - getFreshnessTier(b.expiryDate).days;
      });
  }, [items, zoneFilter, tierFilter, query, sortBy]);

  return (
    <div>
      <header className="page-header">
        <div>
          <h1 className="page-title">Kitchen Inventory</h1>
          <p className="page-subtitle">
            Track items across Fridge, Freezer, Pantry, and Spice Rack. Mark packages as Opened to auto-adjust freshness estimates.
          </p>
        </div>
        <div className="header-actions">
          <button className="btn btn-primary" onClick={onGoToScanner}>
            <ScanBarcode size={16} />
            Scan Groceries
          </button>
        </div>
      </header>

      {/* Traffic-Light Summary Strip */}
      <div className="summary-strip">
        <div className="kpi-card">
          <div className="kpi-label">Total Stocked</div>
          <div className="kpi-value">{counts.total}</div>
          <div className="kpi-hint">Across 4 storage zones</div>
        </div>
        <div className="kpi-card">
          <div className="kpi-label">Urgent / Today</div>
          <div className="kpi-value urgent">{counts.urgent}</div>
          <div className="kpi-hint">0–1 days left</div>
        </div>
        <div className="kpi-card">
          <div className="kpi-label">Use Soon</div>
          <div className="kpi-value soon">{counts.soon}</div>
          <div className="kpi-hint">2–4 days left</div>
        </div>
        <div className="kpi-card">
          <div className="kpi-label">Fresh</div>
          <div className="kpi-value fresh">{counts.fresh}</div>
          <div className="kpi-hint">5+ days remaining</div>
        </div>
      </div>

      {/* Filters Toolbar */}
      <div className="toolbar">
        <div className="chip-row">
          {['All', ...ZONES].map((z) => (
            <button
              key={z}
              className={`chip ${zoneFilter === z ? 'active' : ''}`}
              onClick={() => setZoneFilter(z)}
            >
              {z}
            </button>
          ))}
        </div>

        <div className="toolbar-controls">
          <div className="search-wrap">
            <Search size={16} />
            <input
              className="input"
              placeholder="Search items or brands..."
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
          </div>
          <select
            className="select"
            style={{ width: 'auto' }}
            value={sortBy}
            onChange={(e) => setSortBy(e.target.value)}
          >
            <option value="expiry">Sort: Soonest expiry</option>
            <option value="name">Sort: Name (A–Z)</option>
            <option value="value">Sort: Highest value</option>
          </select>
        </div>
      </div>

      {/* Freshness chips */}
      <div className="chip-row" style={{ marginBottom: 18 }}>
        <button
          className={`chip ${tierFilter === 'all' ? 'active' : ''}`}
          onClick={() => setTierFilter('all')}
        >
          All Freshness
        </button>
        <button
          className={`chip ${tierFilter === 'urgent' ? 'active-urgent' : ''}`}
          onClick={() => setTierFilter(tierFilter === 'urgent' ? 'all' : 'urgent')}
        >
          <span className="status-dot" style={{ background: tierFilter === 'urgent' ? '#fff' : 'var(--urgent)' }} />
          Urgent ({counts.urgent})
        </button>
        <button
          className={`chip ${tierFilter === 'soon' ? 'active-soon' : ''}`}
          onClick={() => setTierFilter(tierFilter === 'soon' ? 'all' : 'soon')}
        >
          <span className="status-dot" style={{ background: tierFilter === 'soon' ? '#fff' : 'var(--soon)' }} />
          Use Soon ({counts.soon})
        </button>
        <button
          className={`chip ${tierFilter === 'fresh' ? 'active-fresh' : ''}`}
          onClick={() => setTierFilter(tierFilter === 'fresh' ? 'all' : 'fresh')}
        >
          <span className="status-dot" style={{ background: tierFilter === 'fresh' ? '#fff' : 'var(--fresh)' }} />
          Fresh ({counts.fresh})
        </button>
      </div>

      {filtered.length === 0 ? (
        <div className="card empty-state">
          <div style={{ fontSize: '2.1rem', marginBottom: 8 }}>🧺</div>
          <h3 style={{ fontWeight: 700, color: 'var(--ink)' }}>No matching items</h3>
          <p style={{ fontSize: '0.88rem', marginTop: 4 }}>
            Try clearing your filters or scan a new grocery item.
          </p>
        </div>
      ) : (
        <div className="inventory-grid">
          {filtered.map((item) => {
            const tier = getFreshnessTier(item.expiryDate);
            return (
              <article key={item.id} className="inv-card">
                <div className="inv-card-top">
                  <div className="inv-avatar">{item.emoji}</div>
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div className="inv-title">{item.name}</div>
                    <div className="inv-meta">
                      {item.brand || item.category} • {item.unit || '1 pack'} • ₹{item.price || 50}
                    </div>
                  </div>
                  <span className={`status-pill ${tier.key}`}>
                    <span className="status-dot" />
                    {tier.label}
                  </span>
                </div>

                <div className="inv-controls">
                  <div className="stepper" aria-label="Quantity stepper">
                    <button
                      onClick={() => onUpdateQty(item.id, -1)}
                      aria-label={`Decrease ${item.name} quantity`}
                    >
                      <Minus size={13} />
                    </button>
                    <span>{item.qty}</span>
                    <button
                      onClick={() => onUpdateQty(item.id, 1)}
                      aria-label={`Increase ${item.name} quantity`}
                    >
                      <Plus size={13} />
                    </button>
                  </div>

                  <button
                    className={`opened-toggle ${item.opened ? 'is-open' : ''}`}
                    onClick={() => onToggleOpened(item.id)}
                    title="Toggling Opened auto-adjusts remaining freshness"
                  >
                    {item.opened ? <LockOpen size={13} /> : <Lock size={13} />}
                    {item.opened ? 'Opened' : 'Sealed'}
                  </button>

                  <select
                    className="select"
                    style={{ width: 'auto', padding: '4px 28px 4px 8px', fontSize: '0.76rem' }}
                    value={item.zone}
                    onChange={(e) => onUpdateZone(item.id, e.target.value)}
                    aria-label="Storage zone"
                  >
                    {ZONES.map((z) => (
                      <option key={z} value={z}>
                        {z}
                      </option>
                    ))}
                  </select>
                </div>

                <div style={{ fontSize: '0.78rem', color: 'var(--ink-secondary)', display: 'flex', justifyContent: 'space-between' }}>
                  <span>Est. expiry: <strong>{formatShortDate(item.expiryDate)}</strong></span>
                  {item.barcode && <span className="mono" style={{ color: 'var(--ink-muted)' }}>#{item.barcode.slice(-6)}</span>}
                </div>

                {item.storageTip && (
                  <div className="inv-tip">
                    <Lightbulb size={14} style={{ flexShrink: 0, marginTop: 2, color: 'var(--primary)' }} />
                    <span>{item.storageTip}</span>
                  </div>
                )}

                <div className="inv-actions">
                  <button className="btn btn-soft btn-sm" onClick={() => onConsumeItem(item.id)}>
                    <CheckCircle2 size={14} />
                    Used
                  </button>
                  {item.zone !== 'Freezer' && (
                    <button
                      className="btn btn-secondary btn-sm"
                      onClick={() => onMoveToFreezer(item.id)}
                      title={item.qty > 1 ? 'Move 1 unit to Freezer (+30 days)' : 'Freeze to extend shelf life (+30 days)'}
                    >
                      <Snowflake size={14} />
                      {item.qty > 1 ? 'Split 1 to Freezer' : 'Freeze +30d'}
                    </button>
                  )}
                  <button
                    className="btn btn-danger-soft btn-sm"
                    style={{ marginLeft: 'auto' }}
                    onClick={() => onTossItem(item.id)}
                    aria-label={`Throw away ${item.name}`}
                  >
                    <Trash2 size={14} />
                    Toss
                  </button>
                </div>
              </article>
            );
          })}
        </div>
      )}
    </div>
  );
}
