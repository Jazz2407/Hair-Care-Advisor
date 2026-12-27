import { useState } from 'react';
import { Plus, Trash2, CheckSquare, Square, ArrowRight } from 'lucide-react';

export default function ShopView({
  shoppingList,
  onToggleShopItem,
  onAddShopItem,
  onRemoveShopItem,
  onMoveCheckedToKitchen,
}) {
  const [name, setName] = useState('');
  const [qty, setQty] = useState('1 pack');
  const checkedCount = shoppingList.filter((s) => s.checked).length;

  function handleSubmit(e) {
    e.preventDefault();
    if (!name.trim()) return;
    onAddShopItem(name.trim(), 'Pantry', 'Shopping list', qty.trim() || '1');
    setName('');
    setQty('1 pack');
  }

  return (
    <div className="fm-page">
      <div className="fm-page-head">
        <div>
          <h1 className="fm-page-title">Shopping list</h1>
          <p className="fm-page-sub">Items to buy · Check off purchases to avoid duplicates</p>
        </div>
      </div>

      <form className="fm-card" onSubmit={handleSubmit} style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
        <input
          className="fm-input"
          style={{ flex: '2 1 180px' }}
          placeholder="Add item (e.g. Milk, Tomatoes)"
          value={name}
          onChange={(e) => setName(e.target.value)}
        />
        <input
          className="fm-input"
          style={{ flex: '1 1 110px' }}
          placeholder="Qty (e.g. 1 L)"
          value={qty}
          onChange={(e) => setQty(e.target.value)}
        />
        <button type="submit" className="fm-btn-primary">
          <Plus size={16} /> Add shopping item
        </button>
      </form>

      {shoppingList.length === 0 ? (
        <div className="fm-card" style={{ textAlign: 'center', padding: 28 }}>
          <p className="fm-page-sub">Your shopping list is empty. Add items above or from Plan.</p>
        </div>
      ) : (
        <div className="fm-item-list">
          {shoppingList.map((item) => (
            <div
              key={item.id}
              className="fm-item-row"
              style={
                item.checked
                  ? { background: 'var(--primary-soft)', borderColor: 'var(--fresh-border)' }
                  : undefined
              }
            >
              <button
                onClick={() => onToggleShopItem(item.id)}
                aria-label={`Mark ${item.name} ${item.checked ? 'unchecked' : 'checked'}`}
                style={{ color: 'var(--primary)', display: 'inline-flex' }}
              >
                {item.checked ? <CheckSquare size={20} /> : <Square size={20} />}
              </button>
              <div className="fm-item-main">
                <div
                  className="fm-item-name"
                  style={item.checked ? { textDecoration: 'line-through', color: 'var(--ink-secondary)' } : undefined}
                >
                  {item.name}
                </div>
                {item.reason && <div className="fm-item-meta">{item.reason}</div>}
              </div>
              <span style={{ fontWeight: 700, fontSize: '0.86rem', color: 'var(--ink-secondary)' }}>
                {item.qty}
              </span>
              <button
                onClick={() => onRemoveShopItem(item.id)}
                aria-label={`Remove ${item.name}`}
                style={{ color: 'var(--ink-muted)', padding: 4 }}
              >
                <Trash2 size={16} />
              </button>
            </div>
          ))}
        </div>
      )}

      {checkedCount > 0 && (
        <button className="fm-add-cta" onClick={onMoveCheckedToKitchen}>
          Move {checkedCount} checked {checkedCount === 1 ? 'item' : 'items'} to Kitchen
          <ArrowRight size={18} />
        </button>
      )}
    </div>
  );
}
