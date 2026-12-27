import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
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
import { CameraView, useCameraPermissions } from 'expo-camera';
import * as Haptics from 'expo-haptics';
import * as Speech from 'expo-speech';
import * as Notifications from 'expo-notifications';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { StatusBar } from 'expo-status-bar';
import {
  addMonthsToISO,
  formatFriendlyDate,
  getFreshnessTier,
  parseExpiryFromOCR,
} from './src/utils/dateParser.js';
import {
  computeBase64Digest,
  createZeroTapController,
} from './src/utils/zeroTapController.js';

const STORAGE_KEY = 'freshbeep_mobile_inventory_v1';
const SETTINGS_KEY = 'freshbeep_mobile_ocr_settings_v1';
const ZONES = ['Fridge', 'Freezer', 'Pantry', 'Spice Rack'];

// Detect whether the native Google ML Kit Text Recognition module is compiled into this binary
// (true in EAS APK / Dev Build; false inside stock Expo Go).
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

function stripOcrServiceNotices(text = '') {
  return String(text || '')
    .replace(/\[Note:[^\]]*\]/gi, ' ')
    .replace(/Get your own free OCR API key[^\n]*/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

Notifications.setNotificationHandler({
  handleNotification: async () => ({
    shouldShowAlert: true,
    shouldPlaySound: true,
    shouldSetBadge: false,
  }),
});

function filterBlocksToGuideBox(result, photo) {
  const fullText = String(result?.text || '').trim();
  const blocks = Array.isArray(result?.blocks) ? result.blocks : [];
  const imgW = Number(photo?.width) || 0;
  const imgH = Number(photo?.height) || 0;
  if (!blocks.length || imgW <= 0 || imgH <= 0) return fullText;

  const inside = blocks.filter((block) => {
    const f = block?.frame;
    if (!f || !Number.isFinite(f.left) || !Number.isFinite(f.top)) return false;
    const cx = (f.left + (Number(f.width) || 0) / 2) / imgW;
    const cy = (f.top + (Number(f.height) || 0) / 2) / imgH;
    return cy >= 0.18 && cy <= 0.82 && cx >= 0.04 && cx <= 0.96;
  });

  if (!inside.length) return fullText;
  const filteredText = inside
    .map((b) => String(b?.text || '').trim())
    .filter(Boolean)
    .join('\n');
  if (!filteredText) return fullText;

  // Prefer guide-box text whenever it contains a date; otherwise fall back to full frame
  const parsedFiltered = parseExpiryFromOCR(filteredText);
  if (parsedFiltered.isoDate || parsedFiltered.mfdDate) {
    return filteredText;
  }
  return fullText;
}

/**
 * OCR priority:
 *  1) Custom self-hosted GLM-OCR server (if user entered a URL in OCR tab)
 *  2) Offline Google ML Kit Text Recognition v2 (native Android/iOS APK — ~50ms, ₹0, no HTTP 429!)
 *  3) OCR.space Engine 2 fallback (for quick testing inside stock Expo Go)
 */
async function recognizeTextFromPhoto(photo, settings) {
  const endpoint = (settings?.customEndpoint || '').trim();

  if (endpoint && photo?.base64) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 30000);
    try {
      const res = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          image: `data:image/jpeg;base64,${photo.base64}`,
          rotateDeg: 0,
          mode: 'text',
        }),
        signal: controller.signal,
      });
      if (!res.ok) throw new Error(`Server returned ${res.status}`);
      const json = await res.json();
      return { text: String(json?.text || '').trim(), engine: 'GLM-OCR Server' };
    } finally {
      clearTimeout(timer);
    }
  }

  // Primary on-device engine (standalone APK / Dev Build)
  const mlKit = await getMLKit();
  if (mlKit?.recognize && photo?.uri) {
    const result = await mlKit.recognize(photo.uri);
    return {
      text: filterBlocksToGuideBox(result, photo),
      engine: 'Google ML Kit (Offline)',
    };
  }

  // Stock Expo Go fallback
  const form = new FormData();
  form.append('base64Image', `data:image/jpeg;base64,${photo.base64}`);
  form.append('language', 'eng');
  form.append('OCREngine', '2');
  form.append('scale', 'true');
  form.append('isOverlayRequired', 'false');

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 20000);
  try {
    const res = await fetch('https://api.ocr.space/parse/image', {
      method: 'POST',
      headers: {
        apikey: (settings?.ocrSpaceKey || '').trim() || 'helloworld',
      },
      body: form,
      signal: controller.signal,
    });
    if (!res.ok) {
      if (res.status === 429) {
        throw new Error('HTTP 429 rate limit — build the ML Kit APK or add a free OCR.space key in the OCR tab');
      }
      throw new Error(`OCR service HTTP ${res.status}`);
    }
    const json = await res.json();
    if (json?.IsErroredOnProcessing) {
      const msg = Array.isArray(json.ErrorMessage) ? json.ErrorMessage[0] : json.ErrorMessage;
      throw new Error(msg || 'OCR error');
    }
    const raw = (json?.ParsedResults || [])
      .map((r) => r?.ParsedText || '')
      .join('\n')
      .trim();
    return { text: stripOcrServiceNotices(raw), engine: 'OCR.space Cloud' };
  } finally {
    clearTimeout(timer);
  }
}

