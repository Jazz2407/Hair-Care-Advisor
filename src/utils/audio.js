let audioCtx = null;

function getAudioContext() {
  if (typeof window === 'undefined') return null;
  const Ctx = window.AudioContext || window.webkitAudioContext;
  if (!Ctx) return null;
  if (!audioCtx) {
    audioCtx = new Ctx();
  }
  if (audioCtx.state === 'suspended') {
    audioCtx.resume().catch(() => {});
  }
  return audioCtx;
}

/**
 * Play crisp supermarket-style checkout tones using the Web Audio API.
 * kind: 'barcode' | 'date' | 'complete' | 'error'
 */
export function playCheckoutBeep(kind = 'barcode', enabled = true) {
  if (!enabled) return;
  const ctx = getAudioContext();
  if (!ctx) return;

  const now = ctx.currentTime;

  const tone = (freq, start, duration, gainVal = 0.14, type = 'sine') => {
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, start);
    gain.gain.setValueAtTime(0.0001, start);
    gain.gain.exponentialRampToValueAtTime(gainVal, start + 0.012);
    gain.gain.exponentialRampToValueAtTime(0.0001, start + duration);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(start);
    osc.stop(start + duration + 0.02);
  };

  if (kind === 'barcode') {
    tone(1480, now, 0.09, 0.13, 'triangle');
  } else if (kind === 'date') {
    tone(1174, now, 0.08, 0.11, 'sine');
    tone(1760, now + 0.085, 0.11, 0.13, 'sine');
  } else if (kind === 'complete') {
    tone(880, now, 0.07, 0.1, 'sine');
    tone(1320, now + 0.08, 0.12, 0.12, 'sine');
  } else if (kind === 'error') {
    tone(290, now, 0.16, 0.11, 'sawtooth');
  }
}

export function speakCue(text, enabled = true) {
  if (!enabled || typeof window === 'undefined' || !('speechSynthesis' in window)) {
    return;
  }
  try {
    window.speechSynthesis.cancel();
    const utter = new SpeechSynthesisUtterance(text);
    utter.rate = 1.05;
    utter.pitch = 1.02;
    utter.lang = 'en-IN';
    window.speechSynthesis.speak(utter);
  } catch {
    // Ignore browser speech synthesis failures
  }
}
