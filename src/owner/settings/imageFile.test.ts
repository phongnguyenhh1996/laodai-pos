// @vitest-environment jsdom
// renderCrop: nén WebP; trình duyệt không nén được WebP (Safari / iPhone: toBlob trả PNG) ⇒ nén JPEG.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { renderCrop, type LoadedImage } from './imageFile';

const image = { img: {} as HTMLImageElement, url: 'blob:x', width: 1200, height: 900, release: () => undefined } as LoadedImage;

/** Canvas giả: `encode(type)` trả loại file trình duyệt thật sự cho ra. */
function fakeCanvas(encode: (type: string) => string | null) {
  const calls: string[] = [];
  const canvas = {
    width: 0,
    height: 0,
    getContext: () => ({ drawImage: () => undefined, imageSmoothingQuality: 'low' }),
    toBlob: (cb: (b: Blob | null) => void, type: string) => {
      calls.push(type);
      const out = encode(type);
      cb(out ? new Blob([new Uint8Array(1000)], { type: out }) : null);
    },
  };
  const real = document.createElement.bind(document);
  vi.spyOn(document, 'createElement').mockImplementation((tag: string) => (tag === 'canvas' ? (canvas as unknown as HTMLCanvasElement) : real(tag)));
  return calls;
}

afterEach(() => vi.restoreAllMocks());

describe('renderCrop', () => {
  it('trình duyệt nén được WebP ⇒ WebP', async () => {
    const calls = fakeCanvas((t) => t);
    expect((await renderCrop(image, 0.5, 0.5)).type).toBe('image/webp');
    expect(calls).toEqual(['image/webp']);
  });

  it('không nén được WebP (iPhone trả PNG) ⇒ JPEG', async () => {
    const calls = fakeCanvas((t) => (t === 'image/webp' ? 'image/png' : t));
    expect((await renderCrop(image, 0.5, 0.5)).type).toBe('image/jpeg');
    expect(calls).toEqual(['image/webp', 'image/jpeg']);
  });

  it('không nén được gì ⇒ báo lỗi', async () => {
    fakeCanvas(() => 'image/png');
    await expect(renderCrop(image, 0.5, 0.5)).rejects.toThrow('Máy không nén được ảnh');
  });
});