export default function App() {
  const [permission, requestPermission] = useCameraPermissions();
  const [tab, setTab] = useState('scan'); // 'scan' | 'inventory' | 'alerts' | 'settings'
  const [facing, setFacing] = useState('back');
  const [torch, setTorch] = useState(false);
  // Start with autoScan ON; automatically pauses after each saved item so it never loops forever
  const [autoScan, setAutoScan] = useState(true);
  const [pausedAfterSave, setPausedAfterSave] = useState(false);
  const [isReading, setIsReading] = useState(false);
  const [lastRawText, setLastRawText] = useState('');
  const [items, setItems] = useState([]);
  const [selectedItem, setSelectedItem] = useState(null);
  const [editName, setEditName] = useState('');
  const [editZone, setEditZone] = useState('Pantry');
  const [banner, setBanner] = useState('Show MFD & Expiry date inside box — pauses once saved');
  const [bannerTone, setBannerTone] = useState('idle'); // 'idle' | 'ok' | 'warn'
  const [settings, setSettings] = useState({
    customEndpoint: '',
    ocrSpaceKey: '',
  });

  const cameraRef = useRef(null);
  const busyRef = useRef(false);
  const lastDigestRef = useRef('');
  const controllerRef = useRef(null);
  if (!controllerRef.current) {
    controllerRef.current = createZeroTapController({
      cooldownMs: 12000,
      requiredVotes: HAS_NATIVE_MLKIT ? 2 : 1,
      allowRelativeFromToday: false,
    });
  }

  useEffect(() => {
    AsyncStorage.getItem(STORAGE_KEY)
      .then((raw) => {
        if (raw) setItems(JSON.parse(raw));
      })
      .catch(() => {});
    AsyncStorage.getItem(SETTINGS_KEY)
      .then((raw) => {
        if (raw) setSettings(JSON.parse(raw));
      })
      .catch(() => {});
  }, []);

  useEffect(() => {
    AsyncStorage.setItem(STORAGE_KEY, JSON.stringify(items)).catch(() => {});
  }, [items]);

  useEffect(() => {
    AsyncStorage.setItem(SETTINGS_KEY, JSON.stringify(settings)).catch(() => {});
  }, [settings]);

  const urgentItems = useMemo(
    () => items.filter((item) => item.expiryDate && getFreshnessTier(item.expiryDate).days <= 2),
    [items]
  );

  function openDetail(item) {
    setSelectedItem(item);
    setEditName(item.name || '');
    setEditZone(item.zone || 'Pantry');
  }

  function saveDetailEdits() {
    if (!selectedItem) return;
    const updated = {
      ...selectedItem,
      name: editName.trim() || selectedItem.name,
      zone: editZone,
    };
    setItems((prev) => prev.map((it) => (it.id === updated.id ? updated : it)));
    setSelectedItem(updated);
    Haptics.selectionAsync().catch(() => {});
    Alert.alert('Saved', 'Product details updated.');
  }

  function applyMonthsFromMfd(itemId, months) {
    setItems((prev) =>
      prev.map((it) => {
        if (it.id !== itemId) return it;
        const nextExp = addMonthsToISO(it.mfdDate || '', months);
        const updated = { ...it, expiryDate: nextExp };
        if (selectedItem?.id === itemId) setSelectedItem(updated);
        return updated;
      })
    );
    Haptics.selectionAsync().catch(() => {});
  }

  function deleteItem(itemId) {
    setItems((prev) => prev.filter((x) => x.id !== itemId));
    if (selectedItem?.id === itemId) setSelectedItem(null);
  }

  function confirmClearAll() {
    Alert.alert(
      'Clear all saved items?',
      'This removes all scanned items (including old test entries) from this phone.',
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Clear All',
          style: 'destructive',
          onPress: () => {
            setItems([]);
            setSelectedItem(null);
            controllerRef.current.reset();
            lastDigestRef.current = '';
          },
        },
      ]
    );
  }

  function resumeForNextItem() {
    setPausedAfterSave(false);
    setAutoScan(true);
    lastDigestRef.current = '';
    setBanner('Ready — show the next product inside the box');
    setBannerTone('idle');
    Haptics.selectionAsync().catch(() => {});
  }

  async function scheduleExpiryReminder(item, reminderAt) {
    if (!reminderAt) return;
    try {
      const { status } = await Notifications.requestPermissionsAsync();
      if (status !== 'granted') return;
      await Notifications.scheduleNotificationAsync({
        content: {
          title: `Heads up: ${item.name} expires soon`,
          body: `Best before ${formatFriendlyDate(item.expiryDate)} (${item.zone}).`,
        },
        trigger: new Date(reminderAt),
      });
    } catch {
      // Ignore notification scheduling errors in Expo Go
    }
  }

  async function scanCurrentFrame(manual = false) {
    if (busyRef.current || !cameraRef.current || !permission?.granted || tab !== 'scan') {
      return;
    }
    busyRef.current = true;
    setIsReading(true);
    if (manual) {
      setPausedAfterSave(false);
      setBanner('Reading MFD / Expiry date...');
      setBannerTone('idle');
    }

    try {
      const needBase64 = !HAS_NATIVE_MLKIT || Boolean((settings?.customEndpoint || '').trim());
      const photo = await cameraRef.current.takePictureAsync({
        base64: needBase64,
        quality: HAS_NATIVE_MLKIT ? 0.78 : 0.65,
        shutterSound: false,
      });
      if (!photo?.uri && !photo?.base64) {
        if (manual) {
          setBanner('Could not capture frame — hold steady and try again.');
          setBannerTone('warn');
        }
        return;
      }

      // Skip calling cloud OCR if the camera is staring at the exact same static frame
      if (needBase64 && photo?.base64) {
        const digest = computeBase64Digest(photo.base64);
        if (!manual && digest && digest === lastDigestRef.current) {
          return;
        }
        lastDigestRef.current = digest;
      }

      const { text: ocrText, engine } = await recognizeTextFromPhoto(photo, settings);
      setLastRawText(ocrText);

      if (!ocrText) {
        if (manual) {
          setBanner('No text found — move closer or turn Light ON.');
          setBannerTone('warn');
        }
        return;
      }

      const result = controllerRef.current.processFrame({
        barcode: '',
        productMeta: null,
        ocrText,
        bypassVoting: manual,
      });

      if (!result.accepted) {
        if (result.reason === 'cooldown') {
          setPausedAfterSave(true);
          setBanner('Already saved — tap "Scan Next" for a new product');
          setBannerTone('ok');
        } else if (result.reason === 'confirming') {
          const candDate = result.candidate?.expiryDate || result.candidate?.mfdDate || '';
          const label = candDate ? formatFriendlyDate(candDate) : 'date';
          setBanner(`Confirming ${label} (${result.votes}/${result.required}) — hold steady…`);
          setBannerTone('idle');
        } else if (result.reason === 'needs_mfd') {
          setBanner('Found duration only — point at MFD date');
          setBannerTone('warn');
        } else if (manual) {
          setBanner('No MFD / EXP date detected yet — hold closer & steady.');
          setBannerTone('warn');
        }
        return;
      }

      // Persistent duplicate guard against saved items (prevents saving the same Hair Serum 3 times!)
      const isDuplicate = items.some((existing) => {
        if (result.item.mfdDate && result.item.expiryDate) {
          return (
            existing.mfdDate === result.item.mfdDate &&
            existing.expiryDate === result.item.expiryDate &&
            existing.name.toLowerCase() === result.item.name.toLowerCase()
          );
        }
        return false;
      });
      if (isDuplicate) {
        setPausedAfterSave(true);
        setBanner(`Already saved: ${result.item.name} — tap "Scan Next"`);
        setBannerTone('ok');
        return;
      }

      // Attach engine label for transparency in Product Detail modal
      const enriched = { ...result.item, engine };

      // Save once and STOP auto-scanning until user taps "Scan Next" (no endless loop!)
      setItems((prev) => [enriched, ...prev]);
      setPausedAfterSave(true);
      setBanner(`${result.banner} — tap "Scan Next"`);
      setBannerTone('ok');

      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
      Speech.speak(result.speechCue, { language: 'en-IN', rate: 1.0 });
      scheduleExpiryReminder(enriched, result.reminderAt);
    } catch (err) {
      const msg = err?.message || 'OCR request failed';
      setBanner(`Scan error: ${msg}`);
      setBannerTone('warn');
    } finally {
      busyRef.current = false;
      setIsReading(false);
    }
  }

  // Only auto-check when autoScan is ON, NOT paused after saving a product, and on Date Scan tab
  useEffect(() => {
    if (!autoScan || pausedAfterSave || !permission?.granted || tab !== 'scan') return undefined;
    const useFastOfflineLoop = HAS_NATIVE_MLKIT && !String(settings?.customEndpoint || '').trim();
    const intervalMs = useFastOfflineLoop ? 750 : 3500;
    const timer = setInterval(() => {
      if (!busyRef.current) {
        scanCurrentFrame(false);
      }
    }, intervalMs);
    return () => clearInterval(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [autoScan, pausedAfterSave, permission?.granted, tab, settings]);

  function renderItemRow(item, showDone = false) {
    const tier = getFreshnessTier(item.expiryDate);
    return (
      <Pressable style={styles.row} onPress={() => openDetail(item)}>
        <View style={{ flex: 1 }}>
          <Text style={styles.rowTitle} numberOfLines={1}>
            {item.name}
          </Text>
          <Text style={styles.rowMeta}>
            {item.mfdDate ? `MFD ${formatFriendlyDate(item.mfdDate)}` : 'No MFD'}
            {item.expiryDate ? ` • Exp ${formatFriendlyDate(item.expiryDate)}` : ' • Tap to set expiry'}
          </Text>
          <Text style={styles.rowSub}>
            {item.zone}
            {item.price ? ` • MRP ₹${item.price}` : ''}
            {' • Tap for details'}
          </Text>
        </View>
        {showDone ? (
          <Pressable
            style={styles.doneBtn}
            onPress={() => deleteItem(item.id)}
            hitSlop={8}
          >
            <Text style={styles.doneBtnText}>Done</Text>
          </Pressable>
        ) : (
          <View
            style={[
              styles.pill,
              !item.expiryDate
                ? styles.pillSoon
                : tier.key === 'urgent'
                  ? styles.pillUrgent
                  : tier.key === 'soon'
                    ? styles.pillSoon
                    : styles.pillFresh,
            ]}
          >
            <Text style={styles.pillText}>
              {item.expiryDate ? `${tier.days}d` : 'MFD'}
            </Text>
          </View>
        )}
      </Pressable>
    );
  }

  const headerTopPad = Platform.OS === 'android' ? (RNStatusBar.currentHeight || 28) + 8 : 12;

  return (
    <View style={styles.root}>
      <StatusBar style="dark" />

      <View style={[styles.header, { paddingTop: headerTopPad }]}>
        <Text style={styles.brand}>FreshBeep</Text>
        <Text style={styles.subtitle}>
          {HAS_NATIVE_MLKIT
            ? 'Offline Google ML Kit • MFD & Expiry Scanner'
            : 'MFD & Expiry Scanner (Expo Go Cloud Fallback)'}
        </Text>
      </View>

      {tab === 'scan' && (
        <View style={styles.body}>
          {!permission?.granted ? (
            <View style={styles.permissionBox}>
              <Text style={styles.permTitle}>Camera access needed</Text>
              <Text style={styles.permBody}>
                Enable the live camera to scan MFD, PKD, Expiry, and Best Before dates directly into your phone.
              </Text>
              <Pressable style={styles.primaryBtn} onPress={requestPermission}>
                <Text style={styles.primaryBtnText}>Allow Camera</Text>
              </Pressable>
            </View>
          ) : (
            <View style={styles.cameraWrap}>
              <CameraView
                ref={cameraRef}
                style={StyleSheet.absoluteFill}
                facing={facing}
                enableTorch={torch}
                autofocus="on"
              />
              <View
                style={[
                  styles.banner,
                  bannerTone === 'ok' && styles.bannerOk,
                  bannerTone === 'warn' && styles.bannerWarn,
                ]}
              >
                <Text style={styles.bannerText}>{banner}</Text>
              </View>

              <View style={[styles.guideBox, pausedAfterSave && styles.guideBoxSaved]}>
                {isReading && <ActivityIndicator size="small" color="#4ade80" />}
                <Text style={styles.guideHint}>
                  {pausedAfterSave
                    ? '✓ Saved! Tap "Scan Next" below'
                    : 'Align MFD / EXP date inside box'}
                </Text>
              </View>

              <View style={styles.controlsRow}>
                {pausedAfterSave ? (
                  <Pressable
                    style={[styles.controlBtn, styles.controlBtnGreen, { flex: 2 }]}
                    onPress={resumeForNextItem}
                  >
                    <Text style={styles.controlText}>Scan Next Product</Text>
                  </Pressable>
                ) : (
                  <>
                    <Pressable
                      style={[styles.controlBtn, autoScan && styles.controlBtnGreen]}
                      onPress={() => setAutoScan((v) => !v)}
                    >
                      <Text style={styles.controlText}>
                        {autoScan ? 'Auto: ON' : 'Auto: OFF'}
                      </Text>
                    </Pressable>
                    <Pressable
                      style={[styles.controlBtn, styles.controlBtnPrimary]}
                      onPress={() => scanCurrentFrame(true)}
                      disabled={isReading}
                    >
                      <Text style={styles.controlText}>
                        {isReading ? 'Reading...' : 'Scan Now'}
                      </Text>
                    </Pressable>
                  </>
                )}
                <Pressable
                  style={[styles.controlBtn, torch && styles.controlBtnActive]}
                  onPress={() => setTorch((t) => !t)}
                >
                  <Text style={styles.controlText}>{torch ? 'Light ON' : 'Light'}</Text>
                </Pressable>
                <Pressable
                  style={styles.controlBtn}
                  onPress={() => setFacing((f) => (f === 'back' ? 'front' : 'back'))}
                >
                  <Text style={styles.controlText}>{facing === 'back' ? 'Front' : 'Back'}</Text>
                </Pressable>
              </View>
            </View>
          )}

          {lastRawText ? (
            <View style={styles.rawBox}>
              <Text style={styles.rawLabel}>LAST READ TEXT</Text>
              <Text style={styles.rawText} numberOfLines={2}>
                {lastRawText.replace(/\s+/g, ' ')}
              </Text>
            </View>
          ) : null}

          <Text style={styles.sectionLabel}>
            Recently Saved ({items.length}) — tap any item for details
          </Text>
          <FlatList
            data={items.slice(0, 6)}
            keyExtractor={(item) => item.id}
            ListEmptyComponent={
              <Text style={styles.emptyText}>
                Hold the printed MFD / EXP date inside the green box. Once saved, scanning pauses automatically until you tap Scan Next.
              </Text>
            }
            renderItem={({ item }) => renderItemRow(item, false)}
          />
        </View>
      )}

      {tab === 'inventory' && (
        <View style={styles.body}>
          <View style={styles.sectionHeaderRow}>
            <Text style={styles.sectionLabelNoMargin}>Saved on Phone ({items.length})</Text>
            {items.length > 0 && (
              <Pressable onPress={confirmClearAll} hitSlop={8}>
                <Text style={styles.clearAllText}>Clear All</Text>
              </Pressable>
            )}
          </View>
          <FlatList
            data={items}
            keyExtractor={(item) => item.id}
            ListEmptyComponent={
              <Text style={styles.emptyText}>No dates saved yet. Scan a product in Date Scan.</Text>
            }
            renderItem={({ item }) => renderItemRow(item, true)}
          />
        </View>
      )}

      {tab === 'alerts' && (
        <View style={styles.body}>
          <Text style={styles.sectionLabel}>Expiring Soon ({urgentItems.length})</Text>
          <FlatList
            data={urgentItems}
            keyExtractor={(item) => item.id}
            ListEmptyComponent={
              <Text style={styles.emptyText}>Nothing expiring in the next 2 days.</Text>
            }
            renderItem={({ item }) => renderItemRow(item, false)}
          />
        </View>
      )}

      {tab === 'settings' && (
        <View style={styles.body}>
          <Text style={styles.sectionLabel}>OCR Engine Settings</Text>
          <View style={styles.settingsCard}>
            <Text style={styles.settingsTitle}>Default (Works Right Now)</Text>
            <Text style={styles.settingsHelp}>
              Uses free OCR.space Engine 2 inside Expo Go to read MFD &amp; EXP dates (no barcode reader).
            </Text>

            <Text style={[styles.settingsTitle, { marginTop: 14 }]}>
              Optional: Free OCR.space API Key
            </Text>
            <TextInput
              style={styles.input}
              placeholder="Leave blank for demo key"
              value={settings.ocrSpaceKey}
              onChangeText={(v) => setSettings((s) => ({ ...s, ocrSpaceKey: v }))}
              autoCapitalize="none"
            />

            <Text style={[styles.settingsTitle, { marginTop: 14 }]}>
              Optional: Self-Hosted GLM-OCR Server URL
            </Text>
            <TextInput
              style={styles.input}
              placeholder="e.g. http://192.168.1.8:8090/api/ocr/glm"
              value={settings.customEndpoint}
              onChangeText={(v) => setSettings((s) => ({ ...s, customEndpoint: v }))}
              autoCapitalize="none"
              keyboardType="url"
            />
            <Text style={styles.settingsHelp}>
              If set, sends images to your local GLM-OCR (0.9B, MIT) server instead of OCR.space.
            </Text>
          </View>
        </View>
      )}

      {/* Product Detail Modal — opens when tapping any saved item */}
      <Modal
        visible={Boolean(selectedItem)}
        animationType="slide"
        transparent
        onRequestClose={() => setSelectedItem(null)}
      >
        <View style={styles.modalBackdrop}>
          <View style={styles.modalCard}>
            <ScrollView showsVerticalScrollIndicator={false}>
              <View style={styles.modalHeader}>
                <Text style={styles.modalTitle}>Product Details</Text>
                <Pressable onPress={() => setSelectedItem(null)} hitSlop={10}>
                  <Text style={styles.closeText}>Close</Text>
                </Pressable>
              </View>

              {selectedItem && (
                <>
                  <Text style={styles.fieldLabel}>Product Name</Text>
                  <TextInput
                    style={styles.input}
                    value={editName}
                    onChangeText={setEditName}
                    placeholder="Enter product name"
                  />

                  <View style={styles.dateGrid}>
                    <View style={styles.dateCard}>
                      <Text style={styles.dateCardLabel}>MANUFACTURED (MFD)</Text>
                      <Text style={styles.dateCardValue}>
                        {selectedItem.mfdDate
                          ? formatFriendlyDate(selectedItem.mfdDate)
                          : 'Not detected'}
                      </Text>
                    </View>
                    <View style={[styles.dateCard, styles.dateCardExp]}>
                      <Text style={styles.dateCardLabel}>EXPIRES / BEST BEFORE</Text>
                      <Text style={styles.dateCardValue}>
                        {selectedItem.expiryDate
                          ? formatFriendlyDate(selectedItem.expiryDate)
                          : 'Not set yet'}
                      </Text>
                      {selectedItem.expiryDate ? (
                        <Text style={styles.dateCardSub}>
                          {getFreshnessTier(selectedItem.expiryDate).label}
                        </Text>
                      ) : null}
                    </View>
                  </View>

                  <Text style={styles.fieldLabel}>
                    {selectedItem.mfdDate
                      ? 'Quick calculate expiry from MFD:'
                      : 'Quick set expiry from today:'}
                  </Text>
                  <View style={styles.quickRow}>
                    {[
                      { label: '+6m', m: 6 },
                      { label: '+1y', m: 12 },
                      { label: '+2y', m: 24 },
                      { label: '+3y', m: 36 },
                    ].map((b) => (
                      <Pressable
                        key={b.label}
                        style={styles.quickBtn}
                        onPress={() => applyMonthsFromMfd(selectedItem.id, b.m)}
                      >
                        <Text style={styles.quickBtnText}>{b.label}</Text>
                      </Pressable>
                    ))}
                  </View>

                  <Text style={[styles.fieldLabel, { marginTop: 14 }]}>Storage Zone</Text>
                  <View style={styles.quickRow}>
                    {ZONES.map((z) => (
                      <Pressable
                        key={z}
                        style={[styles.zonePill, editZone === z && styles.zonePillActive]}
                        onPress={() => setEditZone(z)}
                      >
                        <Text style={[styles.zonePillText, editZone === z && styles.zonePillTextActive]}>
                          {z}
                        </Text>
                      </Pressable>
                    ))}
                  </View>

                  <View style={styles.infoList}>
                    <Text style={styles.infoItem}>
                      MRP: {selectedItem.price ? `₹${selectedItem.price}` : 'Not read'}
                    </Text>
                    <Text style={styles.infoItem}>
                      Scanned: {selectedItem.capturedAt ? new Date(selectedItem.capturedAt).toLocaleString('en-IN') : '—'}
                    </Text>
                    {selectedItem.source ? (
                      <Text style={styles.infoItem}>Method: {selectedItem.source}</Text>
                    ) : null}
                  </View>

                  {selectedItem.rawText ? (
                    <View style={styles.rawBox}>
                      <Text style={styles.rawLabel}>RAW OCR TEXT</Text>
                      <Text style={styles.rawText}>{selectedItem.rawText}</Text>
                    </View>
                  ) : null}

                  <View style={styles.modalActions}>
                    <Pressable style={[styles.primaryBtn, { flex: 1 }]} onPress={saveDetailEdits}>
                      <Text style={[styles.primaryBtnText, { textAlign: 'center' }]}>Save Changes</Text>
                    </Pressable>
                    <Pressable
                      style={styles.deleteBtn}
                      onPress={() => deleteItem(selectedItem.id)}
                    >
                      <Text style={styles.deleteBtnText}>Delete</Text>
                    </Pressable>
                  </View>
                </>
              )}
            </ScrollView>
          </View>
        </View>
      </Modal>

      <View style={styles.navBar}>
        {[
          { id: 'scan', label: 'Date Scan' },
          { id: 'inventory', label: `Saved (${items.length})` },
          { id: 'alerts', label: `Alerts (${urgentItems.length})` },
          { id: 'settings', label: 'OCR' },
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
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: '#f5f7f5' },
  header: {
    paddingHorizontal: 18,
    paddingBottom: 10,
    backgroundColor: '#fff',
    borderBottomWidth: 1,
    borderBottomColor: '#e2e8e4',
  },
  brand: { fontSize: 22, fontWeight: '800', color: '#145341' },
  subtitle: { fontSize: 12, color: '#5c6962', marginTop: 1 },
  body: { flex: 1, padding: 14 },
  permissionBox: {
    padding: 20,
    borderRadius: 16,
    backgroundColor: '#13241e',
    alignItems: 'center',
    gap: 10,
  },
  permTitle: { fontSize: 18, fontWeight: '700', color: '#fff' },
  permBody: { fontSize: 13, color: '#cbd5d0', textAlign: 'center', lineHeight: 19 },
  primaryBtn: {
    backgroundColor: '#19755a',
    paddingHorizontal: 18,
    paddingVertical: 11,
    borderRadius: 10,
  },
  primaryBtnText: { color: '#fff', fontWeight: '700' },
  cameraWrap: {
    height: 300,
    borderRadius: 18,
    overflow: 'hidden',
    backgroundColor: '#000',
    justifyContent: 'space-between',
    padding: 12,
  },
  banner: {
    backgroundColor: 'rgba(15, 23, 20, 0.82)',
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 10,
  },
  bannerOk: { backgroundColor: 'rgba(20, 118, 79, 0.94)' },
  bannerWarn: { backgroundColor: 'rgba(180, 83, 9, 0.94)' },
  bannerText: { color: '#fff', fontSize: 12, fontWeight: '600', textAlign: 'center' },
  guideBox: {
    alignSelf: 'center',
    width: '86%',
    height: 116,
    borderRadius: 14,
    borderWidth: 2,
    borderColor: '#4ade80',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
  },
  guideBoxSaved: {
    borderColor: '#22c55e',
    backgroundColor: 'rgba(20, 118, 79, 0.25)',
  },
  guideHint: {
    color: '#dcfce7',
    fontSize: 11,
    fontWeight: '700',
    backgroundColor: 'rgba(0,0,0,0.48)',
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 999,
  },
  controlsRow: { flexDirection: 'row', justifyContent: 'space-between', gap: 6 },
  controlBtn: {
    flex: 1,
    backgroundColor: 'rgba(15, 23, 20, 0.82)',
    paddingHorizontal: 6,
    paddingVertical: 9,
    borderRadius: 999,
    alignItems: 'center',
  },
  controlBtnGreen: { backgroundColor: '#15803d' },
  controlBtnPrimary: { backgroundColor: '#0f766e' },
  controlBtnActive: { backgroundColor: '#c2410c' },
  controlText: { color: '#fff', fontWeight: '700', fontSize: 11 },
  rawBox: {
    marginTop: 8,
    padding: 8,
    borderRadius: 10,
    backgroundColor: '#e9efec',
  },
  rawLabel: { fontSize: 9, fontWeight: '800', color: '#475569', letterSpacing: 0.6 },
  rawText: { fontSize: 11, color: '#1e293b', marginTop: 2 },
  sectionHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 8,
  },
  sectionLabel: { fontSize: 13, fontWeight: '700', color: '#18211d', marginTop: 12, marginBottom: 8 },
  sectionLabelNoMargin: { fontSize: 14, fontWeight: '700', color: '#18211d' },
  clearAllText: { fontSize: 12, fontWeight: '700', color: '#b91c1c' },
  emptyText: { color: '#64748b', fontSize: 13, paddingVertical: 12, lineHeight: 19 },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    padding: 12,
    borderRadius: 12,
    backgroundColor: '#fff',
    marginBottom: 8,
    borderWidth: 1,
    borderColor: '#e2e8e4',
  },
  rowTitle: { fontSize: 14, fontWeight: '700', color: '#18211d' },
  rowMeta: { fontSize: 12, fontWeight: '600', color: '#145341', marginTop: 2 },
  rowSub: { fontSize: 11, color: '#64748b', marginTop: 2 },
  doneBtn: {
    backgroundColor: '#e6f4ef',
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 8,
  },
  doneBtnText: { fontSize: 12, fontWeight: '700', color: '#145341' },
  pill: { paddingHorizontal: 10, paddingVertical: 4, borderRadius: 999 },
  pillFresh: { backgroundColor: '#dcfce7' },
  pillSoon: { backgroundColor: '#fef3c7' },
  pillUrgent: { backgroundColor: '#fee2e2' },
  pillText: { fontSize: 11, fontWeight: '700', color: '#18211d' },
  settingsCard: {
    backgroundColor: '#fff',
    borderRadius: 14,
    padding: 14,
    borderWidth: 1,
    borderColor: '#e2e8e4',
  },
  settingsTitle: { fontSize: 13, fontWeight: '700', color: '#18211d' },
  settingsHelp: { fontSize: 12, color: '#5c6962', marginTop: 4, lineHeight: 17 },
  input: {
    marginTop: 6,
    borderWidth: 1,
    borderColor: '#cbd5e1',
    borderRadius: 10,
    paddingHorizontal: 10,
    paddingVertical: 9,
    fontSize: 13,
    backgroundColor: '#f8fafc',
    color: '#18211d',
  },
  modalBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(15, 23, 20, 0.55)',
    justifyContent: 'flex-end',
  },
  modalCard: {
    backgroundColor: '#fff',
    borderTopLeftRadius: 22,
    borderTopRightRadius: 22,
    padding: 18,
    maxHeight: '86%',
  },
  modalHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 12,
  },
  modalTitle: { fontSize: 18, fontWeight: '800', color: '#18211d' },
  closeText: { fontSize: 13, fontWeight: '700', color: '#145341' },
  fieldLabel: { fontSize: 12, fontWeight: '700', color: '#475569', marginTop: 8 },
  dateGrid: { flexDirection: 'row', gap: 10, marginTop: 12 },
  dateCard: {
    flex: 1,
    padding: 12,
    borderRadius: 12,
    backgroundColor: '#f1f5f9',
  },
  dateCardExp: { backgroundColor: '#e6f4ef' },
  dateCardLabel: { fontSize: 9, fontWeight: '800', color: '#475569', letterSpacing: 0.5 },
  dateCardValue: { fontSize: 15, fontWeight: '800', color: '#18211d', marginTop: 4 },
  dateCardSub: { fontSize: 11, fontWeight: '600', color: '#145341', marginTop: 2 },
  quickRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 8 },
  quickBtn: {
    backgroundColor: '#e6f4ef',
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: 8,
  },
  quickBtnText: { fontSize: 12, fontWeight: '700', color: '#145341' },
  zonePill: {
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: 999,
    borderWidth: 1,
    borderColor: '#cbd5e1',
    backgroundColor: '#fff',
  },
  zonePillActive: { backgroundColor: '#145341', borderColor: '#145341' },
  zonePillText: { fontSize: 12, fontWeight: '600', color: '#334155' },
  zonePillTextActive: { color: '#fff' },
  infoList: { marginTop: 14, gap: 4 },
  infoItem: { fontSize: 12, color: '#475569' },
  modalActions: { flexDirection: 'row', gap: 10, marginTop: 16, marginBottom: 8 },
  deleteBtn: {
    backgroundColor: '#fee2e2',
    paddingHorizontal: 16,
    paddingVertical: 11,
    borderRadius: 10,
    justifyContent: 'center',
  },
  deleteBtnText: { fontSize: 13, fontWeight: '700', color: '#b91c1c' },
  navBar: {
    flexDirection: 'row',
    backgroundColor: '#fff',
    borderTopWidth: 1,
    borderTopColor: '#e2e8e4',
    paddingVertical: 8,
    paddingHorizontal: 8,
    gap: 6,
  },
  navItem: {
    flex: 1,
    paddingVertical: 10,
    borderRadius: 10,
    alignItems: 'center',
  },
  navItemActive: { backgroundColor: '#e6f4ef' },
  navText: { fontSize: 11, fontWeight: '600', color: '#5c6962' },
  navTextActive: { color: '#145341', fontWeight: '700' },
});
