import { useState, useEffect, useMemo, useCallback } from 'react';
import {
  ScanBarcode,
  Refrigerator,
  ChefHat,
  Bell,
  BarChart3,
  Volume2,
  VolumeX,
  Plus,
} from 'lucide-react';
import {
  INITIAL_BARCODE_CACHE,
  INITIAL_INVENTORY,
  INITIAL_SHOPPING_LIST,
  INITIAL_STATS,
  matchIngredientKey,
} from './data/seedData';
import { addDaysToISO, getDaysRemaining, getFreshnessTier } from './utils/dateParser';
import { inferCategory, inferEmoji } from './utils/vision';
import ScannerView from './components/ScannerView';
import InventoryView from './components/InventoryView';
import RecipesView from './components/RecipesView';
import AlertsView from './components/AlertsView';
import InsightsView from './components/InsightsView';

const STORAGE_KEY = 'freshbeep_state_v1';

function loadState() {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

export default function App() {
  const initial = useMemo(() => loadState(), []);

  const [activeTab, setActiveTab] = useState('scanner');
  const [audioEnabled, setAudioEnabled] = useState(initial?.audioEnabled ?? true);

  useEffect(() => {
    window.scrollTo({ top: 0, behavior: 'instant' });
  }, [activeTab]);
  const [items, setItems] = useState(initial?.items ?? INITIAL_INVENTORY);
  const [shoppingList, setShoppingList] = useState(initial?.shoppingList ?? INITIAL_SHOPPING_LIST);
  const [stats, setStats] = useState(initial?.stats ?? INITIAL_STATS);
  const [barcodeCache, setBarcodeCache] = useState(initial?.barcodeCache ?? INITIAL_BARCODE_CACHE);
  const [recentTape, setRecentTape] = useState([]);
  const [toasts, setToasts] = useState([]);

  useEffect(() => {
    try {
      window.localStorage.setItem(
        STORAGE_KEY,
        JSON.stringify({ audioEnabled, items, shoppingList, stats, barcodeCache })
      );
    } catch {
      // Ignore storage quota errors
    }
  }, [audioEnabled, items, shoppingList, stats, barcodeCache]);

  const notify = useCallback((message, tone = 'default', action = null) => {
    const id = `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    setToasts((prev) => [...prev.slice(-2), { id, message, tone, action }]);
    setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, action ? 5200 : 3400);
  }, []);

  const urgentCount = useMemo(
    () => items.filter((item) => getFreshnessTier(item.expiryDate).days <= 1).length,
    [items]
  );

  const openShopCount = useMemo(
    () => shoppingList.filter((s) => !s.checked).length,
    [shoppingList]
  );

  const handleAddItem = useCallback(
    (newItem, silent = false) => {
      const created = {
        ...newItem,
        id: `inv-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      };
      setItems((prev) => [created, ...prev]);
      setRecentTape((prev) => [created, ...prev.slice(0, 9)]);
      if (!silent) {
        notify(`Added ${created.name} to ${created.zone}`, 'success');
      }
      return created.id;
    },
    [notify]
  );

  const handleUpdateItem = useCallback((id, patch) => {
    if (!id || !patch) return;
    setItems((prev) => prev.map((item) => (item.id === id ? { ...item, ...patch } : item)));
    setRecentTape((prev) => prev.map((item) => (item.id === id ? { ...item, ...patch } : item)));
  }, []);

  const handleUndoLast = useCallback(() => {
    if (recentTape.length === 0) return;
    const [last, ...rest] = recentTape;
    setRecentTape(rest);
    setItems((prev) => prev.filter((i) => i.id !== last.id));
    notify(`Removed ${last.name} from inventory`);
  }, [recentTape, notify]);

  const handleSaveBarcodeMemory = useCallback((code, meta) => {
    setBarcodeCache((prev) => ({ ...prev, [code]: meta }));
  }, []);

  const handleDeleteBarcodeMemory = useCallback(
    (code) => {
      setBarcodeCache((prev) => {
        const next = { ...prev };
        delete next[code];
        return next;
      });
      notify('Removed barcode from local memory');
    },
    [notify]
  );

  const handleAddShopItem = useCallback(
    (name, zone = 'Fridge', reason = 'Restock') => {
      const exists = shoppingList.some(
        (s) => s.name.toLowerCase() === name.toLowerCase() && !s.checked
      );
      if (exists) {
        notify(`"${name}" is already on your shopping list`, 'warn');
        return;
      }
      setShoppingList((prev) => [
        {
          id: `shop-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
          name,
          zone,
          qty: '1 pack',
          checked: false,
          reason,
        },
        ...prev,
      ]);
      notify(`Added "${name}" to shopping list`, 'success');
    },
    [shoppingList, notify]
  );

  const handleUpdateQty = useCallback((id, delta) => {
    setItems((prev) =>
      prev
        .map((item) => (item.id === id ? { ...item, qty: item.qty + delta } : item))
        .filter((item) => item.qty > 0)
    );
  }, []);

  const handleToggleOpened = useCallback(
    (id) => {
      setItems((prev) =>
        prev.map((item) => {
          if (item.id !== id) return item;
          const nextOpened = !item.opened;
          const daysLeft = getDaysRemaining(item.expiryDate);
          let nextExpiry = item.expiryDate;
          if (nextOpened) {
            const cap = item.openedDays || 3;
            if (daysLeft > cap) {
              nextExpiry = addDaysToISO('', cap);
              notify(`Marked opened — expiry adjusted to ${cap} days`, 'warn');
            } else {
              notify(`${item.name} marked Opened`);
            }
          } else {
            notify(`${item.name} marked Sealed`);
          }
          return { ...item, opened: nextOpened, expiryDate: nextExpiry };
        })
      );
    },
    [notify]
  );

  const handleUpdateZone = useCallback(
    (id, zone) => {
      setItems((prev) => prev.map((item) => (item.id === id ? { ...item, zone } : item)));
      notify(`Moved item to ${zone}`);
    },
    [notify]
  );

  const handleMoveToFreezer = useCallback(
    (id) => {
      const target = items.find((i) => i.id === id);
      if (!target) return;
      const extended = addDaysToISO(target.expiryDate, 30);
      if (target.qty > 1) {
        const frozenCopy = {
          ...target,
          id: `inv-${Date.now()}-frz`,
          qty: 1,
          zone: 'Freezer',
          expiryDate: extended,
          storageTip: 'Frozen split pack — thaw overnight in the fridge before cooking.',
        };
        setItems((prev) => [
          frozenCopy,
          ...prev.map((i) => (i.id === id ? { ...i, qty: i.qty - 1 } : i)),
        ]);
        notify(`Split 1 ${target.name} to Freezer (+30d)`, 'success');
      } else {
        setItems((prev) =>
          prev.map((i) =>
            i.id === id
              ? {
                  ...i,
                  zone: 'Freezer',
                  expiryDate: extended,
                  storageTip: 'Frozen to pause spoilage — use within ~30 days.',
                }
              : i
          )
        );
        notify(`Moved ${target.name} to Freezer (+30d)`, 'success');
      }
    },
    [items, notify]
  );

  const handleConsumeItem = useCallback(
    (id) => {
      const target = items.find((i) => i.id === id);
      if (!target) return;
      const val = (target.price || 55) * Math.max(1, target.qty || 1);
      setItems((prev) => prev.filter((i) => i.id !== id));
      setStats((prev) => ({
        ...prev,
        savedValue: prev.savedValue + val,
        itemsRescued: prev.itemsRescued + Math.max(1, target.qty || 1),
        weeklyHistory: prev.weeklyHistory.map((w, idx, arr) =>
          idx === arr.length - 1 ? { ...w, saved: w.saved + val } : w
        ),
      }));
      notify(`Used ${target.name} — saved ₹${val}!`, 'success', {
        label: 'Add to list',
        onClick: () => handleAddShopItem(target.name, target.zone, 'Finished — restock'),
      });
    },
    [items, notify, handleAddShopItem]
  );

  const handleTossItem = useCallback(
    (id) => {
      const target = items.find((i) => i.id === id);
      if (!target) return;
      const val = (target.price || 55) * Math.max(1, target.qty || 1);
      setItems((prev) => prev.filter((i) => i.id !== id));
      setStats((prev) => ({
        ...prev,
        wastedValue: prev.wastedValue + val,
        itemsWasted: prev.itemsWasted + Math.max(1, target.qty || 1),
        weeklyHistory: prev.weeklyHistory.map((w, idx, arr) =>
          idx === arr.length - 1 ? { ...w, wasted: w.wasted + val } : w
        ),
      }));
      notify(`Tossed ${target.name} (₹${val} wasted)`, 'warn', {
        label: 'Restock?',
        onClick: () => handleAddShopItem(target.name, target.zone, 'Replaced expired item'),
      });
    },
    [items, notify, handleAddShopItem]
  );

  const handleCookRecipe = useCallback(
    (recipe) => {
      const keysToDeduct = new Set(recipe.ingredients.map((i) => i.key));
      let rescuedCount = 0;
      const nextItems = [];
      for (const item of items) {
        if (item.key && keysToDeduct.has(item.key)) {
          keysToDeduct.delete(item.key);
          rescuedCount++;
          if (item.qty > 1) {
            nextItems.push({ ...item, qty: item.qty - 1 });
          }
        } else {
          nextItems.push(item);
        }
      }
      setItems(nextItems);

      const saved = recipe.estimatedValueSaved || 90;
      setStats((prev) => ({
        ...prev,
        savedValue: prev.savedValue + saved,
        itemsRescued: prev.itemsRescued + Math.max(1, rescuedCount),
        weeklyHistory: prev.weeklyHistory.map((w, idx, arr) =>
          idx === arr.length - 1 ? { ...w, saved: w.saved + saved } : w
        ),
      }));
      notify(`Cooked ${recipe.title}! Deducted ${rescuedCount} ingredients (+₹${saved} saved).`, 'success');
    },
    [items, notify]
  );

  const handleAddMissingToShop = useCallback(
    (recipe) => {
      recipe.missing.forEach((m) => {
        handleAddShopItem(m.label.replace(/\s*\(.+\)/, ''), 'Fridge', `For ${recipe.title}`);
      });
    },
    [handleAddShopItem]
  );

  const handleToggleShopItem = useCallback((id) => {
    setShoppingList((prev) =>
      prev.map((s) => (s.id === id ? { ...s, checked: !s.checked } : s))
    );
  }, []);

  const handleRemoveShopItem = useCallback((id) => {
    setShoppingList((prev) => prev.filter((s) => s.id !== id));
  }, []);

  const handleMoveCheckedToInventory = useCallback(() => {
    const checked = shoppingList.filter((s) => s.checked);
    if (checked.length === 0) return;
    const shelfDaysForZone = (zone) => {
      if (zone === 'Spice Rack') return 180;
      if (zone === 'Freezer') return 30;
      if (zone === 'Pantry') return 21;
      return 6;
    };
    const restocked = checked.map((s) => ({
      id: `inv-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      key: matchIngredientKey(s.name),
      name: s.name,
      brand: 'Restocked',
      category: inferCategory(s.name),
      zone: s.zone || 'Fridge',
      emoji: inferEmoji(s.name),
      qty: 1,
      unit: s.qty || '1 pack',
      expiryDate: addDaysToISO('', shelfDaysForZone(s.zone)),
      opened: false,
      openedDays: 3,
      price: 65,
      barcode: '',
      storageTip: 'Restocked from your shopping list — update expiry if needed.',
    }));
    setItems((prev) => [...restocked, ...prev]);
    setShoppingList((prev) => prev.filter((s) => !s.checked));
    notify(`Moved ${checked.length} restocked item${checked.length > 1 ? 's' : ''} into inventory!`, 'success');
  }, [shoppingList, notify]);

  const navItems = [
    { id: 'scanner', label: 'Checkout', shortLabel: 'Scan', icon: ScanBarcode },
    { id: 'inventory', label: 'Inventory', shortLabel: 'Fridge', icon: Refrigerator, badge: items.length },
    { id: 'recipes', label: 'Recipes', shortLabel: 'Cook', icon: ChefHat },
    { id: 'alerts', label: 'Alerts', shortLabel: 'Alerts', icon: Bell, badge: urgentCount || null, urgent: urgentCount > 0 },
    { id: 'insights', label: 'Insights & List', shortLabel: 'Insights', icon: BarChart3, badge: openShopCount || null },
  ];

  return (
    <div className="app-shell">
      {/* Desktop Sidebar */}
      <aside className="sidebar">
        <div className="brand">
          <div className="brand-mark">
            <ScanBarcode size={20} />
          </div>
          <div>
            <div className="brand-name">FreshBeep</div>
            <div className="brand-sub">Home Checkout Counter</div>
          </div>
        </div>

        <nav className="nav-list" aria-label="Main navigation">
          {navItems.map((item) => {
            const Icon = item.icon;
            return (
              <button
                key={item.id}
                id={`nav-${item.id}`}
                className={`nav-item ${activeTab === item.id ? 'active' : ''}`}
                onClick={() => setActiveTab(item.id)}
              >
                <Icon size={18} />
                <span>{item.label}</span>
                {item.badge ? (
                  <span className={`nav-badge ${item.urgent ? 'urgent' : ''}`}>
                    {item.badge}
                  </span>
                ) : null}
              </button>
            );
          })}
        </nav>

        <div className="sidebar-footer">
          <div className="savings-mini">
            <div className="savings-mini-label">Rescued this month</div>
            <div className="savings-mini-value">₹{stats.savedValue.toLocaleString('en-IN')}</div>
            <div className="savings-mini-meta">{stats.itemsRescued} groceries used on time</div>
          </div>

          <button
            className={`audio-toggle ${audioEnabled ? 'on' : ''}`}
            onClick={() => setAudioEnabled((v) => !v)}
          >
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 7 }}>
              {audioEnabled ? <Volume2 size={15} /> : <VolumeX size={15} />}
              Checkout Beeps &amp; Voice
            </span>
            <span style={{ fontSize: '0.72rem' }}>{audioEnabled ? 'ON' : 'OFF'}</span>
          </button>
        </div>
      </aside>

      {/* Mobile Top Header */}
      <header className="mobile-header">
        <div style={{ display: 'flex', alignItems: 'center', gap: 9 }}>
          <div className="brand-mark" style={{ width: 32, height: 32, borderRadius: 9 }}>
            <ScanBarcode size={17} />
          </div>
          <span className="brand-name" style={{ fontSize: '1.16rem' }}>FreshBeep</span>
        </div>
        <button
          className={`icon-btn`}
          onClick={() => setAudioEnabled((v) => !v)}
          aria-label="Toggle checkout audio cues"
          style={audioEnabled ? { background: 'var(--primary-soft)', color: 'var(--primary)' } : undefined}
        >
          {audioEnabled ? <Volume2 size={16} /> : <VolumeX size={16} />}
        </button>
      </header>

      {/* Main Content */}
      <main className="main-content">
        {activeTab === 'scanner' && (
          <ScannerView
            audioEnabled={audioEnabled}
            barcodeCache={barcodeCache}
            onSaveBarcodeMemory={handleSaveBarcodeMemory}
            onAddItem={handleAddItem}
            onUpdateItem={handleUpdateItem}
            onUndoLast={handleUndoLast}
            recentTape={recentTape}
            notify={notify}
          />
        )}

        {activeTab === 'inventory' && (
          <InventoryView
            items={items}
            onUpdateQty={handleUpdateQty}
            onToggleOpened={handleToggleOpened}
            onMoveToFreezer={handleMoveToFreezer}
            onUpdateZone={handleUpdateZone}
            onConsumeItem={handleConsumeItem}
            onTossItem={handleTossItem}
            onGoToScanner={() => setActiveTab('scanner')}
          />
        )}

        {activeTab === 'recipes' && (
          <RecipesView
            items={items}
            onCookRecipe={handleCookRecipe}
            onAddMissingToShop={handleAddMissingToShop}
          />
        )}

        {activeTab === 'alerts' && (
          <AlertsView
            items={items}
            onConsumeItem={handleConsumeItem}
            onMoveToFreezer={handleMoveToFreezer}
            onTossItem={handleTossItem}
            onGoToRecipes={() => setActiveTab('recipes')}
            notify={notify}
          />
        )}

        {activeTab === 'insights' && (
          <InsightsView
            stats={stats}
            shoppingList={shoppingList}
            barcodeCache={barcodeCache}
            onToggleShopItem={handleToggleShopItem}
            onAddShopItem={handleAddShopItem}
            onRemoveShopItem={handleRemoveShopItem}
            onMoveCheckedToInventory={handleMoveCheckedToInventory}
            onDeleteBarcodeMemory={handleDeleteBarcodeMemory}
          />
        )}
      </main>

      {/* Mobile Bottom Nav */}
      <nav className="bottom-nav" aria-label="Mobile navigation">
        {navItems.map((item) => {
          const Icon = item.icon;
          return (
            <button
              key={item.id}
              className={`bottom-nav-item ${activeTab === item.id ? 'active' : ''}`}
              onClick={() => setActiveTab(item.id)}
            >
              <Icon size={19} />
              <span>{item.shortLabel}</span>
              {item.urgent && <span className="bottom-dot-badge" />}
            </button>
          );
        })}
      </nav>

      {/* Toast Notifications */}
      <div className="toast-stack" aria-live="polite">
        {toasts.map((t) => (
          <div key={t.id} className={`toast ${t.tone}`}>
            <span style={{ flex: 1 }}>{t.message}</span>
            {t.action && (
              <button
                onClick={() => {
                  t.action.onClick();
                  setToasts((prev) => prev.filter((x) => x.id !== t.id));
                }}
                style={{
                  background: 'rgba(255,255,255,0.2)',
                  color: '#fff',
                  padding: '4px 9px',
                  borderRadius: 7,
                  fontSize: '0.76rem',
                  fontWeight: 700,
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: 4,
                  whiteSpace: 'nowrap',
                }}
              >
                <Plus size={12} />
                {t.action.label}
              </button>
            )}
          </div>
        ))}
      </div>
    </div>
  );
}
