import { MAX_RECORD_MS, MIN_RECORD_MS, VoiceError, type Recording, type VoiceDevice } from './voice';

/**
 * Ghi âm trên trình duyệt / PWA / APK chưa có plugin (SPEC 4.12): `getUserMedia` + `MediaRecorder`, 32 kbps.
 * Chrome ghi `audio/webm;codecs=opus`, Safari `audio/mp4`; `voice-order` nhận cả hai.
 * Thanh âm lượng: biên độ lớn nhất (quy về 0–32767 như plugin) mỗi 150 ms từ `AnalyserNode`. Tự dừng ở 30 giây.
 * Web **không đọc to** (chỉ tablet chạy app Android đọc): `speak` luôn lỗi.
 */

/** Thứ tự ưu tiên kiểu file; trình duyệt không hỗ trợ kiểu nào ⇒ để `MediaRecorder` tự chọn. */
export const WEB_AUDIO_TYPES = ['audio/webm;codecs=opus', 'audio/mp4', 'audio/ogg;codecs=opus'];
const LEVEL_MS = 150;
const BITRATE = 32_000;

/** Trình duyệt ghi âm được (HTTPS / localhost, có `MediaRecorder`). */
export function isWebVoiceAvailable(): boolean {
  return (
    typeof window !== 'undefined' &&
    window.isSecureContext === true &&
    typeof MediaRecorder !== 'undefined' &&
    typeof navigator !== 'undefined' &&
    typeof navigator.mediaDevices?.getUserMedia === 'function'
  );
}

export function pickAudioType(isSupported: (t: string) => boolean): string | undefined {
  return WEB_AUDIO_TYPES.find((t) => {
    try {
      return isSupported(t);
    } catch {
      return false;
    }
  });
}

interface Session {
  stream: MediaStream;
  recorder: MediaRecorder;
  chunks: Blob[];
  type: string;
  at: number;
  stopped: Promise<void>;
  ctx: AudioContext | null;
  timers: ReturnType<typeof setInterval>[];
}

export function webVoice(): VoiceDevice {
  let cur: Session | null = null;
  const levelFns = new Set<(level: number) => void>();
  const limitFns = new Set<() => void>();

  function end(s: Session) {
    for (const t of s.timers) clearInterval(t);
    for (const t of s.stream.getTracks()) t.stop();
    void s.ctx?.close().catch(() => undefined);
    if (cur === s) cur = null;
  }

  function meter(s: Session) {
    const Ctx = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!Ctx) return;
    try {
      const ctx = new Ctx();
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 1024;
      ctx.createMediaStreamSource(s.stream).connect(analyser);
      const buf = new Uint8Array(analyser.fftSize);
      s.ctx = ctx;
      s.timers.push(
        setInterval(() => {
          analyser.getByteTimeDomainData(buf);
          let peak = 0;
          for (const v of buf) peak = Math.max(peak, Math.abs(v - 128));
          const level = Math.round((peak / 128) * 32767);
          for (const fn of levelFns) fn(level);
        }, LEVEL_MS),
      );
    } catch {
      // Không có thanh âm lượng thì vẫn ghi được.
    }
  }

  return {
    async startRecording() {
      if (cur) end(cur);
      let stream: MediaStream;
      try {
        stream = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true } });
      } catch (e) {
        const name = (e as { name?: string } | null)?.name;
        if (name === 'NotAllowedError' || name === 'SecurityError' || name === 'PermissionDeniedError') throw new VoiceError('permission', 'Cần quyền mic');
        throw new VoiceError('failed', 'Không mở được micro');
      }
      const type = pickAudioType((t) => MediaRecorder.isTypeSupported(t));
      let recorder: MediaRecorder;
      try {
        recorder = new MediaRecorder(stream, { ...(type ? { mimeType: type } : {}), audioBitsPerSecond: BITRATE });
      } catch {
        for (const t of stream.getTracks()) t.stop();
        throw new VoiceError('failed', 'Trình duyệt không ghi âm được');
      }
      const chunks: Blob[] = [];
      recorder.ondataavailable = (e) => {
        if (e.data.size > 0) chunks.push(e.data);
      };
      const stopped = new Promise<void>((resolve) => {
        recorder.onstop = () => resolve();
      });
      const s: Session = { stream, recorder, chunks, type: recorder.mimeType || type || 'audio/webm', at: Date.now(), stopped, ctx: null, timers: [] };
      cur = s;
      recorder.start(250);
      meter(s);
      s.timers.push(
        setInterval(() => {
          if (cur === s && Date.now() - s.at >= MAX_RECORD_MS) for (const fn of limitFns) fn();
        }, 250),
      );
    },
    async stopRecording(): Promise<Recording> {
      const s = cur;
      if (!s) throw new VoiceError('not-recording', 'Chưa ghi âm');
      const ms = Date.now() - s.at;
      if (s.recorder.state !== 'inactive') s.recorder.stop();
      await s.stopped;
      end(s);
      const audio = new Blob(s.chunks, { type: s.type });
      if (ms < MIN_RECORD_MS || audio.size === 0) throw new VoiceError('too-short', 'Giữ nút lâu hơn khi nói');
      return { ms, audio };
    },
    async cancelRecording() {
      const s = cur;
      if (!s) return;
      if (s.recorder.state !== 'inactive') s.recorder.stop();
      end(s);
    },
    async speak() {
      throw new VoiceError('failed', 'Máy này không đọc to');
    },
    onLevel(fn) {
      levelFns.add(fn);
      return () => void levelFns.delete(fn);
    },
    onLimit(fn) {
      limitFns.add(fn);
      return () => void limitFns.delete(fn);
    },
  };
}
