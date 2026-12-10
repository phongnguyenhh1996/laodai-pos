import { Capacitor, registerPlugin, type PluginListenerHandle } from '@capacitor/core';
import { VoiceError, type VoiceDevice, type VoiceErrorCode } from './voice';

/**
 * Cầu nối tới plugin Java `LaodaiVoice` (android/app/src/main/java/.../LaodaiVoicePlugin.java):
 * ghi âm `MediaRecorder` ra m4a (trả base64), sự kiện `level` / `limit`, TTS `vi-VN`. Plugin không gọi HTTP.
 */
interface LaodaiVoicePlugin {
  startRecording(): Promise<void>;
  stopRecording(): Promise<{ ms: number; bytes: number; audio: string }>;
  cancelRecording(): Promise<void>;
  speak(opts: { text: string }): Promise<void>;
  addListener(event: 'level', fn: (e: { level: number }) => void): Promise<PluginListenerHandle>;
  addListener(event: 'limit', fn: () => void): Promise<PluginListenerHandle>;
}

export const PLUGIN = 'LaodaiVoice';

const LaodaiVoice = registerPlugin<LaodaiVoicePlugin>(PLUGIN);

const CODES: Record<string, VoiceErrorCode> = {
  PERMISSION: 'permission',
  TOO_SHORT: 'too-short',
  NOT_RECORDING: 'not-recording',
  NO_VI_VOICE: 'no-vi-voice',
};

/** Lỗi từ `call.reject(message, code)` của plugin ⇒ `VoiceError`. */
export function toVoiceError(e: unknown): VoiceError {
  const code = (e as { code?: unknown } | null)?.code;
  const message = e instanceof Error ? e.message : String(e);
  return new VoiceError((typeof code === 'string' && CODES[code]) || 'failed', message);
}

export function base64ToBlob(b64: string, type: string): Blob {
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new Blob([bytes], { type });
}

/** App Android có plugin giọng nói ⇒ có nút mic. APK cũ / PWA / trình duyệt ⇒ không. */
export function isVoiceAvailable(): boolean {
  try {
    return Capacitor.isNativePlatform() && Capacitor.isPluginAvailable(PLUGIN);
  } catch {
    return false;
  }
}

async function call<T>(p: () => Promise<T>): Promise<T> {
  try {
    return await p();
  } catch (e) {
    throw toVoiceError(e);
  }
}

function listen(h: Promise<PluginListenerHandle>): () => void {
  return () => void h.then((x) => x.remove());
}

export function nativeVoice(): VoiceDevice {
  return {
    startRecording: () => call(() => LaodaiVoice.startRecording()),
    stopRecording: () =>
      call(async () => {
        const r = await LaodaiVoice.stopRecording();
        return { ms: r.ms, audio: base64ToBlob(r.audio, 'audio/mp4') };
      }),
    cancelRecording: () => call(() => LaodaiVoice.cancelRecording()),
    speak: (text) => call(() => LaodaiVoice.speak({ text })),
    onLevel: (fn) => listen(LaodaiVoice.addListener('level', (e) => fn(e.level))),
    onLimit: (fn) => listen(LaodaiVoice.addListener('limit', fn)),
  };
}
