import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Alert,
  FlatList,
  Modal,
  NativeModules,
  Platform,
  Pressable,
  ScrollView,
  StatusBar as RNStatusBar,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import * as Haptics from 'expo-haptics';
import * as Speech from 'expo-speech';
import * as Notifications from 'expo-notifications';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { StatusBar } from 'expo-status-bar';
import { COLORS, RADII } from './src/theme.js';
import { addMonthsToISO, formatFriendlyDate } from './src/utils/dateParser.js';
import { computeReminderTimestamp } from './src/utils/zeroTapController.js';
import {
  DATE_TYPES,
  WASTE_REASONS,
  filterKitchenItems,
  formatMoney,
  getItemStatus,
  sortByPriority,
  suggestMealsFromInventory,
} from './src/utils/kitchenHelpers.js';
import CaptureModal from './src/components/CaptureModal.js';
import HouseholdModal from './src/components/HouseholdModal.js';

const STORAGE_KEY = 'freshbeep_mobile_inventory_v1';
const SETTINGS_KEY = 'freshbeep_mobile_ocr_settings_v1';
const STATE_KEY = 'freshmate_app_state_v1';
const ZONES = ['Fridge', 'Freezer', 'Pantry', 'Spice Rack'];
const FILTER_PILLS = [
  { key: 'all', label: 'All items' },
  { key: 'soon', label: 'Expiring soon' },
  { key: 'Fridge', label: 'Fridge' },
  { key: 'Pantry', label: 'Pantry' },
  { key: 'Freezer', label: 'Freezer' },
  { key: 'unknown', label: 'Date unknown' },
];

const HAS_NATIVE_MLKIT = Boolean(NativeModules?.TextRecognition);
let mlKitModule = null;
async function getMLKit() {
  if (!HAS_NATIVE_MLKIT) return null;
  if (!mlKitModule) {
    const mod = await import('@react-native-ml-kit/text-recognition');
    mlKitModule = mod?.default || mod;
  }
  return mlKitModule;
}

Notifications.setNotificationHandler({
  handleNotification: async () => ({
    shouldShowAlert: true,
    shouldPlaySound: true,
    shouldSetBadge: false,
  }),
});

