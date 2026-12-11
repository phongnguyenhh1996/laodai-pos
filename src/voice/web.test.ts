// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { readAnnouncement } from './announce';
import { VoiceError } from './voice';
import { isWebVoiceAvailable, pickAudioType, webVoice } from './web';

class FakeRecorder {
  static supported = ['audio/webm;codecs=opus'];
  static isTypeSupported = (t: string) => FakeRecorder.supported.includes(t);
  static last: FakeRecorder | null = null;
  state: 'inactive' | 'recording' = 'inactive';
  mimeType: string;
  ondataavailable: ((e: { data: Blob }) => void) | null = null;
  onstop: (() => void) | null = null;
  constructor(
    readonly stream: unknown,
    readonly opts: { mimeType?: string; audioBitsPerSecond?: number },
  ) {
    this.mimeType = opts.mimeType ?? '';
    FakeRecorder.last = this;
  }
  start() {
    this.state = 'recording';
  }
  stop() {
    this.state = 'inactive';
    this.ondataavailable?.({ data: new Blob([new Uint8Array(500)]) });
    this.onstop?.();
  }
}

const track = { stop: vi.fn() };
const getUserMedia = vi.fn();

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal('MediaRecorder', FakeRecorder);
  Object.defineProperty(navigator, 'mediaDevices', { value: { getUserMedia }, configurable: true });
  getUserMedia.mockResolvedValue({ getTracks: () => [track] });
  track.stop.mockClear();
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('ghi âm trên trình duyệt', () => {
  it('chọn kiểu file theo thứ tự webm ⇒ mp4 ⇒ ogg', () => {
    expect(pickAudioType((t) => t === 'audio/mp4' || t === 'audio/webm;codecs=opus')).toBe('audio/webm;codecs=opus');
    expect(pickAudioType((t) => t === 'audio/mp4')).toBe('audio/mp4');
    expect(pickAudioType(() => false)).toBeUndefined();
  });

  it('chỉ có khi trang HTTPS / localhost', () => {
    vi.stubGlobal('isSecureContext', false);
    expect(isWebVoiceAvailable()).toBe(false);
    vi.stubGlobal('isSecureContext', true);
    expect(isWebVoiceAvailable()).toBe(true);
  });

  it('giữ – thả ⇒ file webm 32 kbps, tắt micro', async () => {
    const v = webVoice();
    await v.startRecording();
    expect(FakeRecorder.last?.opts).toEqual({ mimeType: 'audio/webm;codecs=opus', audioBitsPerSecond: 32_000 });
    vi.advanceTimersByTime(1500);
    const rec = await v.stopRecording();
    expect(rec.ms).toBe(1500);
    expect(rec.audio.type).toBe('audio/webm;codecs=opus');
    expect(rec.audio.size).toBe(500);
    expect(track.stop).toHaveBeenCalled();
    await expect(v.stopRecording()).rejects.toMatchObject({ code: 'not-recording' });
  });

  it('giữ dưới 0,4 giây ⇒ too-short', async () => {
    const v = webVoice();
    await v.startRecording();
    vi.advanceTimersByTime(200);
    await expect(v.stopRecording()).rejects.toMatchObject({ code: 'too-short' });
  });

  it('bị chặn quyền mic ⇒ permission; lỗi khác ⇒ failed', async () => {
    getUserMedia.mockRejectedValueOnce(Object.assign(new Error('x'), { name: 'NotAllowedError' }));
    await expect(webVoice().startRecording()).rejects.toMatchObject({ code: 'permission' });
    getUserMedia.mockRejectedValueOnce(Object.assign(new Error('x'), { name: 'NotFoundError' }));
    await expect(webVoice().startRecording()).rejects.toMatchObject({ code: 'failed' });
  });

  it('ghi đủ 30 giây ⇒ báo limit', async () => {
    const v = webVoice();
    const limit = vi.fn();
    v.onLimit(limit);
    await v.startRecording();
    vi.advanceTimersByTime(29_500);
    expect(limit).not.toHaveBeenCalled();
    vi.advanceTimersByTime(600);
    expect(limit).toHaveBeenCalled();
  });

  it('web không đọc to', async () => {
    await expect(webVoice().speak('Đã lưu')).rejects.toBeInstanceOf(VoiceError);
  });
});

describe('tin của quầy', () => {
  it('đọc tin "tạo đơn" / "đã lưu"; bỏ tin của chính máy này và tin sai dạng', () => {
    expect(readAnnouncement({ kind: 'said', text: 'Đã lưu: 1 Xôi gà', from: 'a' }, 'b')).toEqual({ kind: 'said', text: 'Đã lưu: 1 Xôi gà' });
    expect(readAnnouncement({ kind: 'created', from: 'a' }, 'b')).toEqual({ kind: 'created' });
    expect(readAnnouncement({ kind: 'created', from: 'b' }, 'b')).toBeNull();
    expect(readAnnouncement({ kind: 'said', text: '  ', from: 'a' }, 'b')).toBeNull();
    expect(readAnnouncement({ kind: 'paid', from: 'a' }, 'b')).toBeNull();
    expect(readAnnouncement(null, 'b')).toBeNull();
  });
});
