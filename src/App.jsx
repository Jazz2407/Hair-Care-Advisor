import { useState, useEffect, useMemo, useCallback } from 'react';
import {
  Home,
  Refrigerator,
  ShoppingCart,
  Utensils,
  Volume2,
  VolumeX,
  Plus,
  Users,
  ArrowLeft,
} from 'lucide-react';
import {
  INITIAL_BARCODE_CACHE,
  INITIAL_INVENTORY,
  INITIAL_SHOPPING_LIST,
  INITIAL_STATS,
  matchIngredientKey,
} from './data/seedData';
import { addDaysToISO, getDaysRemaining } from './utils/dateParser';
import { inferCategory, inferEmoji } from './utils/vision';
import {
  formatMoney,
  getItemStatus,
  suggestMealsFromInventory,
} from './utils/freshmateHelpers';
import HomeView from './components/HomeView';
import ScannerView from './components/ScannerView';
import InventoryView from './components/InventoryView';
import ShopView from './components/ShopView';
import PlanView from './components/PlanView';
import HouseholdPanel from './components/HouseholdPanel';
import AddGroceriesModal from './components/AddGroceriesModal';

const STORAGE_KEY = 'freshbeep_state_v1';
const FRESHMATE_KEY = 'freshmate_web_state_v1';

