import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  FlatList,
  Pressable,
  SafeAreaView,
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
  formatShortDate,
  getFreshnessTier,
} from './src/utils/dateParser.js';
import { createZeroTapController } from './src/utils/zeroTapController.js';

const STORAGE_KEY = 'freshbeep_mobile_inventory_v1';
const SETTINGS_KEY = 'freshbeep_mobile_ocr_settings_v1';

Notifications.setNotificationHandler({
  handleNotification: async () => ({
    shouldShowAlert: true,
    shouldPlaySound: true,
    shouldSetBadge: false,
  }),
});

/**
 * Call either the user's self-hosted GLM-OCR server (server/glm_ocr_service.py)
 * or the free OCR.space Engine 2 endpoint (works inside Expo Go without native ML Kit).
 */
async function recognizeTextFromBase64(base64Jpeg, settings) {
  const endpoint = (settings?.customEndpoint || '').trim();

  if (endpoint) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 30000);
    try {
      const res = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          image: `data:image/jpeg;base64,${base64Jpeg}`,
          rotateDeg: 0,
          mode: 'text',
        }),
        signal: controller.signal,
      });
      if (!res.ok) throw new Error(`Server returned ${res.status}`);
      const json = await res.json();
      return String(json?.text || '').trim();
    } finally {
      clearTimeout(timer);
    }
  }

  // Free cloud OCR fallback for Expo Go testing (Engine 2 is tuned for packaging / labels)
  const form = new FormData();
  form.append('base64Image', `data:image/jpeg;base64,${base64Jpeg}`);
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
    if (!res.ok) throw new Error(`OCR service HTTP ${res.status}`);
    const json = await res.json();
    if (json?.IsErroredOnProcessing) {
      const msg = Array.isArray(json.ErrorMessage) ? json.ErrorMessage[0] : json.ErrorMessage;
      throw new Error(msg || 'OCR error');
    }
    const text = (json?.ParsedResults || [])
      .map((r) => r?.ParsedText || '')
      .join('\n')
      .trim();
    return text;
  } finally {
    clearTimeout(timer);
  }
}

