import { afterEach, describe, expect, it, vi } from 'vitest';
import { EMPTY_VOICE_MENU, type VoiceMenu, type VoiceOrderResult } from '@/domain/voiceOrder';
import { FakeAsr } from './asr/asr';
import { AsrUnavailableError, deviceVoiceApi, type DeviceVoiceOptions } from './understand';

const result = (text: string): VoiceOrderResult => ({ text, lines: [], dropped: [], dine_type: null, table: null });
const menu: VoiceMenu = { ...EMPTY_VOICE_MENU, products: [{ id: 'p', name: 'Xôi pate' }], tables: ['5'] };
const audio = new Blob(['x'], { type: 'audio/mp4' });

function setup(over: Partial<DeviceVoiceOptions> = {}) {
  const asr = new FakeAsr();
  const server = {
    text: vi.fn(async (t: string) => result(t)),
    audio: vi.fn(async () => result('groq')),
  };
  const api = deviceVoiceApi({ asr: () => asr, server, toPcm: async () => new Float32Array(8000), onDevice: true, fallback: true, timeoutMs: 5000, ...over });
  return { asr, server, api };
}

afterEach(() => {
  vi.useRealTimers();
});

describe('deviceVoiceApi', () => {
  it('ready ⇒ nhận dạng trên máy với ngữ cảnh sttPrompt (tên món, bàn), gửi chữ đã cắt khoảng trắng', async () => {
    const { asr, server, api } = setup();
    asr.next = '  hai xôi pate  ';
    await expect(api.understand(audio, menu)).resolves.toMatchObject({ text: 'hai xôi pate' });
    expect(server.audio).not.toHaveBeenCalled();
    expect(asr.calls).toEqual([{ samples: 8000, context: 'Bàn số 5, 2 xôi pate.' }]);
  });

  it('chưa tải / tải lỗi ⇒ gửi file, thử tải lại nền cho lượt sau', async () => {
    const { asr, server, api } = setup();
    asr.status = 'failed';
    asr.loadsTo = 'ready';
    await expect(api.understand(audio, menu)).resolves.toMatchObject({ text: 'groq' });
    expect(server.audio).toHaveBeenCalledWith(audio);
    expect(asr.status).toBe('ready');
    await api.understand(audio, menu);
    expect(server.text).toHaveBeenCalledTimes(1);
  });

  it('giải mã file lỗi ⇒ gửi file', async () => {
    const { server, api } = setup({ toPcm: () => Promise.reject(new Error('EncodingError')) });
    await api.understand(audio, menu);
    expect(server.audio).toHaveBeenCalledTimes(1);
    expect(server.text).not.toHaveBeenCalled();
  });

  it('quá hạn ⇒ gửi file', async () => {
    vi.useFakeTimers();
    const { asr, server, api } = setup({ timeoutMs: 100 });
    asr.delay = new Promise(() => undefined);
    const p = api.understand(audio, menu);
    await vi.advanceTimersByTimeAsync(100);
    await expect(p).resolves.toMatchObject({ text: 'groq' });
    expect(server.text).not.toHaveBeenCalled();
  });

  it('tắt ASR_ON_DEVICE ⇒ luôn gửi file, không tải mô hình', async () => {
    const { asr, server, api } = setup({ onDevice: false });
    asr.status = 'idle';
    asr.loadsTo = 'ready';
    api.preload();
    await api.understand(audio, menu);
    expect(asr.status).toBe('idle');
    expect(asr.calls).toEqual([]);
    expect(server.audio).toHaveBeenCalledTimes(1);
  });

  it('tắt ASR_FALLBACK ⇒ không nhận được trên máy thì ném, không gửi file', async () => {
    const { asr, server, api } = setup({ fallback: false });
    asr.next = '';
    await expect(api.understand(audio, menu)).rejects.toBeInstanceOf(AsrUnavailableError);
    expect(server.audio).not.toHaveBeenCalled();
  });

  it('lỗi server ở đường chữ ⇒ ném (không gửi lại file)', async () => {
    const { server, api } = setup();
    server.text.mockRejectedValueOnce(new Error('jev_timeout'));
    await expect(api.understand(audio, menu)).rejects.toThrow('jev_timeout');
    expect(server.audio).not.toHaveBeenCalled();
  });

  it('preload ⇒ tải nền', async () => {
    const { asr, api } = setup();
    asr.status = 'idle';
    asr.loadsTo = 'ready';
    api.preload();
    await Promise.resolve();
    expect(asr.status).toBe('ready');
  });
});
