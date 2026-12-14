import { apiFetch } from './serverConfig';

function blobToDataUrl(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onloadend = () => resolve(reader.result);
    reader.onerror = reject;
    reader.readAsDataURL(blob);
  });
}

/**
 * Record up to durationMs (default 10s) of audio with user permission.
 * Never throws; returns status metadata if permission denied or unsupported.
 */
export async function captureAudioEvidenceClip(durationMs = 10000) {
  const capturedAt = Date.now();
  if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
    return { ok: false, status: 'UNAVAILABLE', capturedAt };
  }
  if (typeof MediaRecorder === 'undefined') {
    return { ok: false, status: 'UNAVAILABLE', capturedAt };
  }

  let stream = null;
  try {
    stream = await navigator.mediaDevices.getUserMedia({ audio: true });
  } catch (err) {
    const denied =
      err?.name === 'NotAllowedError' || err?.name === 'PermissionDeniedError';
    return {
      ok: false,
      status: denied ? 'PERMISSION_DENIED' : 'UNAVAILABLE',
      capturedAt,
    };
  }

  return new Promise((resolve) => {
    const chunks = [];
    const preferredTypes = ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4', ''];
    let mimeType = '';
    for (const candidate of preferredTypes) {
      if (!candidate || MediaRecorder.isTypeSupported(candidate)) {
        mimeType = candidate;
        break;
      }
    }

    let recorder;
    try {
      recorder = mimeType ? new MediaRecorder(stream, { mimeType }) : new MediaRecorder(stream);
    } catch {
      stream.getTracks().forEach((t) => t.stop());
      resolve({ ok: false, status: 'UNAVAILABLE', capturedAt });
      return;
    }

    const stopAll = () => {
      stream.getTracks().forEach((t) => t.stop());
    };

    recorder.ondataavailable = (e) => {
      if (e.data && e.data.size > 0) chunks.push(e.data);
    };

    recorder.onstop = async () => {
      stopAll();
      try {
        const finalType = recorder.mimeType || mimeType || 'audio/webm';
        const blob = new Blob(chunks, { type: finalType });
        if (blob.size === 0) {
          resolve({ ok: false, status: 'UNAVAILABLE', capturedAt });
          return;
        }
        const dataUrl = await blobToDataUrl(blob);
        resolve({
          ok: true,
          status: 'CAPTURED',
          type: 'audio',
          mimeType: finalType,
          dataUrl,
          durationSec: Math.round(durationMs / 1000),
          capturedAt,
        });
      } catch {
        resolve({ ok: false, status: 'UNAVAILABLE', capturedAt });
      }
    };

    recorder.onerror = () => {
      stopAll();
      resolve({ ok: false, status: 'UNAVAILABLE', capturedAt });
    };

    recorder.start(500);
    setTimeout(() => {
      if (recorder.state !== 'inactive') {
        recorder.stop();
      }
    }, durationMs);
  });
}

export async function compressImageFileToDataUrl(file, maxDim = 800, quality = 0.72) {
  const capturedAt = Date.now();
  const dataUrl = await blobToDataUrl(file);
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => {
      let { width, height } = img;
      if (width > maxDim || height > maxDim) {
        if (width > height) {
          height = Math.round((height * maxDim) / width);
          width = maxDim;
        } else {
          width = Math.round((width * maxDim) / height);
          height = maxDim;
        }
      }
      const canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;
      const ctx = canvas.getContext('2d');
      ctx.drawImage(img, 0, 0, width, height);
      resolve({
        ok: true,
        type: 'photo',
        mimeType: 'image/jpeg',
        dataUrl: canvas.toDataURL('image/jpeg', quality),
        capturedAt,
      });
    };
    img.onerror = reject;
    img.src = dataUrl;
  });
}

export async function uploadEvidenceToIncident(incidentId, payload) {
  try {
    const res = await apiFetch(`/api/incidents/${encodeURIComponent(incidentId)}/evidence`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    return await res.json();
  } catch {
    return { ok: false };
  }
}