export default function App() {
  const [permission, requestPermission] = useCameraPermissions();
  const [tab, setTab] = useState('scan'); // 'scan' | 'inventory' | 'alerts' | 'settings'
  const [facing, setFacing] = useState('back');
  const [torch, setTorch] = useState(false);
  const [autoScan, setAutoScan] = useState(true);
  const [isReading, setIsReading] = useState(false);
  const [lastRawText, setLastRawText] = useState('');
  const [items, setItems] = useState([]);
  const [banner, setBanner] = useState('Point at MFD & Expiry date — auto-scanning...');
  const [bannerTone, setBannerTone] = useState('idle'); // 'idle' | 'ok' | 'warn'
  const [settings, setSettings] = useState({
    customEndpoint: '',
    ocrSpaceKey: '',
  });

  const cameraRef = useRef(null);
  const busyRef = useRef(false);
  const controllerRef = useRef(null);
  if (!controllerRef.current) {
    controllerRef.current = createZeroTapController({ cooldownMs: 5000 });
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

  async function scheduleExpiryReminder(item, reminderAt) {
    if (!reminderAt) return;
    try {
      const { status } = await Notifications.requestPermissionsAsync();
      if (status !== 'granted') return;
      await Notifications.scheduleNotificationAsync({
        content: {
          title: `Heads up: ${item.name} expires soon`,
          body: `Best before ${formatShortDate(item.expiryDate)} (${item.zone}).`,
        },
        trigger: new Date(reminderAt),
      });
    } catch {
      // Ignore notification scheduling errors on simulators
    }
  }

  async function scanCurrentFrame(manual = false) {
    if (busyRef.current || !cameraRef.current || !permission?.granted || tab !== 'scan') {
      return;
    }
    busyRef.current = true;
    setIsReading(true);
    if (manual) {
      setBanner('Reading MFD / Expiry date...');
      setBannerTone('idle');
    }

    try {
      const photo = await cameraRef.current.takePictureAsync({
        base64: true,
        quality: 0.65,
        shutterSound: false,
      });
      if (!photo?.base64) {
        if (manual) {
          setBanner('Could not capture frame — hold steady and try again.');
          setBannerTone('warn');
        }
        return;
      }

      const ocrText = await recognizeTextFromBase64(photo.base64, settings);
      setLastRawText(ocrText);

      if (!ocrText) {
        if (manual) {
          setBanner('No text found — move closer or turn Light ON.');
          setBannerTone('warn');
        }
        return;
      }

      // Pass ONLY ocrText (no barcode/QR reading) into our shared Indian date parser
      const result = controllerRef.current.processFrame({
        barcode: '',
        productMeta: null,
        ocrText,
      });

      if (!result.accepted) {
        if (result.reason === 'cooldown') {
          if (manual) {
            setBanner('Already saved — show the next product.');
            setBannerTone('ok');
          }
        } else if (manual) {
          setBanner('No MFD / EXP date detected yet — hold closer & steady.');
          setBannerTone('warn');
        }
        return;
      }

      setItems((prev) => [result.item, ...prev]);
      setBanner(result.banner);
      setBannerTone('ok');

      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
      Speech.speak(result.speechCue, { language: 'en-IN', rate: 1.0 });
      scheduleExpiryReminder(result.item, result.reminderAt);
    } catch (err) {
      const msg = err?.message || 'OCR request failed';
      setBanner(`Scan error: ${msg}`);
      setBannerTone('warn');
    } finally {
      busyRef.current = false;
      setIsReading(false);
    }
  }

  // Continuous hands-free date scanning loop (no barcode/QR reader, no gallery save)
  useEffect(() => {
    if (!autoScan || !permission?.granted || tab !== 'scan') return undefined;
    const timer = setInterval(() => {
      if (!busyRef.current) {
        scanCurrentFrame(false);
      }
    }, 3500);
    return () => clearInterval(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [autoScan, permission?.granted, tab, settings]);

  function applyMonthsFromMfd(itemId, months) {
    setItems((prev) =>
      prev.map((it) => {
        if (it.id !== itemId) return it;
        const nextExp = addMonthsToISO(it.mfdDate || '', months);
        return { ...it, expiryDate: nextExp };
      })
    );
    Haptics.selectionAsync().catch(() => {});
  }

  return (
    <SafeAreaView style={styles.root}>
      <StatusBar style="dark" />

      <View style={styles.header}>
        <Text style={styles.brand}>FreshBeep</Text>
        <Text style={styles.subtitle}>Live MFD &amp; Expiry Date Scanner (No Barcode)</Text>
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

              <View style={styles.guideBox}>
                {isReading && <ActivityIndicator size="small" color="#4ade80" />}
                <Text style={styles.guideHint}>Align MFD / EXP date inside box</Text>
              </View>

              <View style={styles.controlsRow}>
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
                    {isReading ? 'Reading...' : 'Scan Date'}
                  </Text>
                </Pressable>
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
            Saved Dates ({items.length})
          </Text>
          <FlatList
            data={items.slice(0, 6)}
            keyExtractor={(item) => item.id}
            ListEmptyComponent={
              <Text style={styles.emptyText}>
                Hold the printed MFD / EXP date inside the green box. Detected dates save automatically on your phone.
              </Text>
            }
            renderItem={({ item }) => {
              const tier = getFreshnessTier(item.expiryDate);
              return (
                <View style={styles.row}>
                  <View style={{ flex: 1 }}>
                    <Text style={styles.rowTitle}>{item.name}</Text>
                    <Text style={styles.rowMeta}>
                      {item.mfdDate ? `MFD ${formatShortDate(item.mfdDate)} • ` : ''}
                      {item.expiryDate ? `Exp ${formatShortDate(item.expiryDate)}` : 'Confirm expiry'}
                      {item.price ? ` • ₹${item.price}` : ''}
                    </Text>
                    {!item.expiryDate && item.mfdDate ? (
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
                            onPress={() => applyMonthsFromMfd(item.id, b.m)}
                          >
                            <Text style={styles.quickBtnText}>{b.label}</Text>
                          </Pressable>
                        ))}
                      </View>
                    ) : null}
                  </View>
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
                </View>
              );
            }}
          />
        </View>
      )}

      {tab === 'inventory' && (
        <View style={styles.body}>
          <Text style={styles.sectionLabel}>Saved on Phone ({items.length})</Text>
          <FlatList
            data={items}
            keyExtractor={(item) => item.id}
            ListEmptyComponent={
              <Text style={styles.emptyText}>No dates saved yet. Scan a product in Date Scan.</Text>
            }
            renderItem={({ item }) => (
              <View style={styles.row}>
                <View style={{ flex: 1 }}>
                  <Text style={styles.rowTitle}>{item.name}</Text>
                  <Text style={styles.rowMeta}>
                    {item.zone} • {item.mfdDate ? `MFD ${formatShortDate(item.mfdDate)} • ` : ''}
                    {item.expiryDate ? `Exp ${formatShortDate(item.expiryDate)}` : 'No expiry yet'}
                  </Text>
                </View>
                <Pressable
                  onPress={() => setItems((prev) => prev.filter((x) => x.id !== item.id))}
                >
                  <Text style={styles.removeText}>Done</Text>
                </Pressable>
              </View>
            )}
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
            renderItem={({ item }) => (
              <View style={styles.row}>
                <View style={{ flex: 1 }}>
                  <Text style={styles.rowTitle}>{item.name}</Text>
                  <Text style={styles.rowMeta}>
                    {item.zone} • Exp {formatShortDate(item.expiryDate)}
                  </Text>
                </View>
                <View style={[styles.pill, styles.pillUrgent]}>
                  <Text style={styles.pillText}>Use Soon</Text>
                </View>
              </View>
            )}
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
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: '#f5f7f5' },
  header: {
    paddingHorizontal: 18,
    paddingTop: 12,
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
    marginTop: 4,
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
  guideHint: {
    color: '#dcfce7',
    fontSize: 11,
    fontWeight: '700',
    backgroundColor: 'rgba(0,0,0,0.45)',
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 999,
  },
  controlsRow: { flexDirection: 'row', justifyContent: 'space-between', gap: 6 },
  controlBtn: {
    flex: 1,
    backgroundColor: 'rgba(15, 23, 20, 0.8)',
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
  sectionLabel: { fontSize: 14, fontWeight: '700', color: '#18211d', marginTop: 12, marginBottom: 8 },
  emptyText: { color: '#64748b', fontSize: 13, paddingVertical: 12 },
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
  rowMeta: { fontSize: 12, color: '#5c6962', marginTop: 2 },
  quickRow: { flexDirection: 'row', gap: 6, marginTop: 8 },
  quickBtn: {
    backgroundColor: '#e6f4ef',
    paddingHorizontal: 9,
    paddingVertical: 4,
    borderRadius: 6,
  },
  quickBtnText: { fontSize: 11, fontWeight: '700', color: '#145341' },
  pill: { paddingHorizontal: 10, paddingVertical: 4, borderRadius: 999 },
  pillFresh: { backgroundColor: '#dcfce7' },
  pillSoon: { backgroundColor: '#fef3c7' },
  pillUrgent: { backgroundColor: '#fee2e2' },
  pillText: { fontSize: 11, fontWeight: '700', color: '#18211d' },
  removeText: { fontSize: 12, fontWeight: '700', color: '#145341' },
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
    paddingVertical: 8,
    fontSize: 13,
    backgroundColor: '#f8fafc',
  },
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