export default function App() {
  const [hydrated, setHydrated] = useState(false);
  const [onboarded, setOnboarded] = useState(false);
  const [tab, setTab] = useState('home'); // 'home' | 'kitchen' | 'shop' | 'plan'
  const [items, setItems] = useState([]);
  const [shopList, setShopList] = useState([
    { id: 'sh-1', name: 'Milk', qty: '1 litre', checked: false },
    { id: 'sh-2', name: 'Bread', qty: '1 loaf', checked: false },
  ]);
  const [plannedMeals, setPlannedMeals] = useState([]);
  const [wasteLog, setWasteLog] = useState([]);
  const [expenses, setExpenses] = useState([]);
  const [surplusOffers, setSurplusOffers] = useState([
    {
      id: 'offer-demo-1',
      name: 'Unopened pasta',
      expiryDate: '2027-02-15',
      note: 'Local community preview',
    },
  ]);
  const [household, setHousehold] = useState({
    name: 'My home',
    mode: 'personal',
    members: ['You'],
    inviteCode: 'FM-304',
    cookDuty: '',
  });
  const [currency, setCurrency] = useState('INR');
  const [settings, setSettings] = useState({ customEndpoint: '', ocrSpaceKey: '' });

  // Kitchen filter & search
  const [filterKey, setFilterKey] = useState('all');
  const [searchQuery, setSearchQuery] = useState('');

  // Shop quick add
  const [shopName, setShopName] = useState('');
  const [shopQty, setShopQty] = useState('');

  // Modals
  const [captureOpen, setCaptureOpen] = useState(false);
  const [householdOpen, setHouseholdOpen] = useState(false);
  const [selectedItem, setSelectedItem] = useState(null);
  const [showDisposePicker, setShowDisposePicker] = useState(false);

  // Detail modal edit state
  const [editName, setEditName] = useState('');
  const [editQty, setEditQty] = useState('1');
  const [editZone, setEditZone] = useState('Fridge');
  const [editDateType, setEditDateType] = useState('best_before');
  const [editExpiry, setEditExpiry] = useState('');

  // Undo toast
  const [undoAction, setUndoAction] = useState(null);
  const undoTimerRef = useRef(null);

  useEffect(() => {
    Promise.all([
      AsyncStorage.getItem(STORAGE_KEY),
      AsyncStorage.getItem(SETTINGS_KEY),
      AsyncStorage.getItem(STATE_KEY),
    ])
      .then(([rawItems, rawSettings, rawState]) => {
        if (rawItems) setItems(JSON.parse(rawItems));
        if (rawSettings) setSettings(JSON.parse(rawSettings));
        if (rawState) {
          const st = JSON.parse(rawState);
          if (typeof st.onboarded === 'boolean') setOnboarded(st.onboarded);
          if (Array.isArray(st.shopList)) setShopList(st.shopList);
          if (Array.isArray(st.plannedMeals)) setPlannedMeals(st.plannedMeals);
          if (Array.isArray(st.wasteLog)) setWasteLog(st.wasteLog);
          if (Array.isArray(st.expenses)) setExpenses(st.expenses);
          if (Array.isArray(st.surplusOffers)) setSurplusOffers(st.surplusOffers);
          if (st.household) setHousehold(st.household);
          if (st.currency) setCurrency(st.currency);
        }
      })
      .catch(() => {})
      .finally(() => setHydrated(true));
  }, []);

  useEffect(() => {
    if (!hydrated) return;
    AsyncStorage.setItem(STORAGE_KEY, JSON.stringify(items)).catch(() => {});
  }, [items, hydrated]);

  useEffect(() => {
    if (!hydrated) return;
    AsyncStorage.setItem(SETTINGS_KEY, JSON.stringify(settings)).catch(() => {});
  }, [settings, hydrated]);

  useEffect(() => {
    if (!hydrated) return;
    AsyncStorage.setItem(
      STATE_KEY,
      JSON.stringify({
        onboarded,
        shopList,
        plannedMeals,
        wasteLog,
        expenses,
        surplusOffers,
        household,
        currency,
      })
    ).catch(() => {});
  }, [onboarded, shopList, plannedMeals, wasteLog, expenses, surplusOffers, household, currency, hydrated]);

  const prioritized = useMemo(() => sortByPriority(items), [items]);
  const urgentItems = useMemo(
    () =>
      prioritized.filter((it) => {
        const key = getItemStatus(it).key;
        return key === 'expired' || key === 'soon';
      }),
    [prioritized]
  );
  const filteredKitchen = useMemo(
    () => filterKitchenItems(items, filterKey, searchQuery),
    [items, filterKey, searchQuery]
  );
  const mealSuggestions = useMemo(() => suggestMealsFromInventory(items), [items]);
  const todayMeal = plannedMeals[0] || mealSuggestions[0]?.title || 'Plan today’s meal';

  function showUndo(label, undoFn) {
    if (undoTimerRef.current) clearTimeout(undoTimerRef.current);
    setUndoAction({ label, undoFn });
    undoTimerRef.current = setTimeout(() => setUndoAction(null), 5000);
  }

  async function scheduleReminderFor(item) {
    const reminderAt = computeReminderTimestamp(item.expiryDate);
    if (!reminderAt) return;
    try {
      // Earn notification permission only when a real expiry reminder is created
      const { status } = await Notifications.requestPermissionsAsync();
      if (status !== 'granted') return;
      await Notifications.scheduleNotificationAsync({
        content: {
          title: `${item.name} expires soon`,
          body: `${item.dateType === 'use_by' ? 'Use by' : 'Best before'} ${formatFriendlyDate(item.expiryDate)} (${item.zone}).`,
        },
        trigger: new Date(reminderAt),
      });
    } catch {
      // Ignore in environments without notification permission
    }
  }

  function handleSaveNewItem(draft) {
    const nowIso = new Date().toISOString();
    const newItem = {
      id: `fm-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      name: draft.name,
      qty: draft.qty ?? 1,
      unit: draft.unit || 'pack',
      zone: draft.zone || 'Fridge',
      expiryDate: draft.expiryDate || '',
      mfdDate: draft.mfdDate || '',
      dateType: draft.dateType || (draft.expiryDate ? 'best_before' : 'unknown'),
      price: draft.price ?? null,
      barcode: draft.barcode || '',
      engine: draft.engine || 'Manual entry',
      rawText: draft.rawText || '',
      capturedAt: nowIso,
      history: [{ at: nowIso, note: `Added via ${draft.engine || 'manual entry'}` }],
    };

    setItems((prev) => [newItem, ...prev]);
    Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
    if (newItem.expiryDate) {
      Speech.speak(
        `${newItem.name} saved. ${newItem.dateType === 'use_by' ? 'Use by' : 'Best before'} ${formatFriendlyDate(newItem.expiryDate)}.`,
        { language: 'en-IN', rate: 1.0 }
      );
      scheduleReminderFor(newItem);
    }
  }

  function openDetail(item) {
    setSelectedItem(item);
    setEditName(item.name || '');
    setEditQty(String(item.qty ?? 1));
    setEditZone(item.zone || 'Fridge');
    setEditDateType(item.dateType || (item.expiryDate ? 'best_before' : 'unknown'));
    setEditExpiry(item.expiryDate || '');
    setShowDisposePicker(false);
  }

  function saveDetailEdits() {
    if (!selectedItem) return;
    const nowIso = new Date().toISOString();
    const nextQty = Math.max(0, Number(editQty) || 0);
    const updated = {
      ...selectedItem,
      name: editName.trim() || selectedItem.name,
      qty: nextQty,
      zone: editZone,
      dateType: editDateType,
      expiryDate: editDateType === 'unknown' || editDateType === 'mfd_only' ? '' : editExpiry.trim(),
      history: [
        { at: nowIso, note: 'Updated details' },
        ...(selectedItem.history || []).slice(0, 8),
      ],
    };
    setItems((prev) => prev.map((it) => (it.id === updated.id ? updated : it)));
    setSelectedItem(updated);
    Haptics.selectionAsync().catch(() => {});
    Alert.alert('Saved', 'Item updated.');
  }

  function adjustQty(itemId, delta) {
    const prevItems = items;
    const target = items.find((i) => i.id === itemId);
    if (!target) return;
    const nextQty = Math.max(0, Math.round(((Number(target.qty ?? 1)) + delta) * 10) / 10);
    if (nextQty <= 0) {
      markUsed(target);
      return;
    }
    setItems((prev) =>
      prev.map((it) =>
        it.id === itemId
          ? {
              ...it,
              qty: nextQty,
              history: [
                { at: new Date().toISOString(), note: `Quantity ${delta > 0 ? '+' : ''}${delta} → ${nextQty}` },
                ...(it.history || []).slice(0, 8),
              ],
            }
          : it
      )
    );
    Haptics.selectionAsync().catch(() => {});
    if (selectedItem?.id === itemId) setEditQty(String(nextQty));
    void prevItems;
  }

  function markUsed(item) {
    const prevItems = items;
    setItems((prev) => prev.filter((x) => x.id !== item.id));
    if (selectedItem?.id === item.id) setSelectedItem(null);
    Haptics.selectionAsync().catch(() => {});
    showUndo(`Marked "${item.name}" used`, () => setItems(prevItems));
  }

  function recordDisposal(item, reason) {
    const prevItems = items;
    const prevWaste = wasteLog;
    const wasteEntry = {
      id: `w-${Date.now()}`,
      name: item.name,
      reason,
      value: item.price ?? null,
      at: new Date().toISOString(),
    };
    setItems((prev) => prev.filter((x) => x.id !== item.id));
    setWasteLog((prev) => [wasteEntry, ...prev]);
    setSelectedItem(null);
    setShowDisposePicker(false);
    Haptics.selectionAsync().catch(() => {});
    showUndo(`Logged "${item.name}" as ${reason}`, () => {
      setItems(prevItems);
      setWasteLog(prevWaste);
    });
  }

  function deleteItem(item) {
    const prevItems = items;
    setItems((prev) => prev.filter((x) => x.id !== item.id));
    if (selectedItem?.id === item.id) setSelectedItem(null);
    showUndo(`Removed "${item.name}"`, () => setItems(prevItems));
  }

  function confirmClearAll() {
    Alert.alert(
      'Clear all kitchen items?',
      'This removes all saved groceries from this device.',
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Clear All',
          style: 'destructive',
          onPress: () => setItems([]),
        },
      ]
    );
  }

  function addShopItem(nameOverride = '', qtyOverride = '1 pack') {
    const clean = (nameOverride || shopName).trim();
    if (!clean) return;
    setShopList((prev) => [
      { id: `sh-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`, name: clean, qty: (qtyOverride || shopQty).trim() || '1', checked: false },
      ...prev,
    ]);
    if (!nameOverride) {
      setShopName('');
      setShopQty('');
    }
    Haptics.selectionAsync().catch(() => {});
  }

  function moveCheckedToKitchen() {
    const checked = shopList.filter((s) => s.checked);
    if (checked.length === 0) {
      Alert.alert('Nothing checked', 'Check off bought items first.');
      return;
    }
    const nowIso = new Date().toISOString();
    const additions = checked.map((s, idx) => ({
      id: `fm-${Date.now()}-${idx}`,
      name: s.name,
      qty: 1,
      unit: s.qty || 'pack',
      zone: 'Pantry',
      expiryDate: '',
      mfdDate: '',
      dateType: 'unknown',
      price: null,
      engine: 'Shopping list',
      capturedAt: nowIso,
      history: [{ at: nowIso, note: 'Moved from shopping list — add pack date' }],
    }));
    setItems((prev) => [...additions, ...prev]);
    setShopList((prev) => prev.filter((s) => !s.checked));
    setTab('kitchen');
    Alert.alert('Added to Kitchen', `${additions.length} item(s) moved with "Date unknown" so you can confirm dates.`);
  }

  function completeOnboarding(mode) {
    setHousehold((h) => ({
      ...h,
      mode,
      members: mode === 'shared' ? ['You', 'Roommate'] : ['You'],
    }));
    setOnboarded(true);
    Haptics.selectionAsync().catch(() => {});
  }

  function renderStatusPill(status) {
    const bg =
      status.key === 'expired'
        ? COLORS.redSoft
        : status.key === 'soon'
          ? COLORS.amberSoft
          : status.key === 'fresh'
            ? COLORS.greenSoft
            : COLORS.neutralSoft;
    const fg =
      status.key === 'expired'
        ? COLORS.red
        : status.key === 'soon'
          ? COLORS.amberText
          : status.key === 'fresh'
            ? COLORS.greenDark
            : COLORS.muted;
    return (
      <View style={[styles.statusPill, { backgroundColor: bg }]}>
        <Text style={[styles.statusPillText, { color: fg }]}>{status.label}</Text>
      </View>
    );
  }

  function renderItemCard(item, compact = false) {
    const status = getItemStatus(item);
    const swatch =
      status.key === 'expired'
        ? COLORS.redSoft
        : status.key === 'soon'
          ? COLORS.amberSoft
          : status.key === 'fresh'
            ? COLORS.greenSoft
            : COLORS.neutralSoft;
    return (
      <Pressable key={item.id} style={styles.itemCard} onPress={() => openDetail(item)}>
        <View style={[styles.itemSwatch, { backgroundColor: swatch }]} />
        <View style={{ flex: 1 }}>
          <View style={styles.rowBetween}>
            <Text style={styles.itemName} numberOfLines={1}>
              {item.name}
            </Text>
            {renderStatusPill(status)}
          </View>
          <Text style={styles.itemMeta}>
            {item.qty ?? 1} {item.unit || 'left'} · {status.summary}
          </Text>
          {!compact && (
            <View style={styles.itemFooter}>
              <Text style={styles.itemSub}>
                {item.zone}
                {item.price ? ` · ${formatMoney(item.price, currency)}` : ''}
              </Text>
              <View style={styles.qtyRow}>
                <Pressable style={styles.qtyBtn} onPress={() => adjustQty(item.id, -1)} hitSlop={6}>
                  <Text style={styles.qtyBtnText}>−</Text>
                </Pressable>
                <Pressable style={styles.qtyBtn} onPress={() => adjustQty(item.id, 1)} hitSlop={6}>
                  <Text style={styles.qtyBtnText}>+</Text>
                </Pressable>
              </View>
            </View>
          )}
        </View>
      </Pressable>
    );
  }

  const headerTopPad = Platform.OS === 'android' ? (RNStatusBar.currentHeight || 28) + 8 : 14;

  // First-launch Welcome screen (FreshMate UX Review page 12)
  if (hydrated && !onboarded) {
    return (
      <View style={[styles.root, { paddingTop: headerTopPad + 28, paddingHorizontal: 20 }]}>
        <StatusBar style="dark" />
        <View style={styles.brandMark}>
          <View style={styles.brandMarkInner} />
        </View>
        <Text style={styles.welcomeTitle}>FreshMate</Text>
        <Text style={styles.welcomeSub}>Choose how you want to use your kitchen</Text>

        <Pressable style={styles.welcomeCardPrimary} onPress={() => completeOnboarding('personal')}>
          <Text style={styles.welcomeCardTitle}>Start my kitchen</Text>
          <Text style={styles.welcomeCardBody}>Start tracking groceries on your own.</Text>
        </Pressable>

        <Pressable style={styles.welcomeCard} onPress={() => completeOnboarding('shared')}>
          <Text style={styles.welcomeCardTitle}>Use a shared kitchen</Text>
          <Text style={styles.welcomeCardBody}>
            Set up a shared home with optional splits and cooking duties.
          </Text>
        </Pressable>

        <Text style={styles.welcomeFootnote}>
          No address, sign-in, or payment details required. Notifications are requested only after your first expiry reminder.
        </Text>
      </View>
    );
  }

  return (
    <View style={styles.root}>
      <StatusBar style="dark" />

      {/* Persistent FreshMate Header */}
      <View style={[styles.header, { paddingTop: headerTopPad }]}>
        <View>
          <Text style={styles.brand}>FreshMate</Text>
          <Text style={styles.headerSub}>
            {household.name}
            {household.mode === 'shared' ? ' · Shared mode' : ''} · Saved on this device
          </Text>
        </View>
        <Pressable style={styles.menuBtn} onPress={() => setHouseholdOpen(true)}>
          <Text style={styles.menuBtnText}>Menu</Text>
        </Pressable>
      </View>

      {/* TAB 1: HOME (Page 5) */}
      {tab === 'home' && (
        <ScrollView style={styles.body} contentContainerStyle={{ paddingBottom: 24 }}>
          {urgentItems.length > 0 ? (
            <Pressable
              style={styles.urgentBanner}
              onPress={() => {
                setFilterKey('soon');
                setTab('kitchen');
              }}
            >
              <Text style={styles.urgentTitle}>
                {urgentItems.length} {urgentItems.length === 1 ? 'item needs' : 'items need'} review
              </Text>
              <Text style={styles.urgentSub}>Review dates and status before cooking →</Text>
            </Pressable>
          ) : (
            <View style={styles.calmBanner}>
              <Text style={styles.calmTitle}>All caught up</Text>
              <Text style={styles.calmSub}>
                {items.length > 0
                  ? 'No items are expired or expiring in the next 3 days.'
                  : 'Add your first grocery item to start tracking dates.'}
              </Text>
            </View>
          )}

          <Pressable style={styles.addPrimaryBtn} onPress={() => setCaptureOpen(true)}>
            <Text style={styles.addPrimaryBtnText}>+ Add groceries</Text>
          </Pressable>

          <View style={styles.sectionRow}>
            <Text style={styles.sectionTitle}>Your kitchen</Text>
            <Pressable onPress={() => setTab('kitchen')}>
              <Text style={styles.seeAll}>See all ({items.length})</Text>
            </Pressable>
          </View>

          {prioritized.length === 0 ? (
            <View style={styles.emptyCard}>
              <Text style={styles.emptyTitle}>No groceries added yet</Text>
              <Text style={styles.emptyBody}>
                Scan a pack date offline, enter a product code, or type items manually.
              </Text>
              <Pressable style={styles.emptyBtn} onPress={() => setCaptureOpen(true)}>
                <Text style={styles.emptyBtnText}>Add your first item</Text>
              </Pressable>
            </View>
          ) : (
            prioritized.slice(0, 4).map((it) => renderItemCard(it, true))
          )}

          <Pressable style={styles.cookCard} onPress={() => setTab('plan')}>
            <Text style={styles.cookLabel}>COOK TODAY</Text>
            <Text style={styles.cookTitle}>{todayMeal}</Text>
            <Text style={styles.cookSub}>
              {plannedMeals.length > 0 ? 'Planned for today' : 'Suggested from your kitchen →'}
            </Text>
          </Pressable>
        </ScrollView>
      )}

      {/* TAB 2: KITCHEN (Page 7) */}
      {tab === 'kitchen' && (
        <View style={styles.body}>
          <View style={styles.sectionRow}>
            <Text style={styles.pageTitle}>Kitchen</Text>
            <Text style={styles.headerSub}>{items.length} items in {household.name}</Text>
          </View>
          <TextInput
            style={styles.searchInput}
            placeholder="Search groceries"
            placeholderTextColor={COLORS.mutedLight}
            value={searchQuery}
            onChangeText={setSearchQuery}
          />
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            style={{ maxHeight: 44, marginVertical: 10 }}
            contentContainerStyle={{ gap: 8 }}
          >
            {FILTER_PILLS.map((pill) => (
              <Pressable
                key={pill.key}
                style={[styles.filterPill, filterKey === pill.key && styles.filterPillActive]}
                onPress={() => setFilterKey(pill.key)}
              >
                <Text
                  style={[
                    styles.filterPillText,
                    filterKey === pill.key && styles.filterPillTextActive,
                  ]}
                >
                  {pill.label}
                </Text>
              </Pressable>
            ))}
          </ScrollView>

          <FlatList
            data={filteredKitchen}
            keyExtractor={(item) => item.id}
            contentContainerStyle={{ paddingBottom: 24 }}
            ListEmptyComponent={
              <View style={styles.emptyCard}>
                <Text style={styles.emptyTitle}>No matching groceries</Text>
                <Text style={styles.emptyBody}>Try another filter or add a new item.</Text>
                <Pressable style={styles.emptyBtn} onPress={() => setCaptureOpen(true)}>
                  <Text style={styles.emptyBtnText}>+ Add groceries</Text>
                </Pressable>
              </View>
            }
            renderItem={({ item }) => renderItemCard(item, false)}
          />
        </View>
      )}

      {/* TAB 3: SHOP (Page 8) */}
      {tab === 'shop' && (
        <View style={styles.body}>
          <Text style={styles.pageTitle}>Shopping list</Text>
          <Text style={styles.headerSub}>Check off items as you shop to avoid duplicates.</Text>

          <View style={styles.shopAddRow}>
            <TextInput
              style={[styles.searchInput, { flex: 1.5, marginTop: 0 }]}
              placeholder="Item name"
              value={shopName}
              onChangeText={setShopName}
            />
            <TextInput
              style={[styles.searchInput, { flex: 0.8, marginTop: 0 }]}
              placeholder="Qty"
              value={shopQty}
              onChangeText={setShopQty}
            />
            <Pressable style={styles.smallAddBtn} onPress={() => addShopItem()}>
              <Text style={styles.smallAddBtnText}>Add</Text>
            </Pressable>
          </View>

          <FlatList
            data={shopList}
            keyExtractor={(s) => s.id}
            style={{ marginTop: 10 }}
            contentContainerStyle={{ paddingBottom: 24 }}
            ListEmptyComponent={
              <Text style={styles.emptyBody}>Your shopping list is clear.</Text>
            }
            renderItem={({ item }) => (
              <Pressable
                style={[styles.shopRow, item.checked && styles.shopRowChecked]}
                onPress={() =>
                  setShopList((prev) =>
                    prev.map((x) => (x.id === item.id ? { ...x, checked: !x.checked } : x))
                  )
                }
              >
                <Text style={styles.shopCheck}>{item.checked ? '☑' : '☐'}</Text>
                <Text style={[styles.shopTitle, item.checked && styles.shopTitleDone]}>
                  {item.name}
                </Text>
                <Text style={styles.shopQty}>{item.qty}</Text>
              </Pressable>
            )}
          />

          {shopList.some((s) => s.checked) && (
            <Pressable style={styles.addPrimaryBtn} onPress={moveCheckedToKitchen}>
              <Text style={styles.addPrimaryBtnText}>Move checked to Kitchen</Text>
            </Pressable>
          )}
        </View>
      )}

      {/* TAB 4: PLAN (Page 8) */}
      {tab === 'plan' && (
        <ScrollView style={styles.body} contentContainerStyle={{ paddingBottom: 24 }}>
          <Text style={styles.pageTitle}>Plan</Text>
          <Text style={styles.headerSub}>
            Ingredient-first ideas · Excludes expired Use by items
          </Text>

          {household.mode === 'shared' && (
            <View style={styles.dutyBanner}>
              <Text style={styles.dutyText}>
                Cooking duty today: {household.cookDuty || 'Optional (unassigned)'}
              </Text>
            </View>
          )}

          {plannedMeals.length > 0 && (
            <View style={styles.cookCard}>
              <Text style={styles.cookLabel}>PLANNED FOR TODAY</Text>
              {plannedMeals.map((m) => (
                <View key={m} style={styles.rowBetween}>
                  <Text style={styles.cookTitle}>{m}</Text>
                  <Pressable onPress={() => setPlannedMeals((p) => p.filter((x) => x !== m))}>
                    <Text style={styles.seeAll}>Remove</Text>
                  </Pressable>
                </View>
              ))}
            </View>
          )}

          <Text style={[styles.sectionTitle, { marginTop: 14 }]}>Suggested meals</Text>
          {mealSuggestions.map((meal) => (
            <View
              key={meal.id}
              style={[styles.mealCard, meal.canCookNow && styles.mealCardReady]}
            >
              <View style={styles.rowBetween}>
                <Text style={styles.itemName}>{meal.title}</Text>
                {meal.usesExpiringSoon && (
                  <View style={[styles.statusPill, { backgroundColor: COLORS.amberSoft }]}>
                    <Text style={[styles.statusPillText, { color: COLORS.amberText }]}>
                      Uses soon
                    </Text>
                  </View>
                )}
              </View>
              <Text style={styles.mealHave}>
                Have: {meal.have.length ? meal.have.join(', ') : 'none yet'}
              </Text>
              {meal.missing.length > 0 && (
                <Text style={styles.mealMissing}>Check / buy: {meal.missing.join(', ')}</Text>
              )}
              <View style={styles.mealActions}>
                <Pressable
                  style={styles.mealBtnPrimary}
                  onPress={() => {
                    if (!plannedMeals.includes(meal.title)) {
                      setPlannedMeals((p) => [meal.title, ...p]);
                    }
                    Haptics.selectionAsync().catch(() => {});
                  }}
                >
                  <Text style={styles.mealBtnPrimaryText}>Add to today&apos;s meals</Text>
                </Pressable>
                {meal.missing.length > 0 && (
                  <Pressable
                    style={styles.mealBtnGhost}
                    onPress={() => {
                      meal.missing.forEach((m) => addShopItem(m, '1'));
                      Alert.alert('Added to Shop', `${meal.missing.join(', ')} added to your list.`);
                    }}
                  >
                    <Text style={styles.mealBtnGhostText}>+ Missing to Shop</Text>
                  </Pressable>
                )}
              </View>
            </View>
          ))}
        </ScrollView>
      )}

      {/* Undo toast for destructive actions */}
      {undoAction && (
        <View style={styles.undoBar}>
          <Text style={styles.undoText}>{undoAction.label}</Text>
          <Pressable
            onPress={() => {
              undoAction.undoFn();
              setUndoAction(null);
            }}
          >
            <Text style={styles.undoBtn}>Undo</Text>
          </Pressable>
        </View>
      )}

      {/* Four Persistent Bottom Tabs (Pages 3, 5, 7, 8) */}
      <View style={styles.navBar}>
        {[
          { id: 'home', label: 'Home' },
          { id: 'kitchen', label: 'Kitchen' },
          { id: 'shop', label: 'Shop' },
          { id: 'plan', label: 'Plan' },
        ].map((item) => (
          <Pressable
            key={item.id}
            style={[styles.navItem, tab === item.id && styles.navItemActive]}
            onPress={() => setTab(item.id)}
          >
            <Text style={[styles.navText, tab === item.id && styles.navTextActive]}>
              {item.label}
            </Text>
          </Pressable>
        ))}
      </View>

      {/* Capture Modal (3 ways -> Live ML Kit -> Review) */}
      <CaptureModal
        visible={captureOpen}
        onClose={() => setCaptureOpen(false)}
        onSaveItem={handleSaveNewItem}
        settings={settings}
        currency={currency}
        hasNativeMlKit={HAS_NATIVE_MLKIT}
        getMLKit={getMLKit}
      />

      {/* Household & Settings Menu Modal */}
      <HouseholdModal
        visible={householdOpen}
        onClose={() => setHouseholdOpen(false)}
        household={household}
        setHousehold={setHousehold}
        items={items}
        expenses={expenses}
        setExpenses={setExpenses}
        wasteLog={wasteLog}
        surplusOffers={surplusOffers}
        setSurplusOffers={setSurplusOffers}
        settings={settings}
        setSettings={setSettings}
        currency={currency}
        setCurrency={setCurrency}
        onClearAll={confirmClearAll}
        hasNativeMlKit={HAS_NATIVE_MLKIT}
      />

      {/* Item Detail / Quick Actions / History Modal */}
      <Modal
        visible={Boolean(selectedItem)}
        animationType="slide"
        transparent
        onRequestClose={() => setSelectedItem(null)}
      >
        <View style={styles.modalBackdrop}>
          <View style={styles.modalSheet}>
            <ScrollView showsVerticalScrollIndicator={false}>
              <View style={styles.rowBetween}>
                <Text style={styles.pageTitle}>Item details</Text>
                <Pressable onPress={() => setSelectedItem(null)} hitSlop={10}>
                  <Text style={styles.seeAll}>Close</Text>
                </Pressable>
              </View>

              {selectedItem && (
                <>
                  <Text style={styles.fieldLabel}>PRODUCT</Text>
                  <TextInput style={styles.searchInput} value={editName} onChangeText={setEditName} />

                  <View style={styles.twoCol}>
                    <View style={{ flex: 1 }}>
                      <Text style={styles.fieldLabel}>QUANTITY</Text>
                      <TextInput
                        style={styles.searchInput}
                        keyboardType="decimal-pad"
                        value={editQty}
                        onChangeText={setEditQty}
                      />
                    </View>
                    <View style={{ flex: 1 }}>
                      <Text style={styles.fieldLabel}>DATE TYPE</Text>
                      <Text style={styles.staticBox}>
                        {DATE_TYPES.find((d) => d.key === editDateType)?.label || 'Best before'}
                      </Text>
                    </View>
                  </View>

                  <View style={styles.chipWrap}>
                    {DATE_TYPES.map((dt) => (
                      <Pressable
                        key={dt.key}
                        style={[styles.filterPill, editDateType === dt.key && styles.filterPillActive]}
                        onPress={() => setEditDateType(dt.key)}
                      >
                        <Text
                          style={[
                            styles.filterPillText,
                            editDateType === dt.key && styles.filterPillTextActive,
                          ]}
                        >
                          {dt.label}
                        </Text>
                      </Pressable>
                    ))}
                  </View>

                  {editDateType !== 'unknown' && editDateType !== 'mfd_only' && (
                    <>
                      <Text style={styles.fieldLabel}>EXPIRY DATE (YYYY-MM-DD)</Text>
                      <TextInput
                        style={styles.searchInput}
                        value={editExpiry}
                        onChangeText={setEditExpiry}
                        placeholder="e.g. 2027-01-05"
                      />
                      <View style={styles.chipWrap}>
                        {[6, 12, 24, 36].map((m) => (
                          <Pressable
                            key={m}
                            style={styles.quickBtn}
                            onPress={() =>
                              setEditExpiry(
                                addMonthsToISO(selectedItem.mfdDate || new Date().toISOString().slice(0, 10), m)
                              )
                            }
                          >
                            <Text style={styles.quickBtnText}>+{m >= 12 ? `${m / 12}y` : `${m}m`}</Text>
                          </Pressable>
                        ))}
                      </View>
                    </>
                  )}

                  <Text style={styles.fieldLabel}>STORAGE LOCATION</Text>
                  <View style={styles.chipWrap}>
                    {ZONES.map((z) => (
                      <Pressable
                        key={z}
                        style={[styles.filterPill, editZone === z && styles.filterPillActive]}
                        onPress={() => setEditZone(z)}
                      >
                        <Text
                          style={[styles.filterPillText, editZone === z && styles.filterPillTextActive]}
                        >
                          {z}
                        </Text>
                      </Pressable>
                    ))}
                  </View>

                  <Pressable style={[styles.addPrimaryBtn, { marginTop: 16 }]} onPress={saveDetailEdits}>
                    <Text style={styles.addPrimaryBtnText}>Save changes</Text>
                  </Pressable>

                  <View style={styles.twoCol}>
                    <Pressable
                      style={[styles.secondaryBtn, { flex: 1 }]}
                      onPress={() => markUsed(selectedItem)}
                    >
                      <Text style={styles.secondaryBtnText}>Mark used</Text>
                    </Pressable>
                    <Pressable
                      style={[styles.dangerSoftBtn, { flex: 1 }]}
                      onPress={() => setShowDisposePicker((v) => !v)}
                    >
                      <Text style={styles.dangerSoftText}>Record disposal</Text>
                    </Pressable>
                  </View>

                  {showDisposePicker && (
                    <View style={styles.disposeCard}>
                      <Text style={styles.fieldLabel}>WHY WAS IT DISCARDED?</Text>
                      <View style={styles.chipWrap}>
                        {WASTE_REASONS.map((r) => (
                          <Pressable
                            key={r}
                            style={styles.disposeChip}
                            onPress={() => recordDisposal(selectedItem, r)}
                          >
                            <Text style={styles.disposeChipText}>{r}</Text>
                          </Pressable>
                        ))}
                      </View>
                    </View>
                  )}

                  {selectedItem.history?.length > 0 && (
                    <View style={styles.historyBox}>
                      <Text style={styles.fieldLabel}>CHANGE HISTORY</Text>
                      {selectedItem.history.slice(0, 5).map((h, i) => (
                        <Text key={i} style={styles.historyText}>
                          • {h.note} ({new Date(h.at).toLocaleDateString('en-IN')})
                        </Text>
                      ))}
                    </View>
                  )}

                  <Pressable
                    style={{ marginTop: 12, alignItems: 'center', paddingVertical: 8 }}
                    onPress={() => deleteItem(selectedItem)}
                  >
                    <Text style={{ color: COLORS.red, fontWeight: '700', fontSize: 13 }}>
                      Remove item
                    </Text>
                  </Pressable>
                </>
              )}
            </ScrollView>
          </View>
        </View>
      </Modal>
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: COLORS.cream },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 18,
    paddingBottom: 12,
    backgroundColor: COLORS.cream,
    borderBottomWidth: 1,
    borderBottomColor: COLORS.border,
  },
  brand: { fontSize: 23, fontWeight: '800', color: COLORS.charcoal },
  headerSub: { fontSize: 12, color: COLORS.muted, marginTop: 2 },
  menuBtn: {
    backgroundColor: COLORS.greenSoft,
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: RADII.pill,
  },
  menuBtnText: { color: COLORS.greenDark, fontWeight: '700', fontSize: 13 },
  body: { flex: 1, paddingHorizontal: 16, paddingTop: 14 },
  urgentBanner: {
    backgroundColor: COLORS.amberSoft,
    borderRadius: RADII.md,
    padding: 16,
    marginBottom: 14,
    borderWidth: 1,
    borderColor: '#F3D283',
  },
  urgentTitle: { fontSize: 17, fontWeight: '800', color: COLORS.amberText },
  urgentSub: { fontSize: 13, color: COLORS.amberText, marginTop: 3 },
  calmBanner: {
    backgroundColor: COLORS.greenSoft,
    borderRadius: RADII.md,
    padding: 16,
    marginBottom: 14,
  },
  calmTitle: { fontSize: 16, fontWeight: '800', color: COLORS.greenDark },
  calmSub: { fontSize: 13, color: COLORS.muted, marginTop: 3 },
  addPrimaryBtn: {
    backgroundColor: COLORS.green,
    borderRadius: RADII.md,
    paddingVertical: 15,
    alignItems: 'center',
    marginBottom: 16,
  },
  addPrimaryBtnText: { color: COLORS.white, fontSize: 16, fontWeight: '800' },
  sectionRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 10,
  },
  sectionTitle: { fontSize: 16, fontWeight: '800', color: COLORS.charcoal },
  pageTitle: { fontSize: 21, fontWeight: '800', color: COLORS.charcoal },
  seeAll: { fontSize: 13, fontWeight: '700', color: COLORS.green },
  itemCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    backgroundColor: COLORS.surface,
    borderRadius: RADII.md,
    padding: 12,
    marginBottom: 10,
    borderWidth: 1,
    borderColor: COLORS.border,
  },
  itemSwatch: { width: 38, height: 38, borderRadius: 10 },
  itemName: { fontSize: 15, fontWeight: '700', color: COLORS.charcoal, flex: 1, marginRight: 8 },
  itemMeta: { fontSize: 12, color: COLORS.muted, marginTop: 3 },
  itemSub: { fontSize: 12, color: COLORS.mutedLight },
  itemFooter: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginTop: 8,
  },
  qtyRow: { flexDirection: 'row', gap: 6 },
  qtyBtn: {
    width: 30,
    height: 28,
    borderRadius: 8,
    backgroundColor: COLORS.surfaceMuted,
    alignItems: 'center',
    justifyContent: 'center',
  },
  qtyBtnText: { fontSize: 16, fontWeight: '700', color: COLORS.charcoal },
  statusPill: { paddingHorizontal: 9, paddingVertical: 4, borderRadius: RADII.pill },
  statusPillText: { fontSize: 11, fontWeight: '700' },
  cookCard: {
    backgroundColor: COLORS.greenSoft,
    borderRadius: RADII.md,
    padding: 14,
    marginTop: 6,
  },
  cookLabel: { fontSize: 10, fontWeight: '800', color: COLORS.greenDark, letterSpacing: 0.6 },
  cookTitle: { fontSize: 16, fontWeight: '800', color: COLORS.charcoal, marginTop: 3 },
  cookSub: { fontSize: 12, color: COLORS.muted, marginTop: 2 },
  emptyCard: {
    backgroundColor: COLORS.surface,
    borderRadius: RADII.md,
    padding: 18,
    alignItems: 'center',
    borderWidth: 1,
    borderColor: COLORS.border,
    marginBottom: 12,
  },
  emptyTitle: { fontSize: 15, fontWeight: '800', color: COLORS.charcoal },
  emptyBody: { fontSize: 13, color: COLORS.muted, textAlign: 'center', marginTop: 4, lineHeight: 19 },
  emptyBtn: {
    marginTop: 12,
    backgroundColor: COLORS.green,
    paddingHorizontal: 16,
    paddingVertical: 10,
    borderRadius: RADII.sm,
  },
  emptyBtnText: { color: COLORS.white, fontWeight: '700', fontSize: 13 },
  searchInput: {
    marginTop: 8,
    backgroundColor: COLORS.surface,
    borderWidth: 1,
    borderColor: COLORS.border,
    borderRadius: RADII.sm,
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontSize: 14,
    color: COLORS.charcoal,
  },
  filterPill: {
    paddingHorizontal: 13,
    paddingVertical: 8,
    borderRadius: RADII.pill,
    backgroundColor: COLORS.surfaceMuted,
  },
  filterPillActive: { backgroundColor: COLORS.green },
  filterPillText: { fontSize: 12, fontWeight: '700', color: COLORS.charcoal },
  filterPillTextActive: { color: COLORS.white },
  shopAddRow: { flexDirection: 'row', gap: 8, marginTop: 12, alignItems: 'center' },
  smallAddBtn: {
    backgroundColor: COLORS.green,
    paddingHorizontal: 14,
    paddingVertical: 11,
    borderRadius: RADII.sm,
  },
  smallAddBtnText: { color: COLORS.white, fontWeight: '700', fontSize: 13 },
  shopRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    backgroundColor: COLORS.surface,
    borderRadius: RADII.sm,
    padding: 13,
    marginBottom: 8,
    borderWidth: 1,
    borderColor: COLORS.border,
  },
  shopRowChecked: { backgroundColor: COLORS.greenSoft, borderColor: '#C4DFD2' },
  shopCheck: { fontSize: 18, color: COLORS.green },
  shopTitle: { flex: 1, fontSize: 15, fontWeight: '600', color: COLORS.charcoal },
  shopTitleDone: { textDecorationLine: 'line-through', color: COLORS.muted },
  shopQty: { fontSize: 13, fontWeight: '700', color: COLORS.muted },
  dutyBanner: {
    backgroundColor: COLORS.surfaceMuted,
    padding: 10,
    borderRadius: RADII.sm,
    marginTop: 10,
  },
  dutyText: { fontSize: 12, fontWeight: '700', color: COLORS.charcoal },
  mealCard: {
    backgroundColor: COLORS.surface,
    borderRadius: RADII.md,
    padding: 14,
    marginBottom: 10,
    borderWidth: 1,
    borderColor: COLORS.border,
  },
  mealCardReady: { backgroundColor: COLORS.greenSoft, borderColor: '#C4DFD2' },
  mealHave: { fontSize: 12, color: COLORS.greenDark, marginTop: 4, fontWeight: '600' },
  mealMissing: { fontSize: 12, color: COLORS.muted, marginTop: 2 },
  mealActions: { flexDirection: 'row', gap: 8, marginTop: 10 },
  mealBtnPrimary: {
    backgroundColor: COLORS.green,
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: RADII.sm,
  },
  mealBtnPrimaryText: { color: COLORS.white, fontWeight: '700', fontSize: 12 },
  mealBtnGhost: {
    backgroundColor: COLORS.surfaceMuted,
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: RADII.sm,
  },
  mealBtnGhostText: { color: COLORS.charcoal, fontWeight: '700', fontSize: 12 },
  undoBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: COLORS.charcoal,
    marginHorizontal: 16,
    marginBottom: 8,
    paddingHorizontal: 14,
    paddingVertical: 11,
    borderRadius: RADII.sm,
  },
  undoText: { color: COLORS.white, fontSize: 13, fontWeight: '600' },
  undoBtn: { color: COLORS.amber, fontSize: 13, fontWeight: '800' },
  navBar: {
    flexDirection: 'row',
    backgroundColor: COLORS.surface,
    borderTopWidth: 1,
    borderTopColor: COLORS.border,
    paddingVertical: 8,
    paddingHorizontal: 10,
    gap: 6,
  },
  navItem: {
    flex: 1,
    paddingVertical: 10,
    borderRadius: RADII.sm,
    alignItems: 'center',
  },
  navItemActive: { backgroundColor: COLORS.greenSoft },
  navText: { fontSize: 12, fontWeight: '600', color: COLORS.muted },
  navTextActive: { color: COLORS.greenDark, fontWeight: '800' },
  rowBetween: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  modalBackdrop: { flex: 1, backgroundColor: 'rgba(32, 44, 40, 0.5)', justifyContent: 'flex-end' },
  modalSheet: {
    backgroundColor: COLORS.cream,
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    padding: 18,
    maxHeight: '88%',
  },
  fieldLabel: { fontSize: 11, fontWeight: '800', color: COLORS.muted, marginTop: 12, letterSpacing: 0.4 },
  twoCol: { flexDirection: 'row', gap: 10, marginTop: 8 },
  staticBox: {
    marginTop: 8,
    backgroundColor: COLORS.surfaceMuted,
    paddingHorizontal: 12,
    paddingVertical: 11,
    borderRadius: RADII.sm,
    fontSize: 14,
    fontWeight: '700',
    color: COLORS.charcoal,
  },
  chipWrap: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 8 },
  quickBtn: {
    backgroundColor: COLORS.greenSoft,
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: RADII.sm,
  },
  quickBtnText: { color: COLORS.greenDark, fontWeight: '700', fontSize: 12 },
  secondaryBtn: {
    backgroundColor: COLORS.surface,
    borderWidth: 1,
    borderColor: COLORS.border,
    paddingVertical: 12,
    borderRadius: RADII.sm,
    alignItems: 'center',
  },
  secondaryBtnText: { color: COLORS.charcoal, fontWeight: '700', fontSize: 13 },
  dangerSoftBtn: {
    backgroundColor: COLORS.amberSoft,
    paddingVertical: 12,
    borderRadius: RADII.sm,
    alignItems: 'center',
  },
  dangerSoftText: { color: COLORS.amberText, fontWeight: '700', fontSize: 13 },
  disposeCard: {
    backgroundColor: COLORS.surface,
    borderRadius: RADII.sm,
    padding: 12,
    marginTop: 10,
    borderWidth: 1,
    borderColor: COLORS.border,
  },
  disposeChip: {
    backgroundColor: COLORS.redSoft,
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: RADII.pill,
  },
  disposeChipText: { color: COLORS.red, fontWeight: '700', fontSize: 12 },
  historyBox: {
    backgroundColor: COLORS.surfaceMuted,
    borderRadius: RADII.sm,
    padding: 12,
    marginTop: 12,
  },
  historyText: { fontSize: 12, color: COLORS.muted, marginTop: 4 },
  brandMark: {
    width: 68,
    height: 68,
    borderRadius: 34,
    backgroundColor: COLORS.green,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 20,
  },
  brandMarkInner: {
    width: 30,
    height: 30,
    borderRadius: 15,
    borderWidth: 6,
    borderColor: COLORS.cream,
    backgroundColor: COLORS.green,
  },
  welcomeTitle: { fontSize: 32, fontWeight: '800', color: COLORS.charcoal },
  welcomeSub: { fontSize: 15, color: COLORS.muted, marginTop: 6, marginBottom: 22 },
  welcomeCardPrimary: {
    backgroundColor: COLORS.greenSoft,
    borderRadius: RADII.md,
    padding: 18,
    marginBottom: 12,
    borderWidth: 1,
    borderColor: '#C4DFD2',
  },
  welcomeCard: {
    backgroundColor: COLORS.surface,
    borderRadius: RADII.md,
    padding: 18,
    marginBottom: 12,
    borderWidth: 1,
    borderColor: COLORS.border,
  },
  welcomeCardTitle: { fontSize: 17, fontWeight: '800', color: COLORS.charcoal },
  welcomeCardBody: { fontSize: 13, color: COLORS.muted, marginTop: 4, lineHeight: 19 },
  welcomeFootnote: { fontSize: 12, color: COLORS.muted, marginTop: 12, lineHeight: 18 },
});
