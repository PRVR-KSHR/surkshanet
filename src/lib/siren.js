import { triggerEmergencyHaptics } from './nativeBridge';

let sirenAudioEl = null;
let sirenBlobUrl = null;
let audioUnlocked = false;
let vibInterval = null;
let fallbackAudioCtx = null;

/**
 * Generate a 1.6s dual-tone emergency siren WAV Blob entirely in memory
 * (no external MP3 files needed, works offline on Android & iOS).
 */
function buildSirenWavUrl() {
  if (sirenBlobUrl) return sirenBlobUrl;

  const sampleRate = 22050;
  const durationSec = 1.6;
  const numSamples = Math.floor(sampleRate * durationSec);
  const buffer = new ArrayBuffer(44 + numSamples * 2);
  const view = new DataView(buffer);

  function writeStr(offset, str) {
    for (let i = 0; i < str.length; i += 1) {
      view.setUint8(offset + i, str.charCodeAt(i));
    }
  }

  // RIFF header
  writeStr(0, 'RIFF');
  view.setUint32(4, 36 + numSamples * 2, true);
  writeStr(8, 'WAVE');
  writeStr(12, 'fmt ');
  view.setUint32(16, 16, true); // PCM chunk size
  view.setUint16(20, 1, true); // PCM format
  view.setUint16(22, 1, true); // mono
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  writeStr(36, 'data');
  view.setUint32(40, numSamples * 2, true);

  let phase = 0;
  for (let i = 0; i < numSamples; i += 1) {
    const t = i / sampleRate;
    // Sweep smoothly between 680 Hz and 1180 Hz twice per cycle
    const lfo = 0.5 - 0.5 * Math.cos(2 * Math.PI * (t / durationSec));
    const freq = 680 + 500 * lfo;
    phase += (2 * Math.PI * freq) / sampleRate;
    const sample = Math.sin(phase) * 0.55 + Math.sin(phase * 2) * 0.12;
    view.setInt16(44 + i * 2, Math.max(-1, Math.min(1, sample)) * 32767, true);
  }

  const blob = new Blob([buffer], { type: 'audio/wav' });
  sirenBlobUrl = URL.createObjectURL(blob);
  return sirenBlobUrl;
}

function getOrCreateAudioElement() {
  if (!sirenAudioEl) {
    sirenAudioEl = document.createElement('audio');
    sirenAudioEl.src = buildSirenWavUrl();
    sirenAudioEl.loop = true;
    sirenAudioEl.preload = 'auto';
    sirenAudioEl.setAttribute('playsinline', '');
  }
  return sirenAudioEl;
}

/**
 * Call inside a direct user click handler (e.g. "START DUTY")
 * to unlock mobile audio playback for future incoming SOS alerts.
 */
export async function unlockSirenAudio() {
  try {
    const audio = getOrCreateAudioElement();
    audio.muted = true;
    await audio.play();
    audio.pause();
    audio.currentTime = 0;
    audio.muted = false;
    audioUnlocked = true;
  } catch {
    audioUnlocked = false;
  }

  try {
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (AudioCtx) {
      if (!fallbackAudioCtx) fallbackAudioCtx = new AudioCtx();
      if (fallbackAudioCtx.state === 'suspended') {
        await fallbackAudioCtx.resume();
      }
      audioUnlocked = true;
    }
  } catch {
    // ignore
  }

  return audioUnlocked;
}

export function isSirenUnlocked() {
  return audioUnlocked;
}

export function startSirenLoop() {
  const audio = getOrCreateAudioElement();
  audio.muted = false;
  audio.volume = 1.0;
  audio.currentTime = 0;

  audio.play().catch(() => {
    // Fallback brief oscillator tone if Audio element blocked
    try {
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      if (!AudioCtx) return;
      if (!fallbackAudioCtx) fallbackAudioCtx = new AudioCtx();
      if (fallbackAudioCtx.state === 'suspended') fallbackAudioCtx.resume();
    } catch {
      // ignore
    }
  });

  // Vibrate in strong emergency pattern while alert is active (native Haptics + web vibrate)
  triggerEmergencyHaptics();
  if (!vibInterval) {
    vibInterval = setInterval(() => {
      triggerEmergencyHaptics();
    }, 2500);
  }
}

export function stopSirenLoop() {
  if (sirenAudioEl) {
    try {
      sirenAudioEl.pause();
      sirenAudioEl.currentTime = 0;
    } catch {
      // ignore
    }
  }
  if (vibInterval) {
    clearInterval(vibInterval);
    vibInterval = null;
  }
  if ('vibrate' in navigator) {
    try {
      navigator.vibrate(0);
    } catch {
      // ignore
    }
  }
}

export function playTestChirp() {
  const audio = getOrCreateAudioElement();
  audio.muted = false;
  audio.volume = 0.7;
  audio.currentTime = 0;
  audio
    .play()
    .then(() => {
      setTimeout(() => {
        audio.pause();
        audio.currentTime = 0;
      }, 900);
    })
    .catch(() => {});
}
