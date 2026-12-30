/**
 * Một lượt gọi món bằng giọng nói sau khi thả nút (SPEC 4.12, ADR 0013): file ghi âm ⇒ giỏ có cấu trúc.
 * TinyASR `ready` ⇒ nhận dạng trên máy (ưu tiên tên món của quầy) ⇒ gửi chữ lên `voice-order`.
 * Không sẵn sàng / lỗi / chữ rỗng / quá `ASR_TIMEOUT_MS` ⇒ gửi file ghi âm (Groq) như cũ, nếu bật `ASR_FALLBACK`.
 */
import type { VoiceOrderResult } from '@/domain/voiceOrder';
import { sttPrompt, type VoiceMenu } from '../../supabase/functions/_shared/voice-order';
import type { Asr } from './asr/asr';
import { toPcm16k } from './asr/audio';
import { ASR_FALLBACK, ASR_ON_DEVICE, ASR_TIMEOUT_MS } from './asr/files';

/** Edge function `voice-order` (phiên `tablet`). Lỗi / quá giờ ⇒ ném. */
export interface VoiceServer {
  /** Máy đã tự nhận giọng ⇒ JSON `{ text }`. */
  text(text: string): Promise<VoiceOrderResult>;
  /** Dự phòng ⇒ multipart `audio` (Groq). */
  audio(audio: Blob): Promise<VoiceOrderResult>;
}

export interface VoiceApi {
  /** File ghi âm + menu của quầy trên máy (dựng `set_context`) ⇒ giỏ có cấu trúc. Lỗi ⇒ ném. */
  understand(audio: Blob, menu: VoiceMenu): Promise<VoiceOrderResult>;
  /** Bắt đầu tải nền mô hình (màn Bán hàng mở trên máy có mic). Không ném. */
  preload(): void;
}

export interface DeviceVoiceOptions {
  /** Lấy TinyASR lúc cần (tạo trễ: không kiểm máy / tải gì khi chỉ import). */
  asr: () => Asr;
  server: VoiceServer;
  toPcm?: (audio: Blob) => Promise<Float32Array>;
  onDevice?: boolean;
  fallback?: boolean;
  timeoutMs?: number;
}

export class AsrUnavailableError extends Error {
  constructor() {
    super('Máy không nhận được giọng nói');
    this.name = 'AsrUnavailableError';
  }
}

function withTimeout<T>(p: Promise<T>, ms: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const t = setTimeout(() => reject(new Error('asr_timeout')), ms);
    p.then(
      (v) => {
        clearTimeout(t);
        resolve(v);
      },
      (e: unknown) => {
        clearTimeout(t);
        reject(e instanceof Error ? e : new Error(String(e)));
      },
    );
  });
}

export function deviceVoiceApi({
  asr,
  server,
  toPcm = toPcm16k,
  onDevice = ASR_ON_DEVICE,
  fallback = ASR_FALLBACK,
  timeoutMs = ASR_TIMEOUT_MS,
}: DeviceVoiceOptions): VoiceApi {
  /** Chữ nghe được trên máy; '' nếu không dùng được đường trên máy lượt này. */
  const heard = async (audio: Blob, menu: VoiceMenu): Promise<string> => {
    if (!onDevice) return '';
    const a = asr();
    if (a.status !== 'ready') {
      // Chưa tải / tải lỗi lần trước ⇒ thử tải nền cho lượt sau; lượt này đi Groq.
      void a.load();
      return '';
    }
    try {
      const text = await withTimeout(
        toPcm(audio).then((pcm) => a.transcribe(pcm, sttPrompt(menu))),
        timeoutMs,
      );
      return text.trim();
    } catch (err) {
      console.warn('TinyASR: lượt này gửi file ghi âm', err);
      return '';
    }
  };

  return {
    preload() {
      if (onDevice) void asr().load();
    },
    async understand(audio, menu) {
      const text = await heard(audio, menu);
      if (text) return server.text(text);
      if (!fallback) throw new AsrUnavailableError();
      return server.audio(audio);
    },
  };
}
