import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  FlatList,
  Pressable,
  SafeAreaView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { CameraView, useCameraPermissions } from 'expo-camera';
import * as Haptics from 'expo-haptics';
import * as Speech from 'expo-speech';
import * as Notifications from 'expo-notifications';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { StatusBar } from 'expo-status-bar';
import {
  formatShortDate,
  getFreshnessTier,
} from '../src/utils/dateParser.js';
import { createZeroTapController } from './src/utils/zeroTapController.js';

const STORAGE_KEY = 'freshbeep_mobile_inventory_v1';

Notifications.setNotificationHandler({
  handleNotification: async () => ({
    shouldShowAlert: true,
    shouldPlaySound: true,
    shouldSetBadge: false,
  }),
});

export default function App() {
  const [permission, requestPermission] = useCameraPermissions();
  const [tab, setTab] = useState('scan'); // 'scan' | 'inventory' | 'alerts'
  const [facing, setFacing] = useState('back');
  const [torch, setTorch] = useState(false);
  const [items, setItems] = useState([]);
  const [banner, setBanner] = useState('Hold a product in front of the camera — zero taps needed');
  const [bannerOk, setBannerOk] = useState(false);

  const controllerRef = useRef(null);
  if (!controllerRef.current) {
    controllerRef.current = createZeroTapController({ cooldownMs: 4000 });
  }

  useEffect(() => {
    AsyncStorage.getItem(STORAGE_KEY)
      .then((raw) => {
        if (raw) setItems(JSON.parse(raw));
      })
      .catch(() => {});
  }, []);

  useEffect(() => {
    AsyncStorage.setItem(STORAGE_KEY, JSON.stringify(items)).catch(() => {});
  }, [items]);

  const urgentItems = useMemo(
    () => items.filter((item) => getFreshnessTier(item.expiryDate).days <= 2),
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

  async function lookupOpenFoodFacts(barcode) {
    try {
      const res = await fetch(
        `https://world.openfoodfacts.org/api/v0/product/${encodeURIComponent(barcode)}.json`
      );
      if (!res.ok) return null;
      const json = await res.json();
      if (json?.status !== 1 || !json.product) return null;
      return {
        name: json.product.product_name_en || json.product.product_name || '',
      };
    } catch {
      return null;
    }
  }

  async function handleLiveDetection({ barcode = '', ocrText = '' }) {
    const productMeta = barcode ? await lookupOpenFoodFacts(barcode) : null;
    const result = controllerRef.current.processFrame({
      barcode,
      productMeta,
      ocrText,
    });
    if (!result.accepted) return;

    setItems((prev) => [result.item, ...prev]);
    setBanner(result.banner);
    setBannerOk(true);
    setTimeout(() => setBannerOk(false), 1800);

    Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
    Speech.speak(result.speechCue, { language: 'en-IN', rate: 1.0 });
    scheduleExpiryReminder(result.item, result.reminderAt);
  }

  const handleBarcodeScanned = ({ data }) => {
    if (!data) return;
    handleLiveDetection({ barcode: String(data).trim() });
  };

  return (
    <SafeAreaView style={styles.root}>
      <StatusBar style="dark" />

      <View style={styles.header}>
        <Text style={styles.brand}>FreshBeep</Text>
        <Text style={styles.subtitle}>Zero-Tap Live Counter</Text>
      </View>

      {tab === 'scan' && (
        <View style={styles.body}>
          {!permission?.granted ? (
            <View style={styles.permissionBox}>
              <Text style={styles.permTitle}>Camera access needed</Text>
              <Text style={styles.permBody}>
                Enable the live camera to scan groceries hands-free (barcodes, QR codes, and expiry dates).
              </Text>
              <Pressable style={styles.primaryBtn} onPress={requestPermission}>
                <Text style={styles.primaryBtnText}>Allow Camera</Text>
              </Pressable>
            </View>
          ) : (
            <View style={styles.cameraWrap}>
              <CameraView
                style={StyleSheet.absoluteFill}
                facing={facing}
                enableTorch={torch}
                autofocus="on"
                barcodeScannerSettings={{
                  barcodeTypes: ['ean13', 'ean8', 'upc_a', 'upc_e', 'code128', 'code39', 'qr'],
                }}
                onBarcodeScanned={handleBarcodeScanned}
              />
              <View style={[styles.banner, bannerOk && styles.bannerOk]}>
                <Text style={styles.bannerText}>{banner}</Text>
              </View>
              <View style={styles.guideBox} />
              <View style={styles.controlsRow}>
                <Pressable
                  style={styles.controlBtn}
                  onPress={() => setFacing((f) => (f === 'back' ? 'front' : 'back'))}
                >
                  <Text style={styles.controlText}>
                    {facing === 'back' ? 'Front' : 'Back'}
                  </Text>
                </Pressable>
                <Pressable
                  style={[styles.controlBtn, torch && styles.controlBtnActive]}
                  onPress={() => setTorch((t) => !t)}
                >
                  <Text style={styles.controlText}>{torch ? 'Light ON' : 'Light'}</Text>
                </Pressable>
              </View>
            </View>
          )}

          <Text style={styles.sectionLabel}>
            Live Scan Tape ({items.length})
          </Text>
          <FlatList
            data={items.slice(0, 6)}
            keyExtractor={(item) => item.id}
            ListEmptyComponent={
              <Text style={styles.emptyText}>
                Show paneer, milk, or honey — it adds automatically with a beep.
              </Text>
            }
            renderItem={({ item }) => {
              const tier = getFreshnessTier(item.expiryDate);
              return (
                <View style={styles.row}>
                  <View style={{ flex: 1 }}>
                    <Text style={styles.rowTitle}>{item.name}</Text>
                    <Text style={styles.rowMeta}>
                      {item.zone}
                      {item.expiryDate ? ` • Exp ${formatShortDate(item.expiryDate)}` : ' • Confirm expiry'}
                      {item.price ? ` • ₹${item.price}` : ''}
                    </Text>
                  </View>
                  <View style={[styles.pill, tier.key === 'urgent' ? styles.pillUrgent : tier.key === 'soon' ? styles.pillSoon : styles.pillFresh]}>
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
          <Text style={styles.sectionLabel}>All Scanned Items ({items.length})</Text>
          <FlatList
            data={items}
            keyExtractor={(item) => item.id}
            ListEmptyComponent={<Text style={styles.emptyText}>No items yet. Scan something in Live mode.</Text>}
            renderItem={({ item }) => (
              <View style={styles.row}>
                <View style={{ flex: 1 }}>
                  <Text style={styles.rowTitle}>{item.name}</Text>
                  <Text style={styles.rowMeta}>
                    {item.zone} • {item.mfdDate ? `MFD ${formatShortDate(item.mfdDate)} • ` : ''}
                    {item.expiryDate ? `Exp ${formatShortDate(item.expiryDate)}` : 'No expiry'}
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
            ListEmptyComponent={<Text style={styles.emptyText}>Nothing expiring in the next 2 days.</Text>}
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
                </Pressable>
              </View>
            )}
          />
        </View>
      )}

      <View style={styles.navBar}>
        {[
          { id: 'scan', label: 'Live Scan' },
          { id: 'inventory', label: `Inventory (${items.length})` },
          { id: 'alerts', label: `Alerts (${urgentItems.length})` },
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
    backgroundColor: 'rgba(15, 23, 20, 0.78)',
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 10,
  },
  bannerOk: { backgroundColor: 'rgba(20, 118, 79, 0.94)' },
  bannerText: { color: '#fff', fontSize: 13, fontWeight: '600', textAlign: 'center' },
  guideBox: {
    alignSelf: 'center',
    width: '82%',
    height: 110,
    borderRadius: 14,
    borderWidth: 2,
    borderColor: '#4ade80',
  },
  controlsRow: { flexDirection: 'row', justifyContent: 'space-between', gap: 10 },
  controlBtn: {
    backgroundColor: 'rgba(15, 23, 20, 0.78)',
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: 999,
  },
  controlBtnActive: { backgroundColor: '#c2410c' },
  controlText: { color: '#fff', fontWeight: '700', fontSize: 12 },
  sectionLabel: { fontSize: 14, fontWeight: '700', color: '#18211d', marginTop: 14, marginBottom: 8 },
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
  pill: { paddingHorizontal: 10, paddingVertical: 4, borderRadius: 999 },
  pillFresh: { backgroundColor: '#dcfce7' },
  pillSoon: { backgroundColor: '#fef3c7' },
  pillUrgent: { backgroundColor: '#fee2e2' },
  pillText: { fontSize: 11, fontWeight: '700', color: '#18211d' },
  removeText: { fontSize: 12, fontWeight: '700', color: '#145341' },
  navBar: {
    flexDirection: 'row',
    backgroundColor: '#fff',
    borderTopWidth: 1,
    borderTopColor: '#e2e8e4',
    paddingVertical: 8,
    paddingHorizontal: 10,
    gap: 8,
  },
  navItem: {
    flex: 1,
    paddingVertical: 10,
    borderRadius: 10,
    alignItems: 'center',
  },
  navItemActive: { backgroundColor: '#e6f4ef' },
  navText: { fontSize: 12, fontWeight: '600', color: '#5c6962' },
  navTextActive: { color: '#145341', fontWeight: '700' },
});