function loadJSON(key) {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.localStorage.getItem(key);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

export default function App() {
  const initial = useMemo(() => loadJSON(STORAGE_KEY), []);
  const initialFM = useMemo(() => loadJSON(FRESHMATE_KEY), []);

  const [activeTab, setActiveTab] = useState('home'); // 'home' | 'kitchen' | 'shop' | 'plan' | 'scanner'
  const [onboarded, setOnboarded] = useState(initialFM?.onboarded ?? false);
  const [audioEnabled, setAudioEnabled] = useState(initial?.audioEnabled ?? true);
  const [items, setItems] = useState(initial?.items ?? INITIAL_INVENTORY);
  const [shoppingList, setShoppingList] = useState(initial?.shoppingList ?? INITIAL_SHOPPING_LIST);
  const [stats, setStats] = useState(initial?.stats ?? INITIAL_STATS);
  const [barcodeCache, setBarcodeCache] = useState(initial?.barcodeCache ?? INITIAL_BARCODE_CACHE);
  const [recentTape, setRecentTape] = useState([]);
  const [toasts, setToasts] = useState([]);

  // FreshMate state
  const [household, setHousehold] = useState(
    initialFM?.household ?? {
      name: 'My home',
      mode: 'personal',
      members: ['You'],
      inviteCode: 'FM-304',
      cookDuty: '',
    }
  );
  const [currency, setCurrency] = useState(initialFM?.currency ?? 'INR');
  const [plannedMeals, setPlannedMeals] = useState(initialFM?.plannedMeals ?? []);
  const [wasteLog, setWasteLog] = useState(initialFM?.wasteLog ?? []);
  const [expenses, setExpenses] = useState(initialFM?.expenses ?? []);
  const [surplusOffers, setSurplusOffers] = useState(
    initialFM?.surplusOffers ?? [
      {
        id: 'offer-demo-1',
        name: 'Unopened pasta',
        expiryDate: '2027-02-15',
        note: 'Free · Local community preview',
      },
    ]
  );

  // Modals
  const [addOpen, setAddOpen] = useState(false);
  const [householdOpen, setHouseholdOpen] = useState(false);

  useEffect(() => {
    window.scrollTo({ top: 0, behavior: 'instant' });
  }, [activeTab]);

  useEffect(() => {
    try {
      window.localStorage.setItem(
        STORAGE_KEY,
        JSON.stringify({ audioEnabled, items, shoppingList, stats, barcodeCache })
      );
    } catch {
      // Ignore quota errors
    }
  }, [audioEnabled, items, shoppingList, stats, barcodeCache]);

  useEffect(() => {
    try {
      window.localStorage.setItem(
        FRESHMATE_KEY,
        JSON.stringify({
          onboarded,
          household,
          currency,
          plannedMeals,
          wasteLog,
          expenses,
          surplusOffers,
        })
      );
    } catch {
      // Ignore quota errors
    }
  }, [onboarded, household, currency, plannedMeals, wasteLog, expenses, surplusOffers]);

  const notify = useCallback((message, tone = 'default', action = null) => {
    const id = `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    setToasts((prev) => [...prev.slice(-2), { id, message, tone, action }]);
    setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, action ? 5200 : 3400);
  }, []);

  const urgentCount = useMemo(
    () =>
      items.filter((item) => {
        const k = getItemStatus(item).key;
        return k === 'expired' || k === 'soon';
      }).length,
    [items]
  );

  const openShopCount = useMemo(
    () => shoppingList.filter((s) => !s.checked).length,
    [shoppingList]
  );

  const suggestions = useMemo(() => suggestMealsFromInventory(items), [items]);
  const todayMeal = plannedMeals[0] || suggestions[0]?.title || 'Plan today’s meal';

  const totalSpending = useMemo(
    () => expenses.reduce((sum, e) => sum + (Number(e.total) || 0), 0),
    [expenses]
  );

  const handleAddItem = useCallback(
    (newItem, silent = false) => {
      const created = {
        ...newItem,
        emoji: newItem.emoji || inferEmoji(newItem.name || ''),
        category: newItem.category || inferCategory(newItem.name || ''),
        key: newItem.key || matchIngredientKey(newItem.name || ''),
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
    notify(`Removed ${last.name} from kitchen`);
  }, [recentTape, notify]);

  const handleSaveBarcodeMemory = useCallback((code, meta) => {
    setBarcodeCache((prev) => ({ ...prev, [code]: meta }));
  }, []);

  const handleAddShopItem = useCallback(
    (name, zone = 'Pantry', reason = 'Restock', qty = '1 pack') => {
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
          qty,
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
        .map((item) => (item.id === id ? { ...item, qty: Math.max(0, (item.qty || 1) + delta) } : item))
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
    },
    [items, notify]
  );

  const handleConsumeItem = useCallback(
    (id) => {
      const target = items.find((i) => i.id === id);
      if (!target) return;
      const prevItems = items;
      setItems((prev) => prev.filter((i) => i.id !== id));
      setStats((prev) => ({
        ...prev,
        itemsRescued: prev.itemsRescued + Math.max(1, target.qty || 1),
      }));
      notify(`Marked ${target.name} used`, 'success', {
        label: 'Undo',
        onClick: () => setItems(prevItems),
      });
    },
    [items, notify]
  );

  const handleTossItem = useCallback(
    (id) => {
      const target = items.find((i) => i.id === id);
      if (!target) return;
      const prevItems = items;
      const prevWaste = wasteLog;
      const val = target.price ? Number(target.price) * Math.max(1, target.qty || 1) : null;
      setItems((prev) => prev.filter((i) => i.id !== id));
      setWasteLog((prev) => [
        { id: `w-${Date.now()}`, name: target.name, reason: 'Forgotten', value: val, at: new Date().toISOString() },
        ...prev,
      ]);
      notify(`Recorded disposal: ${target.name}`, 'warn', {
        label: 'Undo',
        onClick: () => {
          setItems(prevItems);
          setWasteLog(prevWaste);
        },
      });
    },
    [items, wasteLog, notify]
  );

  const handleToggleShopItem = useCallback((id) => {
    setShoppingList((prev) =>
      prev.map((s) => (s.id === id ? { ...s, checked: !s.checked } : s))
    );
  }, []);

  const handleRemoveShopItem = useCallback((id) => {
    setShoppingList((prev) => prev.filter((s) => s.id !== id));
  }, []);

  const handleMoveCheckedToKitchen = useCallback(() => {
    const checked = shoppingList.filter((s) => s.checked);
    if (checked.length === 0) return;
    const restocked = checked.map((s) => ({
      id: `inv-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      key: matchIngredientKey(s.name),
      name: s.name,
      brand: 'From shopping list',
      category: inferCategory(s.name),
      zone: s.zone || 'Pantry',
      emoji: inferEmoji(s.name),
      qty: 1,
      unit: s.qty || 'pack',
      expiryDate: '',
      dateType: 'unknown',
      opened: false,
      openedDays: 3,
      price: null,
      barcode: '',
      storageTip: 'Moved from shopping list — confirm pack date.',
    }));
    setItems((prev) => [...restocked, ...prev]);
    setShoppingList((prev) => prev.filter((s) => !s.checked));
    setActiveTab('kitchen');
    notify(`Moved ${checked.length} item(s) to Kitchen with Date unknown`, 'success');
  }, [shoppingList, notify]);

  function finishOnboarding(mode) {
    setHousehold((h) => ({
      ...h,
      mode,
      members: mode === 'shared' ? ['You', 'Roommate'] : ['You'],
    }));
    setOnboarded(true);
  }

  // First-launch Welcome screen (FreshMate UX Review page 12)
  if (!onboarded) {
    return (
      <div className="fm-welcome-overlay">
        <div className="fm-welcome-card">
          <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
            <div className="fm-logo-ring" />
            <div>
              <h1 style={{ fontFamily: 'var(--font-display)', fontSize: '1.85rem', lineHeight: 1.1 }}>
                FreshMate
              </h1>
              <p className="fm-page-sub">A simpler kitchen for every household</p>
            </div>
          </div>

          <button className="fm-method-card primary" onClick={() => finishOnboarding('personal')}>
            <div>
              <strong style={{ fontSize: '1.04rem' }}>Start my kitchen</strong>
              <div className="fm-page-sub">Start tracking groceries on your own.</div>
            </div>
          </button>

          <button className="fm-method-card" onClick={() => finishOnboarding('shared')}>
            <div>
              <strong style={{ fontSize: '1.04rem' }}>Use a shared kitchen</strong>
              <div className="fm-page-sub">Set up a shared home with optional splits and cooking duties.</div>
            </div>
          </button>

          <p className="fm-page-sub" style={{ textAlign: 'center', marginTop: 4 }}>
            No address, sign-in, or payment details required.
          </p>
        </div>
      </div>
    );
  }

  const navItems = [
    { id: 'home', label: 'Home', icon: Home },
    { id: 'kitchen', label: 'Kitchen', icon: Refrigerator, badge: items.length, urgent: urgentCount > 0 },
    { id: 'shop', label: 'Shop', icon: ShoppingCart, badge: openShopCount || null },
    { id: 'plan', label: 'Plan', icon: Utensils },
  ];

  return (
    <div className="app-shell">
      {/* Desktop Sidebar */}
      <aside className="sidebar">
        <div className="brand">
          <div className="fm-logo-ring" />
          <div>
            <div className="brand-name">FreshMate</div>
            <div className="brand-sub">
              {household.name}
              {household.mode === 'shared' ? ' · Shared' : ''}
            </div>
          </div>
        </div>

        <button
          className="fm-add-cta"
          style={{ marginTop: 8, marginBottom: 14, padding: '12px 14px', fontSize: '0.92rem' }}
          onClick={() => setAddOpen(true)}
        >
          <Plus size={18} />
          Add groceries
        </button>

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
          <button
            className="fm-btn-secondary"
            style={{ width: '100%', justifyContent: 'space-between', marginBottom: 10 }}
            onClick={() => setHouseholdOpen(true)}
          >
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 7 }}>
              <Users size={15} /> Household menu
            </span>
            <span style={{ fontSize: '0.78rem', fontWeight: 700, color: 'var(--primary)' }}>
              {formatMoney(totalSpending, currency)}
            </span>
          </button>

          <button
            className={`audio-toggle ${audioEnabled ? 'on' : ''}`}
            onClick={() => setAudioEnabled((v) => !v)}
          >
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 7 }}>
              {audioEnabled ? <Volume2 size={15} /> : <VolumeX size={15} />}
              Scanner audio cues
            </span>
            <span style={{ fontSize: '0.72rem' }}>{audioEnabled ? 'ON' : 'OFF'}</span>
          </button>
        </div>
      </aside>

      {/* Mobile Top Header */}
      <header className="mobile-header">
        <div style={{ display: 'flex', alignItems: 'center', gap: 9 }}>
          <div className="fm-logo-ring" style={{ width: 32, height: 32, borderRadius: 9 }} />
          <span className="brand-name" style={{ fontSize: '1.16rem' }}>FreshMate</span>
        </div>
        <div style={{ display: 'inline-flex', gap: 6 }}>
          <button className="fm-btn-secondary" style={{ padding: '6px 10px', fontSize: '0.78rem' }} onClick={() => setHouseholdOpen(true)}>
            <Users size={14} /> Menu
          </button>
          <button
            className="icon-btn"
            onClick={() => setAudioEnabled((v) => !v)}
            aria-label="Toggle audio cues"
            style={audioEnabled ? { background: 'var(--primary-soft)', color: 'var(--primary)' } : undefined}
          >
            {audioEnabled ? <Volume2 size={16} /> : <VolumeX size={16} />}
          </button>
        </div>
      </header>

      {/* Main Content */}
      <main className="main-content">
        {activeTab === 'home' && (
          <HomeView
            items={items}
            household={household}
            currency={currency}
            todayMeal={todayMeal}
            hasPlannedMeal={plannedMeals.length > 0}
            onOpenAdd={() => setAddOpen(true)}
            onOpenKitchen={() => setActiveTab('kitchen')}
            onOpenKitchenSoon={() => setActiveTab('kitchen')}
            onOpenPlan={() => setActiveTab('plan')}
          />
        )}

        {activeTab === 'kitchen' && (
          <InventoryView
            items={items}
            onUpdateQty={handleUpdateQty}
            onToggleOpened={handleToggleOpened}
            onMoveToFreezer={handleMoveToFreezer}
            onUpdateZone={handleUpdateZone}
            onConsumeItem={handleConsumeItem}
            onTossItem={handleTossItem}
            onGoToScanner={() => setAddOpen(true)}
          />
        )}

        {activeTab === 'shop' && (
          <ShopView
            shoppingList={shoppingList}
            onToggleShopItem={handleToggleShopItem}
            onAddShopItem={handleAddShopItem}
            onRemoveShopItem={handleRemoveShopItem}
            onMoveCheckedToKitchen={handleMoveCheckedToKitchen}
          />
        )}

        {activeTab === 'plan' && (
          <PlanView
            items={items}
            plannedMeals={plannedMeals}
            household={household}
            onAddPlannedMeal={(title) => {
              if (!plannedMeals.includes(title)) {
                setPlannedMeals((p) => [title, ...p]);
                notify(`Added "${title}" to today's meals`, 'success');
              }
            }}
            onRemovePlannedMeal={(title) => setPlannedMeals((p) => p.filter((x) => x !== title))}
            onAddShopItem={handleAddShopItem}
          />
        )}

        {activeTab === 'scanner' && (
          <div>
            <div style={{ marginBottom: 12 }}>
              <button className="fm-btn-secondary" onClick={() => setActiveTab('home')}>
                <ArrowLeft size={16} /> Back to Home
              </button>
            </div>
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
          </div>
        )}
      </main>

      {/* Mobile Bottom Nav — Four Persistent Tabs */}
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
              <span>{item.label}</span>
              {item.urgent && <span className="bottom-dot-badge" />}
            </button>
          );
        })}
      </nav>

      {/* Add Groceries Modal */}
      <AddGroceriesModal
        open={addOpen}
        onClose={() => setAddOpen(false)}
        onLaunchScanner={() => setActiveTab('scanner')}
        onSaveManual={handleAddItem}
        currency={currency}
      />

      {/* Household Menu Modal */}
      <HouseholdPanel
        open={householdOpen}
        onClose={() => setHouseholdOpen(false)}
        household={household}
        setHousehold={setHousehold}
        items={items}
        expenses={expenses}
        setExpenses={setExpenses}
        wasteLog={wasteLog}
        surplusOffers={surplusOffers}
        setSurplusOffers={setSurplusOffers}
        currency={currency}
        setCurrency={setCurrency}
        notify={notify}
      />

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
                  whiteSpace: 'nowrap',
                }}
              >
                {t.action.label}
              </button>
            )}
          </div>
        ))}
      </div>
    </div>
  );
}
