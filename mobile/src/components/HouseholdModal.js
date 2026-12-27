import React, { useMemo, useState } from 'react';
import {
  Alert,
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { COLORS, RADII } from '../theme.js';
import {
  CURRENCIES,
  computeEqualSplit,
  computeWasteInsights,
  formatMoney,
  isEligibleForSurplus,
} from '../utils/kitchenHelpers.js';
import { formatFriendlyDate } from '../utils/dateParser.js';

export default function HouseholdModal({
  visible,
  onClose,
  household,
  setHousehold,
  items,
  expenses,
  setExpenses,
  wasteLog,
  surplusOffers,
  setSurplusOffers,
  settings,
  setSettings,
  currency,
  setCurrency,
  onClearAll,
  hasNativeMlKit,
}) {
  const [section, setSection] = useState('overview'); // overview | expenses | duty | waste | surplus | ocr
  const [newMember, setNewMember] = useState('');
  const [expTitle, setExpTitle] = useState('');
  const [expAmount, setExpAmount] = useState('');
  const [expPayer, setExpPayer] = useState('');
  const [safetySeal, setSafetySeal] = useState(false);
  const [safetyLabel, setSafetyLabel] = useState(false);
  const [selectedSurplusId, setSelectedSurplusId] = useState(null);

  const wasteInsights = useMemo(() => computeWasteInsights(wasteLog), [wasteLog]);
  const totalSpending = useMemo(
    () => expenses.reduce((sum, e) => sum + (Number(e.total) || 0), 0),
    [expenses]
  );

  const eligibleItems = useMemo(
    () =>
      items
        .map((it) => ({ item: it, check: isEligibleForSurplus(it) }))
        .filter((x) => x.check.eligible),
    [items]
  );

  function addMember() {
    const clean = newMember.trim();
    if (!clean) return;
    if (household.members.includes(clean)) return;
    setHousehold((h) => ({ ...h, mode: 'shared', members: [...h.members, clean] }));
    setNewMember('');
  }

  function removeMember(name) {
    if (household.members.length <= 1) return;
    setHousehold((h) => ({ ...h, members: h.members.filter((m) => m !== name) }));
  }

  function addExpense() {
    const amt = Number(expAmount);
    if (!Number.isFinite(amt) || amt <= 0) {
      Alert.alert('Enter an amount', 'Please enter a valid positive bill amount.');
      return;
    }
    const members = household.mode === 'shared' ? household.members : ['You'];
    const payer = expPayer && members.includes(expPayer) ? expPayer : members[0];
    const split = computeEqualSplit(amt, members, payer);
    const entry = {
      id: `exp-${Date.now()}`,
      title: expTitle.trim() || 'Grocery bill',
      total: amt,
      payer,
      shares: split.shares,
      createdAt: new Date().toISOString(),
    };
    setExpenses((prev) => [entry, ...prev]);
    setExpTitle('');
    setExpAmount('');
  }

  function toggleSettle(expenseId, memberName) {
    setExpenses((prev) =>
      prev.map((exp) => {
        if (exp.id !== expenseId) return exp;
        return {
          ...exp,
          shares: exp.shares.map((s) =>
            s.name === memberName ? { ...s, settled: !s.settled } : s
          ),
        };
      })
    );
  }

  function createSurplusOffer() {
    if (!safetySeal || !safetyLabel) {
      Alert.alert('Safety check required', 'Confirm intact seal and readable label/allergens first.');
      return;
    }
    const target = eligibleItems.find((e) => e.item.id === selectedSurplusId)?.item;
    if (!target) {
      Alert.alert('Select an item', 'Choose an eligible shelf-stable item to list.');
      return;
    }
    setSurplusOffers((prev) => [
      {
        id: `offer-${Date.now()}`,
        name: target.name,
        expiryDate: target.expiryDate,
        note: 'Sealed · Label intact · Local community preview',
      },
      ...prev,
    ]);
    setSafetySeal(false);
    setSafetyLabel(false);
    setSelectedSurplusId(null);
    Alert.alert('Preview offer created', 'Pickup details are revealed only after mutual agreement.');
  }

  function closeAndReset() {
    setSection('overview');
    onClose();
  }

  return (
    <Modal visible={visible} animationType="slide" transparent onRequestClose={closeAndReset}>
      <View style={styles.backdrop}>
        <View style={styles.sheet}>
          <View style={styles.header}>
            <View>
              <Text style={styles.title}>
                {section === 'overview'
                  ? 'Household'
                  : section === 'expenses'
                    ? 'Expenses & split'
                    : section === 'duty'
                      ? 'Cooking duty'
                      : section === 'waste'
                        ? 'Waste insights'
                        : section === 'surplus'
                          ? 'Surplus exchange'
                          : 'Settings & OCR'}
              </Text>
              <Text style={styles.subtitle}>
                {household.name} · {household.mode === 'shared' ? 'Shared mode' : 'Personal mode'}
              </Text>
            </View>
            <Pressable
              onPress={section === 'overview' ? closeAndReset : () => setSection('overview')}
              hitSlop={10}
            >
              <Text style={styles.actionLink}>{section === 'overview' ? 'Close' : 'Back'}</Text>
            </Pressable>
          </View>

          <ScrollView showsVerticalScrollIndicator={false} contentContainerStyle={{ paddingBottom: 18 }}>
            {section === 'overview' && (
              <>
                <View style={styles.softCard}>
                  <Text style={styles.cardLabel}>MODE</Text>
                  <View style={styles.toggleRow}>
                    <Pressable
                      style={[
                        styles.toggleBtn,
                        household.mode === 'personal' && styles.toggleBtnActive,
                      ]}
                      onPress={() => setHousehold((h) => ({ ...h, mode: 'personal' }))}
                    >
                      <Text
                        style={[
                          styles.toggleText,
                          household.mode === 'personal' && styles.toggleTextActive,
                        ]}
                      >
                        Personal
                      </Text>
                    </Pressable>
                    <Pressable
                      style={[
                        styles.toggleBtn,
                        household.mode === 'shared' && styles.toggleBtnActive,
                      ]}
                      onPress={() => setHousehold((h) => ({ ...h, mode: 'shared' }))}
                    >
                      <Text
                        style={[
                          styles.toggleText,
                          household.mode === 'shared' && styles.toggleTextActive,
                        ]}
                      >
                        Shared home
                      </Text>
                    </Pressable>
                  </View>

                  {household.mode === 'shared' && (
                    <View style={{ marginTop: 12 }}>
                      <Text style={styles.memberSummary}>
                        Members: {household.members.join(', ')}
                      </Text>
                      <Text style={styles.inviteNote}>
                        Invite code (local preview): <Text style={{ fontWeight: '800' }}>{household.inviteCode}</Text>
                      </Text>
                      <View style={styles.memberChips}>
                        {household.members.map((m) => (
                          <Pressable
                            key={m}
                            style={styles.memberChip}
                            onLongPress={() => removeMember(m)}
                          >
                            <Text style={styles.memberChipText}>{m}</Text>
                          </Pressable>
                        ))}
                      </View>
                      <View style={styles.inlineRow}>
                        <TextInput
                          style={[styles.input, { flex: 1, marginTop: 0 }]}
                          placeholder="Add member name"
                          value={newMember}
                          onChangeText={setNewMember}
                        />
                        <Pressable style={styles.smallGreenBtn} onPress={addMember}>
                          <Text style={styles.smallGreenBtnText}>Add</Text>
                        </Pressable>
                      </View>
                    </View>
                  )}
                </View>

                <View style={styles.statCard}>
                  <Text style={styles.cardLabel}>
                    {household.mode === 'shared' ? 'SHARED SPENDING' : 'PERSONAL SPENDING'}
                  </Text>
                  <Text style={styles.bigAmount}>{formatMoney(totalSpending, currency)}</Text>
                </View>

                {[
                  { id: 'expenses', label: 'Expenses & split purchase', hint: `${expenses.length} recorded` },
                  ...(household.mode === 'shared'
                    ? [{ id: 'duty', label: 'Cooking duty', hint: 'Optional daily rotation' }]
                    : []),
                  { id: 'waste', label: 'Waste insights', hint: `${wasteInsights.count} discarded` },
                  { id: 'surplus', label: 'Surplus exchange (Preview)', hint: 'Trusted local community' },
                  { id: 'ocr', label: 'Currency, OCR & data', hint: hasNativeMlKit ? 'Offline ML Kit ready' : 'Cloud fallback' },
                ].map((row) => (
                  <Pressable
                    key={row.id}
                    style={styles.menuRow}
                    onPress={() => setSection(row.id)}
                  >
                    <View>
                      <Text style={styles.menuTitle}>{row.label}</Text>
                      <Text style={styles.menuHint}>{row.hint}</Text>
                    </View>
                    <Text style={styles.chevron}>›</Text>
                  </Pressable>
                ))}
              </>
            )}

            {section === 'expenses' && (
              <>
                <View style={styles.softCard}>
                  <Text style={styles.cardTitle}>Record grocery bill</Text>
                  <TextInput
                    style={styles.input}
                    placeholder="e.g. Weekly groceries"
                    value={expTitle}
                    onChangeText={setExpTitle}
                  />
                  <TextInput
                    style={styles.input}
                    placeholder="Total amount"
                    keyboardType="numeric"
                    value={expAmount}
                    onChangeText={setExpAmount}
                  />
                  {household.mode === 'shared' && (
                    <View style={styles.chipWrap}>
                      {household.members.map((m) => (
                        <Pressable
                          key={m}
                          style={[
                            styles.filterChip,
                            (expPayer || household.members[0]) === m && styles.filterChipActive,
                          ]}
                          onPress={() => setExpPayer(m)}
                        >
                          <Text
                            style={[
                              styles.filterChipText,
                              (expPayer || household.members[0]) === m && styles.filterChipTextActive,
                            ]}
                          >
                            Paid by {m}
                          </Text>
                        </Pressable>
                      ))}
                    </View>
                  )}
                  <Pressable style={styles.primaryBtn} onPress={addExpense}>
                    <Text style={styles.primaryBtnText}>
                      {household.mode === 'shared' ? 'Confirm equal split' : 'Save expense'}
                    </Text>
                  </Pressable>
                  <Text style={styles.helperNote}>No in-app payments in v1. Track settlements here.</Text>
                </View>

                {expenses.length === 0 ? (
                  <Text style={styles.emptyNote}>No expenses recorded yet.</Text>
                ) : (
                  expenses.map((exp) => (
                    <View key={exp.id} style={styles.itemCard}>
                      <View style={styles.rowBetween}>
                        <Text style={styles.cardTitle}>{exp.title}</Text>
                        <Text style={styles.amountSmall}>{formatMoney(exp.total, currency)}</Text>
                      </View>
                      <Text style={styles.menuHint}>Paid by {exp.payer}</Text>
                      {exp.shares.length > 1 && (
                        <View style={{ marginTop: 8, gap: 6 }}>
                          {exp.shares.map((s) => (
                            <Pressable
                              key={s.name}
                              style={styles.shareRow}
                              onPress={() => toggleSettle(exp.id, s.name)}
                            >
                              <Text style={styles.shareText}>
                                {s.name} · {formatMoney(s.amount, currency)}
                              </Text>
                              <View
                                style={[
                                  styles.statusPill,
                                  s.settled ? styles.pillFresh : styles.pillSoon,
                                ]}
                              >
                                <Text
                                  style={[
                                    styles.statusPillText,
                                    s.settled ? { color: COLORS.greenDark } : { color: COLORS.amberText },
                                  ]}
                                >
                                  {s.settled ? 'Settled' : 'Owes — tap to settle'}
                                </Text>
                              </View>
                            </Pressable>
                          ))}
                        </View>
                      )}
                    </View>
                  ))
                )}
              </>
            )}

            {section === 'duty' && (
              <View style={styles.softCard}>
                <Text style={styles.cardTitle}>Optional cooking duty</Text>
                <Text style={styles.helperNote}>
                  Tap a household member to assign today&apos;s meal. Leave unset if you cook informally.
                </Text>
                <View style={styles.chipWrap}>
                  {['Unassigned', ...household.members].map((m) => (
                    <Pressable
                      key={m}
                      style={[
                        styles.filterChip,
                        (household.cookDuty || 'Unassigned') === m && styles.filterChipActive,
                      ]}
                      onPress={() => setHousehold((h) => ({ ...h, cookDuty: m === 'Unassigned' ? '' : m }))}
                    >
                      <Text
                        style={[
                          styles.filterChipText,
                          (household.cookDuty || 'Unassigned') === m && styles.filterChipTextActive,
                        ]}
                      >
                        {m}
                      </Text>
                    </Pressable>
                  ))}
                </View>
              </View>
            )}

            {section === 'waste' && (
              <>
                <View style={styles.softCard}>
                  <Text style={styles.cardLabel}>ITEMS DISCARDED</Text>
                  <Text style={styles.bigAmount}>{wasteInsights.count}</Text>
                </View>
                <View style={styles.amberCard}>
                  <Text style={[styles.cardLabel, { color: COLORS.amberText }]}>
                    RECORDED WASTE VALUE (ESTIMATE)
                  </Text>
                  <Text style={[styles.bigAmount, { color: COLORS.amberText }]}>
                    {formatMoney(wasteInsights.totalValue, currency)}
                  </Text>
                  <Text style={styles.helperNote}>
                    Only sums items with recorded prices. Used items are not counted as guaranteed money saved.
                  </Text>
                </View>
                {wasteInsights.topReason ? (
                  <View style={styles.itemCard}>
                    <Text style={styles.cardTitle}>Most recorded reason</Text>
                    <View style={styles.barTrack}>
                      <View
                        style={[
                          styles.barFill,
                          {
                            width: `${Math.min(
                              100,
                              Math.round((wasteInsights.topReasonCount / Math.max(1, wasteInsights.count)) * 100)
                            )}%`,
                          },
                        ]}
                      />
                    </View>
                    <Text style={styles.menuHint}>
                      {wasteInsights.topReason} · {wasteInsights.topReasonCount} of {wasteInsights.count} items
                    </Text>
                  </View>
                ) : null}
                <Text style={styles.sectionMini}>Waste log</Text>
                {wasteLog.length === 0 ? (
                  <Text style={styles.emptyNote}>
                    No discarded items logged yet. Use &quot;Record disposal&quot; inside any item&apos;s detail sheet.
                  </Text>
                ) : (
                  wasteLog.slice(0, 20).map((entry) => (
                    <View key={entry.id} style={styles.itemCard}>
                      <View style={styles.rowBetween}>
                        <Text style={styles.cardTitle}>{entry.name}</Text>
                        <Text style={styles.menuHint}>{entry.reason}</Text>
                      </View>
                      <Text style={styles.menuHint}>
                        {entry.value ? formatMoney(entry.value, currency) : 'Price not recorded'} ·{' '}
                        {new Date(entry.at).toLocaleDateString('en-IN')}
                      </Text>
                    </View>
                  ))
                )}
              </>
            )}

            {section === 'surplus' && (
              <>
                <View style={styles.softCard}>
                  <Text style={styles.cardTitle}>Share an eligible item (Preview)</Text>
                  <Text style={styles.helperNote}>
                    Pilot limits listings to sealed shelf-stable pantry items with intact labels and valid dates. Expired items are automatically blocked.
                  </Text>
                  {eligibleItems.length === 0 ? (
                    <Text style={styles.emptyNote}>No eligible pantry items found right now.</Text>
                  ) : (
                    <View style={styles.chipWrap}>
                      {eligibleItems.map(({ item }) => (
                        <Pressable
                          key={item.id}
                          style={[
                            styles.filterChip,
                            selectedSurplusId === item.id && styles.filterChipActive,
                          ]}
                          onPress={() => setSelectedSurplusId(item.id)}
                        >
                          <Text
                            style={[
                              styles.filterChipText,
                              selectedSurplusId === item.id && styles.filterChipTextActive,
                            ]}
                          >
                            {item.name}
                          </Text>
                        </Pressable>
                      ))}
                    </View>
                  )}
                  <Pressable
                    style={styles.checkRow}
                    onPress={() => setSafetySeal((v) => !v)}
                  >
                    <Text style={styles.checkBox}>{safetySeal ? '☑' : '☐'}</Text>
                    <Text style={styles.checkText}>Package is factory-sealed and undamaged</Text>
                  </Pressable>
                  <Pressable
                    style={styles.checkRow}
                    onPress={() => setSafetyLabel((v) => !v)}
                  >
                    <Text style={styles.checkBox}>{safetyLabel ? '☑' : '☐'}</Text>
                    <Text style={styles.checkText}>Expiry date and allergen label are intact</Text>
                  </Pressable>
                  <Pressable style={styles.primaryBtn} onPress={createSurplusOffer}>
                    <Text style={styles.primaryBtnText}>Create preview offer</Text>
                  </Pressable>
                </View>

                <Text style={styles.sectionMini}>Available offers (Trusted community preview)</Text>
                {surplusOffers.map((offer) => (
                  <View key={offer.id} style={styles.itemCard}>
                    <Text style={styles.cardTitle}>{offer.name}</Text>
                    <Text style={styles.menuHint}>
                      Best before {offer.expiryDate ? formatFriendlyDate(offer.expiryDate) : '—'}
                    </Text>
                    <Text style={[styles.menuHint, { color: COLORS.green, fontWeight: '700', marginTop: 4 }]}>
                      Free · {offer.note}
                    </Text>
                  </View>
                ))}
              </>
            )}

            {section === 'ocr' && (
              <>
                <View style={styles.itemCard}>
                  <Text style={styles.cardTitle}>Display Currency</Text>
                  <View style={styles.chipWrap}>
                    {CURRENCIES.map((c) => (
                      <Pressable
                        key={c.code}
                        style={[styles.filterChip, currency === c.code && styles.filterChipActive]}
                        onPress={() => setCurrency(c.code)}
                      >
                        <Text
                          style={[
                            styles.filterChipText,
                            currency === c.code && styles.filterChipTextActive,
                          ]}
                        >
                          {c.label}
                        </Text>
                      </Pressable>
                    ))}
                  </View>
                </View>

                <View style={styles.itemCard}>
                  <Text style={styles.cardTitle}>OCR Engine Settings</Text>
                  <Text style={styles.helperNote}>
                    {hasNativeMlKit
                      ? 'Offline Google ML Kit v2 is active on this device (no internet, zero 429 errors).'
                      : 'Running in Expo Go cloud fallback mode (OCR.space Engine 2).'}
                  </Text>
                  <Text style={styles.fieldLabel}>Optional: Free OCR.space API Key</Text>
                  <TextInput
                    style={styles.input}
                    placeholder="Leave blank for default"
                    value={settings.ocrSpaceKey}
                    onChangeText={(v) => setSettings((s) => ({ ...s, ocrSpaceKey: v }))}
                    autoCapitalize="none"
                  />
                  <Text style={styles.fieldLabel}>Optional: Self-hosted GLM-OCR Server URL</Text>
                  <TextInput
                    style={styles.input}
                    placeholder="e.g. http://192.168.1.8:8090/api/ocr/glm"
                    value={settings.customEndpoint}
                    onChangeText={(v) => setSettings((s) => ({ ...s, customEndpoint: v }))}
                    autoCapitalize="none"
                    keyboardType="url"
                  />
                </View>

                <Pressable
                  style={styles.dangerBtn}
                  onPress={() => {
                    onClearAll();
                    closeAndReset();
                  }}
                >
                  <Text style={styles.dangerBtnText}>Clear all saved kitchen items</Text>
                </Pressable>
              </>
            )}
          </ScrollView>
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: { flex: 1, backgroundColor: 'rgba(32, 44, 40, 0.5)', justifyContent: 'flex-end' },
  sheet: {
    backgroundColor: COLORS.cream,
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    padding: 18,
    maxHeight: '88%',
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 14,
  },
  title: { fontSize: 20, fontWeight: '800', color: COLORS.charcoal },
  subtitle: { fontSize: 12, color: COLORS.muted, marginTop: 2 },
  actionLink: { fontSize: 14, fontWeight: '700', color: COLORS.green },
  softCard: {
    backgroundColor: COLORS.greenSoft,
    borderRadius: RADII.md,
    padding: 14,
    marginBottom: 12,
  },
  amberCard: {
    backgroundColor: COLORS.amberSoft,
    borderRadius: RADII.md,
    padding: 14,
    marginBottom: 12,
  },
  statCard: {
    backgroundColor: COLORS.surfaceMuted,
    borderRadius: RADII.md,
    padding: 14,
    marginBottom: 12,
  },
  itemCard: {
    backgroundColor: COLORS.surface,
    borderRadius: RADII.md,
    padding: 14,
    marginBottom: 10,
    borderWidth: 1,
    borderColor: COLORS.border,
  },
  cardLabel: { fontSize: 11, fontWeight: '800', color: COLORS.greenDark, letterSpacing: 0.6 },
  cardTitle: { fontSize: 15, fontWeight: '700', color: COLORS.charcoal },
  bigAmount: { fontSize: 26, fontWeight: '800', color: COLORS.charcoal, marginTop: 4 },
  amountSmall: { fontSize: 15, fontWeight: '800', color: COLORS.greenDark },
  toggleRow: { flexDirection: 'row', gap: 8, marginTop: 10 },
  toggleBtn: {
    flex: 1,
    paddingVertical: 10,
    borderRadius: RADII.sm,
    backgroundColor: COLORS.white,
    alignItems: 'center',
    borderWidth: 1,
    borderColor: COLORS.border,
  },
  toggleBtnActive: { backgroundColor: COLORS.green, borderColor: COLORS.green },
  toggleText: { fontSize: 13, fontWeight: '700', color: COLORS.charcoal },
  toggleTextActive: { color: COLORS.white },
  memberSummary: { fontSize: 13, fontWeight: '700', color: COLORS.charcoal },
  inviteNote: { fontSize: 12, color: COLORS.muted, marginTop: 4 },
  memberChips: { flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginTop: 8 },
  memberChip: {
    backgroundColor: COLORS.white,
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: RADII.pill,
  },
  memberChipText: { fontSize: 12, fontWeight: '600', color: COLORS.charcoal },
  inlineRow: { flexDirection: 'row', gap: 8, marginTop: 10, alignItems: 'center' },
  smallGreenBtn: {
    backgroundColor: COLORS.green,
    paddingHorizontal: 14,
    paddingVertical: 11,
    borderRadius: RADII.sm,
  },
  smallGreenBtnText: { color: COLORS.white, fontWeight: '700', fontSize: 13 },
  menuRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: COLORS.surface,
    borderRadius: RADII.md,
    padding: 14,
    marginBottom: 8,
    borderWidth: 1,
    borderColor: COLORS.border,
  },
  menuTitle: { fontSize: 14, fontWeight: '700', color: COLORS.charcoal },
  menuHint: { fontSize: 12, color: COLORS.muted, marginTop: 2 },
  chevron: { fontSize: 22, color: COLORS.mutedLight, fontWeight: '600' },
  fieldLabel: { fontSize: 12, fontWeight: '700', color: COLORS.muted, marginTop: 12 },
  input: {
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
  primaryBtn: {
    marginTop: 12,
    backgroundColor: COLORS.green,
    borderRadius: RADII.sm,
    paddingVertical: 12,
    alignItems: 'center',
  },
  primaryBtnText: { color: COLORS.white, fontSize: 14, fontWeight: '700' },
  helperNote: { fontSize: 12, color: COLORS.muted, marginTop: 6, lineHeight: 17 },
  emptyNote: { fontSize: 13, color: COLORS.muted, paddingVertical: 10 },
  sectionMini: { fontSize: 13, fontWeight: '800', color: COLORS.charcoal, marginTop: 8, marginBottom: 6 },
  rowBetween: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  shareRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingVertical: 4,
  },
  shareText: { fontSize: 13, fontWeight: '600', color: COLORS.charcoal },
  statusPill: { paddingHorizontal: 10, paddingVertical: 4, borderRadius: RADII.pill },
  pillFresh: { backgroundColor: COLORS.greenSoft },
  pillSoon: { backgroundColor: COLORS.amberSoft },
  statusPillText: { fontSize: 11, fontWeight: '700' },
  chipWrap: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 10 },
  filterChip: {
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: RADII.pill,
    backgroundColor: COLORS.surfaceMuted,
  },
  filterChipActive: { backgroundColor: COLORS.green },
  filterChipText: { fontSize: 12, fontWeight: '700', color: COLORS.charcoal },
  filterChipTextActive: { color: COLORS.white },
  barTrack: { height: 10, borderRadius: 99, backgroundColor: COLORS.surfaceMuted, marginTop: 10, overflow: 'hidden' },
  barFill: { height: '100%', borderRadius: 99, backgroundColor: COLORS.green },
  checkRow: { flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: 10 },
  checkBox: { fontSize: 18, color: COLORS.green },
  checkText: { fontSize: 13, color: COLORS.charcoal, flex: 1 },
  dangerBtn: {
    marginTop: 8,
    backgroundColor: COLORS.redSoft,
    borderRadius: RADII.sm,
    paddingVertical: 12,
    alignItems: 'center',
  },
  dangerBtnText: { color: COLORS.red, fontWeight: '700', fontSize: 13 },
});
