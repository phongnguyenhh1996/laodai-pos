import { beforeEach, describe, expect, it, vi } from 'vitest';

const plugin = vi.hoisted(() => ({
  startRecording: vi.fn(),
  stopRecording: vi.fn(),
  cancelRecording: vi.fn(),
  speak: vi.fn(),
  addListener: vi.fn(),
}));
const cap = vi.hoisted(() => ({ native: true, plugins: new Set<string>(['LaodaiVoice']) }));

vi.mock('@capacitor/core', () => ({
  registerPlugin: () => plugin,
  Capacitor: {
    isNativePlatform: () => cap.native,
    isPluginAvailable: (n: string) => cap.plugins.has(n),
  },
}));

import { base64ToBlob, isVoiceAvailable, nativeVoice, toVoiceError } from './native';
import { FakeVoice, VoiceError } from './voice';

const reject = (message: string, code?: string) => Object.assign(new Error(message), code ? { code } : {});

beforeEach(() => {
  vi.resetAllMocks();
  cap.native = true;
  cap.plugins = new Set(['LaodaiVoice']);
});

describe('isVoiceAvailable', () => {
  it('chỉ có khi là app native và có plugin LaodaiVoice', () => {
    expect(isVoiceAvailable()).toBe(true);
    cap.plugins = new Set(['LaodaiPrinter']); // APK cũ
    expect(isVoiceAvailable()).toBe(false);
    cap.native = false; // PWA
    cap.plugins = new Set(['LaodaiVoice']);
    expect(isVoiceAvailable()).toBe(false);
  });
});

describe('toVoiceError', () => {
  it('đổi mã reject của plugin sang mã của web, mã lạ ⇒ failed', () => {
    expect(toVoiceError(reject('Cần cấp quyền mic', 'PERMISSION'))).toMatchObject({ code: 'permission', message: 'Cần cấp quyền mic' });
    expect(toVoiceError(reject('Giữ nút lâu hơn khi nói', 'TOO_SHORT')).code).toBe('too-short');
    expect(toVoiceError(reject('x', 'NOT_RECORDING')).code).toBe('not-recording');
    expect(toVoiceError(reject('x', 'NO_VI_VOICE')).code).toBe('no-vi-voice');
    expect(toVoiceError(reject('x', 'FAILED')).code).toBe('failed');
    expect(toVoiceError(reject('x')).code).toBe('failed');
    expect(toVoiceError('chuỗi')).toMatchObject({ code: 'failed', message: 'chuỗi' });
  });
});

describe('nativeVoice', () => {
  it('stopRecording: base64 ⇒ Blob audio/mp4', async () => {
    plugin.stopRecording.mockResolvedValue({ ms: 1200, bytes: 3, audio: btoa('\x00\x01\xff') });
    const r = await nativeVoice().stopRecording();
    expect(r.ms).toBe(1200);
    expect(r.audio.type).toBe('audio/mp4');
    expect([...new Uint8Array(await r.audio.arrayBuffer())]).toEqual([0, 1, 255]);
  });

  it('lỗi plugin ⇒ VoiceError', async () => {
    plugin.stopRecording.mockRejectedValue(reject('Giữ nút lâu hơn khi nói', 'TOO_SHORT'));
    plugin.startRecording.mockRejectedValue(reject('Cần cấp quyền mic', 'PERMISSION'));
    plugin.speak.mockRejectedValue(reject('Máy chưa có giọng đọc tiếng Việt', 'NO_VI_VOICE'));
    const v = nativeVoice();
    await expect(v.stopRecording()).rejects.toMatchObject({ name: 'VoiceError', code: 'too-short' });
    await expect(v.startRecording()).rejects.toMatchObject({ code: 'permission' });
    await expect(v.speak('Đã lưu')).rejects.toMatchObject({ code: 'no-vi-voice' });
  });

  it('speak gửi đúng câu; onLevel / onLimit nghe sự kiện và hủy được', async () => {
    plugin.speak.mockResolvedValue(undefined);
    const remove = vi.fn();
    const handlers: Record<string, (e?: { level: number }) => void> = {};
    plugin.addListener.mockImplementation((ev: string, fn: (e?: { level: number }) => void) => {
      handlers[ev] = fn;
      return Promise.resolve({ remove });
    });
    const v = nativeVoice();
    await v.speak('Đã lưu: 2 xôi mặn');
    expect(plugin.speak).toHaveBeenCalledWith({ text: 'Đã lưu: 2 xôi mặn' });

    const levels: number[] = [];
    const offLevel = v.onLevel((l) => levels.push(l));
    let limited = 0;
    const offLimit = v.onLimit(() => limited++);
    handlers.level!({ level: 1234 });
    handlers.limit!();
    expect(levels).toEqual([1234]);
    expect(limited).toBe(1);
    offLevel();
    offLimit();
    await Promise.resolve();
    expect(remove).toHaveBeenCalledTimes(2);
  });
});

describe('base64ToBlob', () => {
  it('rỗng ⇒ Blob 0 byte', () => {
    expect(base64ToBlob('', 'audio/mp4').size).toBe(0);
  });
});

describe('FakeVoice', () => {
  it('ghi rồi dừng trả bản ghi dựng sẵn; dừng khi không ghi ⇒ not-recording', async () => {
    const v = new FakeVoice();
    await expect(v.stopRecording()).rejects.toMatchObject({ code: 'not-recording' });
    await v.startRecording();
    expect((await v.stopRecording()).ms).toBe(1500);
    v.next = new VoiceError('too-short', 'Giữ nút lâu hơn khi nói');
    await v.startRecording();
    await expect(v.stopRecording()).rejects.toMatchObject({ code: 'too-short' });
  });

  it('lưu câu đã đọc, phát sự kiện level / limit', async () => {
    const v = new FakeVoice();
    await v.speak('Đã lưu');
    expect(v.spoken).toEqual(['Đã lưu']);
    const seen: number[] = [];
    const off = v.onLevel((l) => seen.push(l));
    v.emitLevel(5);
    off();
    v.emitLevel(6);
    expect(seen).toEqual([5]);
    let n = 0;
    v.onLimit(() => n++);
    v.reachLimit();
    expect(n).toBe(1);
  });
});
