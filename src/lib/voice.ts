import { useSyncExternalStore } from 'react';
import { VOICE_TIMEOUT_MS, type VoiceOrderResult } from '@/domain/voiceOrder';
import { playSoundTimes, stopSound } from '@/app/sound';
import { browserAsr } from '@/voice/asr/asr';
import { ANNOUNCE_EVENT, announceTopic, readAnnouncement, type VoiceBus } from '@/voice/announce';
import { isVoiceAvailable, nativeVoice } from '@/voice/native';
import type { VoiceDevice } from '@/voice/voice';
import { deviceVoiceApi, type VoiceApi, type VoiceServer } from '@/voice/understand';
import { isWebVoiceAvailable, webVoice } from '@/voice/web';
import { supabase } from './supabase';

export type { VoiceApi, VoiceServer } from '@/voice/understand';

/**
 * Gọi món bằng giọng nói (SPEC 4.12): máy ghi âm / đọc to + nhận giọng trên máy (TinyASR, ADR 0013) + edge function `voice-order`
 * + kênh báo "Đã lưu" của quầy.
 * App Android có plugin `LaodaiVoice` ⇒ ghi âm bằng plugin, đọc to được; trình duyệt ghi âm được ⇒ ghi bằng `MediaRecorder`, không đọc;
 * còn lại ⇒ không có `device`, không có nút mic.
 */
export interface Voice {
  device: VoiceDevice | null;
  /** `device` đọc to được (plugin native). Chỉ đọc khi đang ở bố cục tablet: xem `canSpeak`. */
  speaks: boolean;
  api: VoiceApi;
  bus: VoiceBus;
  /** Âm "tạo đơn" phát lặp (tablet báo điện thoại vừa tạo đơn); `stop` khi tablet bấm mic. */
  chime: Chime;
}

export interface Chime {
  play(times: number): Promise<void>;
  stop(): void;
}

export const audioChime: Chime = { play: (times) => playSoundTimes('created', times), stop: stopSound };

async function invokeVoiceOrder(body: FormData | { text: string }): Promise<VoiceOrderResult> {
  const { data, error } = await supabase.functions.invoke<VoiceOrderResult>('voice-order', { body, timeout: VOICE_TIMEOUT_MS });
  if (error || !data || !Array.isArray(data.lines)) throw error ?? new Error('voice-order trả về rỗng');
  return data;
}

/** `voice-order` (phiên `tablet`): chữ đã nhận trên máy, hoặc file ghi âm (Groq). */
export const supabaseVoiceServer: VoiceServer = {
  text: (text) => invokeVoiceOrder({ text }),
  audio(audio) {
    const body = new FormData();
    body.append('audio', audio, `voice.${audio.type.includes('webm') ? 'webm' : audio.type.includes('ogg') ? 'ogg' : 'm4a'}`);
    return invokeVoiceOrder(body);
  },
};

/** Bản thật: TinyASR dùng chung cả app (tạo trễ) + `voice-order`. */
export const supabaseVoiceApi: VoiceApi = deviceVoiceApi({ asr: browserAsr, server: supabaseVoiceServer });

/** Mã của trang này trong kênh báo (mỗi lần mở app một mã): bỏ tin của chính mình. */
const SELF = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;

/** REST broadcast lên kênh của quầy; nghe bằng websocket. Kênh trùng topic dùng chung một đối tượng (supabase-js) ⇒ không gỡ kênh đang nghe. */
export const supabaseVoiceBus: VoiceBus = {
  async announce(profileId, msg) {
    const topic = announceTopic(profileId);
    const listening = supabase.getChannels().find((c) => c.topic === `realtime:${topic}`);
    const ch = listening ?? supabase.channel(topic);
    try {
      await ch.httpSend(ANNOUNCE_EVENT, { ...msg, from: SELF });
    } finally {
      if (!listening) void supabase.removeChannel(ch);
    }
  },
  listen(profileId, fn) {
    const ch = supabase
      .channel(announceTopic(profileId))
      .on('broadcast', { event: ANNOUNCE_EVENT }, (msg: { payload?: unknown }) => {
        const m = readAnnouncement(msg.payload, SELF);
        if (m) fn(m);
      })
      .subscribe();
    return () => void supabase.removeChannel(ch);
  },
};

function pickDevice(): Pick<Voice, 'device' | 'speaks'> {
  if (isVoiceAvailable()) return { device: nativeVoice(), speaks: true };
  if (isWebVoiceAvailable()) return { device: webVoice(), speaks: false };
  return { device: null, speaks: false };
}

let current: Voice = { ...pickDevice(), api: supabaseVoiceApi, bus: supabaseVoiceBus, chime: audioChime };
const listeners = new Set<() => void>();

export function voice(): Voice {
  return current;
}

/** Test: thay bằng máy ghi âm / function / kênh giả (`device: null` ⇒ không có mic). Đổi `device` mà không nói `speaks` ⇒ đọc được như app Android. */
export function setVoice(v: Partial<Voice>): void {
  current = { ...current, ...('device' in v && !('speaks' in v) ? { speaks: !!v.device } : {}), ...v };
  for (const fn of listeners) fn();
}

const subscribe = (fn: () => void) => {
  listeners.add(fn);
  return () => void listeners.delete(fn);
};

export function useVoice(): Voice {
  return useSyncExternalStore(subscribe, voice);
}
