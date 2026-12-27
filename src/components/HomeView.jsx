import { ArrowRight, Plus, Utensils, AlertTriangle, CheckCircle2 } from 'lucide-react';
import { formatMoney, getItemStatus, sortByPriority } from '../utils/freshmateHelpers';

export default function HomeView({
  items,
  household,
  currency,
  todayMeal,
  hasPlannedMeal,
  onOpenAdd,
  onOpenKitchen,
  onOpenKitchenSoon,
  onOpenPlan,
}) {
  const prioritized = sortByPriority(items);
  const urgent = prioritized.filter((it) => {
    const k = getItemStatus(it).key;
    return k === 'expired' || k === 'soon';
  });

  return (
    <div className="fm-page">
      <div className="fm-page-head">
        <div>
          <h1 className="fm-page-title">FreshMate</h1>
          <p className="fm-page-sub">
            {household.name}
            {household.mode === 'shared' ? ` · Shared mode (${household.members.length} members)` : ''} · Saved on this device
          </p>
        </div>
      </div>

      {urgent.length > 0 ? (
        <button className="fm-urgent-banner" onClick={onOpenKitchenSoon}>
          <div>
            <div className="fm-urgent-title" style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
              <AlertTriangle size={18} />
              {urgent.length} {urgent.length === 1 ? 'item expiring soon' : 'items expiring soon'}
            </div>
            <div className="fm-urgent-sub">Review dates and status before cooking</div>
          </div>
          <ArrowRight size={20} color="#8a5a00" />
        </button>
      ) : (
        <div className="fm-calm-banner">
          <div className="fm-calm-title" style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
            <CheckCircle2 size={18} />
            All caught up
          </div>
          <div className="fm-calm-sub">
            {items.length > 0
              ? 'No items are expired or expiring in the next 3 days.'
              : 'Add your first grocery item to start tracking dates.'}
          </div>
        </div>
      )}

      <button id="home-add-groceries" className="fm-add-cta" onClick={onOpenAdd}>
        <Plus size={20} />
        Add groceries
      </button>

      <div className="fm-section-head">
        <h2 className="fm-section-title">Your kitchen</h2>
        <button className="fm-link-btn" onClick={onOpenKitchen}>
          See all ({items.length})
        </button>
      </div>

      {prioritized.length === 0 ? (
        <div className="fm-card" style={{ textAlign: 'center', padding: 28 }}>
          <h3 style={{ fontSize: '1.02rem', marginBottom: 6 }}>No groceries added yet</h3>
          <p className="fm-page-sub" style={{ marginBottom: 14 }}>
            Scan a pack date, enter a product code, or add items manually.
          </p>
          <button className="fm-btn-primary" onClick={onOpenAdd}>
            Add your first item
          </button>
        </div>
      ) : (
        <div className="fm-item-list">
          {prioritized.slice(0, 5).map((item) => {
            const status = getItemStatus(item);
            const swatchBg =
              status.key === 'expired'
                ? 'var(--urgent-bg)'
                : status.key === 'soon'
                  ? 'var(--soon-bg)'
                  : status.key === 'fresh'
                    ? 'var(--fresh-bg)'
                    : 'var(--bg-subtle)';
            return (
              <div key={item.id} className="fm-item-row">
                <div className="fm-item-swatch" style={{ background: swatchBg }}>
                  {item.emoji || '🛒'}
                </div>
                <div className="fm-item-main">
                  <div className="fm-item-top">
                    <span className="fm-item-name">{item.name}</span>
                    <span className={`fm-status-pill fm-status-${status.key}`}>
                      {status.label}
                    </span>
                  </div>
                  <div className="fm-item-meta">
                    {item.qty ?? 1} {item.unit || 'left'} · {status.summary}
                    {item.price ? ` · ${formatMoney(item.price, currency)}` : ''}
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}

      <button className="fm-cook-card" onClick={onOpenPlan}>
        <div>
          <div className="fm-eyebrow" style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
            <Utensils size={12} /> Cook today
          </div>
          <div className="fm-cook-title">{todayMeal}</div>
          <div className="fm-page-sub">
            {hasPlannedMeal ? 'Planned for today' : 'Suggested from recorded ingredients'}
          </div>
        </div>
        <ArrowRight size={19} color="#195b40" />
      </button>
    </div>
  );
}
