import { describe, expect, it } from 'vitest';
import { ASR_SAMPLE_RATE, downmix, resample, toPcm16k, type DecodedAudio } from './audio';

function decoded(sampleRate: number, channels: Float32Array[]): DecodedAudio {
  return {
    sampleRate,
    numberOfChannels: channels.length,
    length: channels[0].length,
    getChannelData: (c) => channels[c],
  };
}

describe('đổi mẫu âm thanh', () => {
  it('1 giây ở 44,1 kHz / 48 kHz / 8 kHz ⇒ đúng 16 000 mẫu', () => {
    for (const rate of [44_100, 48_000, 8_000]) {
      expect(resample(new Float32Array(rate), rate, ASR_SAMPLE_RATE)).toHaveLength(16_000);
    }
  });

  it('nội suy tuyến tính, giữ đầu đoạn; cùng tần số thì trả nguyên mảng', () => {
    const ramp = Float32Array.from({ length: 48 }, (_, i) => i / 48);
    const out = resample(ramp, 48_000, 16_000);
    expect(out).toHaveLength(16);
    expect(out[0]).toBe(0);
    expect(out[1]).toBeCloseTo(3 / 48);
    expect(resample(ramp, 16_000, 16_000)).toBe(ramp);
  });

  it('trộn kênh: trung bình; một kênh thì giữ nguyên', () => {
    const l = new Float32Array([1, 0.5, -1]);
    const r = new Float32Array([0, 0.5, 1]);
    expect(Array.from(downmix(decoded(16_000, [l, r])))).toEqual([0.5, 0.5, 0]);
    expect(downmix(decoded(16_000, [l]))).toBe(l);
  });
});

describe('toPcm16k', () => {
  it('giải mã file rồi ra mono 16 kHz', async () => {
    let got: ArrayBuffer | null = null;
    const pcm = await toPcm16k(new Blob([new Uint8Array([1, 2, 3])], { type: 'audio/mp4' }), async (data) => {
      got = data;
      return decoded(48_000, [new Float32Array(48_000 * 2), new Float32Array(48_000 * 2)]);
    });
    expect(got).not.toBeNull();
    expect(new Uint8Array(got!)).toEqual(new Uint8Array([1, 2, 3]));
    expect(pcm).toHaveLength(32_000);
  });

  it('giải mã lỗi ⇒ ném', async () => {
    await expect(
      toPcm16k(new Blob([]), async () => Promise.reject(new Error('EncodingError'))),
    ).rejects.toThrow('EncodingError');
  });
});
