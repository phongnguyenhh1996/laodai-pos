/**
 * Phần máy của "gọi món bằng giọng nói" (SPEC 4.12): ghi âm + đọc to. Hai bản:
 * - plugin Capacitor `LaodaiVoice` (app Android, `native.ts`),
 * - giả (test / trình duyệt: trả bản ghi dựng sẵn, lưu lại câu đã đọc).
 * Không có plugin (APK cũ, PWA) ⇒ không có `VoiceDevice` ⇒ không có nút mic.
 */

export interface Recording {
  /** Thời gian giữ nút (ms). */
  ms: number;
  /** File m4a (AAC, 16 kHz, mono) để gửi lên `voice-order`. */
  audio: Blob;
}

export type VoiceErrorCode =
  /** Chưa cấp / từ chối quyền mic. */
  | 'permission'
  /** Giữ dưới 0,4 giây hoặc chưa ghi được khung âm nào. */
  | 'too-short'
  /** `stopRecording` khi không ghi. */
  | 'not-recording'
  /** Máy chưa cài giọng đọc tiếng Việt. */
  | 'no-vi-voice'
  | 'failed';

export class VoiceError extends Error {
  constructor(
    readonly code: VoiceErrorCode,
    message: string,
  ) {
    super(message);
    this.name = 'VoiceError';
  }
}

export interface VoiceDevice {
  /** Bắt đầu ghi (hỏi quyền mic lần đầu). Lỗi: `permission`, `failed`. */
  startRecording(): Promise<void>;
  /** Dừng và lấy file. Lỗi: `too-short`, `not-recording`, `failed`. */
  stopRecording(): Promise<Recording>;
  /** Bỏ bản ghi đang dở, không lấy file. */
  cancelRecording(): Promise<void>;
  /** Đọc to tiếng Việt, ngắt câu đang đọc. Lỗi: `no-vi-voice`, `failed`. */
  speak(text: string): Promise<void>;
  /** Biên độ lớn nhất 0–32767, mỗi 150 ms trong lúc ghi. Trả hàm hủy. */
  onLevel(fn: (level: number) => void): () => void;
  /** Ghi đủ 30 giây, máy tự dừng: xử lý như thả nút. Trả hàm hủy. */
  onLimit(fn: () => void): () => void;
}

export const MIN_RECORD_MS = 400;
export const MAX_RECORD_MS = 30_000;

/** Bản giả: `next` là kết quả của lần `stopRecording` tới; `spoken` lưu mọi câu đã đọc. */
export class FakeVoice implements VoiceDevice {
  recording = false;
  next: Recording | VoiceError = { ms: 1500, audio: new Blob([new Uint8Array([0])], { type: 'audio/mp4' }) };
  failStart: VoiceError | null = null;
  failSpeak: VoiceError | null = null;
  spoken: string[] = [];
  private levelFns = new Set<(level: number) => void>();
  private limitFns = new Set<() => void>();

  async startRecording() {
    if (this.failStart) throw this.failStart;
    this.recording = true;
  }
  async stopRecording() {
    if (!this.recording) throw new VoiceError('not-recording', 'Chưa ghi âm');
    this.recording = false;
    if (this.next instanceof VoiceError) throw this.next;
    return this.next;
  }
  async cancelRecording() {
    this.recording = false;
  }
  async speak(text: string) {
    if (this.failSpeak) throw this.failSpeak;
    this.spoken.push(text);
  }
  onLevel(fn: (level: number) => void) {
    this.levelFns.add(fn);
    return () => void this.levelFns.delete(fn);
  }
  onLimit(fn: () => void) {
    this.limitFns.add(fn);
    return () => void this.limitFns.delete(fn);
  }
  /** Giả lập mic nghe được âm lượng `level`. */
  emitLevel(level: number) {
    for (const fn of this.levelFns) fn(level);
  }
  /** Giả lập ghi đủ 30 giây. */
  reachLimit() {
    for (const fn of this.limitFns) fn();
  }
}
