import { useSyncExternalStore } from 'react';
import { VOICE_TIMEOUT_MS, type VoiceOrderResult } from '@/domain/voiceOrder';
import { isVoiceAvailable, nativeVoice } from '@/voice/native';
import type { VoiceDevice } from '@/voice/voice';
import { supabase } from './supabase';

/**
 * Gọi món bằng giọng nói (SPEC 4.12): máy ghi âm / đọc to + edge function `voice-order`.
 * Chỉ app Android có plugin `LaodaiVoice` có `device`; không có ⇒ không có nút mic.
 */
export interface VoiceApi {
  /** Gửi file ghi âm (phiên `tablet`), nhận giỏ có cấu trúc. Lỗi / quá `VOICE_TIMEOUT_MS` ⇒ ném. */
  understand(audio: Blob): Promise<VoiceOrderResult>;
}

export interface Voice {
  device: VoiceDevice | null;
  api: VoiceApi;
}

export const supabaseVoiceApi: VoiceApi = {
  async understand(audio) {
    const body = new FormData();
    body.append('audio', audio, 'voice.m4a');
    const { data, error } = await supabase.functions.invoke<VoiceOrderResult>('voice-order', { body, timeout: VOICE_TIMEOUT_MS });
    if (error || !data || !Array.isArray(data.lines)) throw error ?? new Error('voice-order trả về rỗng');
    return data;
  },
};

let current: Voice = { device: isVoiceAvailable() ? nativeVoice() : null, api: supabaseVoiceApi };
const listeners = new Set<() => void>();

export function voice(): Voice {
  return current;
}

/** Test: thay bằng máy ghi âm / function giả (`null` ⇒ như PWA, không có mic). */
export function setVoice(v: Partial<Voice>): void {
  current = { ...current, ...v };
  for (const fn of listeners) fn();
}

const subscribe = (fn: () => void) => {
  listeners.add(fn);
  return () => void listeners.delete(fn);
};

export function useVoice(): Voice {
  return useSyncExternalStore(subscribe, voice);
}
