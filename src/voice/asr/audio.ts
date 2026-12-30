/**
 * File ghi âm (m4a của plugin / webm, mp4, ogg của `MediaRecorder`) ⇒ PCM float32 mono 16 kHz cho TinyASR.
 * Giải mã bằng `OfflineAudioContext` 16 kHz (trình duyệt tự đổi tần số mẫu khi giải mã), rồi trộn các kênh thành một.
 */

export const ASR_SAMPLE_RATE = 16_000;

/** Phần của `AudioBuffer` cần dùng. */
export interface DecodedAudio {
  sampleRate: number;
  numberOfChannels: number;
  length: number;
  getChannelData(channel: number): Float32Array;
}

export type DecodeAudio = (data: ArrayBuffer) => Promise<DecodedAudio>;

const browserDecode: DecodeAudio = (data) =>
  // Độ dài 1 mẫu: context này chỉ dùng để giải mã, không render.
  new OfflineAudioContext(1, 1, ASR_SAMPLE_RATE).decodeAudioData(data);

export async function toPcm16k(audio: Blob, decode: DecodeAudio = browserDecode): Promise<Float32Array> {
  const decoded = await decode(await audio.arrayBuffer());
  return resample(downmix(decoded), decoded.sampleRate, ASR_SAMPLE_RATE);
}

/** Trung bình các kênh. */
export function downmix(a: DecodedAudio): Float32Array {
  if (a.numberOfChannels === 1) return a.getChannelData(0);
  const out = new Float32Array(a.length);
  for (let c = 0; c < a.numberOfChannels; c++) {
    const ch = a.getChannelData(c);
    for (let i = 0; i < a.length; i++) out[i] += ch[i] / a.numberOfChannels;
  }
  return out;
}

/**
 * Đổi tần số mẫu bằng nội suy tuyến tính. Chỉ là dự phòng khi trình duyệt không giải mã ra đúng 16 kHz;
 * thường `from === to` và trả nguyên mảng.
 */
export function resample(pcm: Float32Array, from: number, to: number): Float32Array {
  if (from === to) return pcm;
  const n = Math.round((pcm.length * to) / from);
  const out = new Float32Array(n);
  const step = from / to;
  for (let i = 0; i < n; i++) {
    const x = i * step;
    const j = Math.floor(x);
    const a = pcm[j] ?? 0;
    const b = pcm[j + 1] ?? a;
    out[i] = a + (b - a) * (x - j);
  }
  return out;
}
