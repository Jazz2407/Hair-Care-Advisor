# FreshBeep Mobile (Zero-Tap Live Counter)

A native **React Native (Expo)** companion app built for the **zero-tap grocery counter** experience:

> *Show paneer → **Beep + speak!** → Show honey → **Beep + speak!** → Done.*

It directly reuses the shared, tested Indian date and label parsers from [`../src/utils/dateParser.js`](../src/utils/dateParser.js) and [`../src/utils/scannerHelpers.js`](../src/utils/scannerHelpers.js).

## What's Included
- **Continuous Zero-Tap Live Scanner** (`expo-camera` with `autofocus="on"`, Back/Front flip, Torch/Light toggle, EAN-13/EAN-8/UPC/Code-128/Code-39/QR scanning).
- **Cooldown & Deduplication Controller** (`src/utils/zeroTapController.js`) so holding the same product in front of the camera never double-adds.
- **Voice + Haptic Feedback** (`expo-speech` + `expo-haptics`) so you don't even have to look at the screen.
- **Automatic 2-Day Morning Expiry Alerts** (`expo-notifications` at `09:00` local time, 2 days before expiry).
- **Local-First Inventory** (`AsyncStorage`).

## Run on Your Phone
```bash
cd mobile
npm install
npx expo start
```
Scan the QR code with **Expo Go** on Android or iOS.

## Upgrade to On-Device Google ML Kit v2 / Apple Vision OCR (~50–310 ms)
`expo-camera` handles instant live barcodes & QR codes in Expo Go out of the box. For **~50–310 ms zero-tap live video text OCR** (reading `MFD`, `EXP`, `Use by 36 months` with zero button taps), switch to an **EAS Dev Client** build with:
- `react-native-vision-camera`
- `react-native-vision-camera-ocr-plus` (Google ML Kit Text Recognition v2 on Android + Apple Vision on iOS)

Pass the recognized text straight into `handleLiveDetection({ ocrText })` — cooldown, `MFD + 12/24/36 months` calculation, MRP parsing, TTS cues, and 2-day alerts already work automatically.

## Run Unit Tests
```bash
cd mobile
npm test
```
