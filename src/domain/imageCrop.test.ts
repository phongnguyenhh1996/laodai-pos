import { IMAGE_MAX_INPUT_BYTES, IMAGE_UNREADABLE, ImageError, checkImageInput, compressToLimit, coverCrop, coverSize, panFraction } from './imageCrop';

describe('checkImageInput', () => {
  it('nhận ảnh ≤ 15 MB, kể cả khi máy không gửi type', () => {
    expect(checkImageInput({ size: 3_000_000, type: 'image/jpeg' })).toBeNull();
    expect(checkImageInput({ size: IMAGE_MAX_INPUT_BYTES, type: 'image/heic' })).toBeNull();
    expect(checkImageInput({ size: 10, type: '' })).toBeNull();
  });

  it('từ chối ảnh > 15 MB và file không phải ảnh', () => {
    expect(checkImageInput({ size: IMAGE_MAX_INPUT_BYTES + 1, type: 'image/jpeg' })).toBe(IMAGE_UNREADABLE);
    expect(checkImageInput({ size: 100, type: 'application/pdf' })).toBe(IMAGE_UNREADABLE);
  });
});

describe('coverCrop (khung 4:3)', () => {
  it('ảnh dọc / vuông: giữ hết bề ngang, cắt bớt chiều cao, mặc định giữa', () => {
    expect(coverCrop(1000, 1000)).toEqual({ sx: 0, sy: 125, sw: 1000, sh: 750 });
    expect(coverCrop(3000, 4000)).toEqual({ sx: 0, sy: 875, sw: 3000, sh: 2250 });
  });

  it('ảnh rất ngang: giữ hết chiều cao, cắt bớt bề ngang', () => {
    expect(coverCrop(4000, 1500)).toEqual({ sx: 1000, sy: 0, sw: 2000, sh: 1500 });
  });

  it('ảnh đúng 4:3: không cắt gì, kéo cũng không lệch', () => {
    expect(coverCrop(1280, 960, 0, 1)).toEqual({ sx: 0, sy: 0, sw: 1280, sh: 960 });
  });

  it('vị trí 0 / 1 là sát mép, ngoài khoảng bị chặn lại', () => {
    expect(coverCrop(1000, 1000, 0.5, 0).sy).toBe(0);
    expect(coverCrop(1000, 1000, 0.5, 1).sy).toBe(250);
    expect(coverCrop(1000, 1000, 0.5, 7).sy).toBe(250);
    expect(coverCrop(4000, 1000, -1, 0.5).sx).toBe(0);
  });

  it('ảnh hỏng (kích thước 0) ⇒ lỗi không đọc được', () => {
    expect(() => coverCrop(0, 100)).toThrow(ImageError);
  });
});

describe('coverSize', () => {
  it('ảnh phủ kín khung rộng 1, cao 0.75', () => {
    expect(coverSize(1000, 1000)).toEqual({ w: 1, h: 1 });
    expect(coverSize(4000, 1500)).toEqual({ w: 2, h: 0.75 });
    expect(coverSize(1280, 960)).toEqual({ w: 1, h: 0.75 });
  });
});

describe('panFraction', () => {
  it('kéo ảnh sang phải / xuống ⇒ khung nhìn lùi về đầu, chặn ở 0..1', () => {
    expect(panFraction(0.5, 50, 200)).toBe(0.25);
    expect(panFraction(0.5, -50, 200)).toBe(0.75);
    expect(panFraction(0.5, 500, 200)).toBe(0);
    expect(panFraction(0.5, -500, 200)).toBe(1);
  });

  it('không có phần thừa ⇒ giữ nguyên', () => {
    expect(panFraction(0.5, 80, 0)).toBe(0.5);
  });
});

describe('compressToLimit', () => {
  it('lần đầu đủ nhỏ ⇒ dừng ngay', async () => {
    const qs: number[] = [];
    const out = await compressToLimit(async (q) => (qs.push(q), { size: 90_000, q }), 150_000, [0.8, 0.6]);
    expect(out.q).toBe(0.8);
    expect(qs).toEqual([0.8]);
  });

  it('vượt 150 KB ⇒ nén lại chất lượng thấp hơn đến khi đủ nhỏ', async () => {
    const sizes: Record<number, number> = { 0.8: 260_000, 0.6: 150_000, 0.4: 120_000 };
    const out = await compressToLimit(async (q) => ({ size: sizes[q], q }), 150_000, [0.8, 0.6, 0.4]);
    expect(out.q).toBe(0.4);
  });

  it('không lần nào đủ nhỏ ⇒ ImageError', async () => {
    await expect(compressToLimit(async () => ({ size: 999_999 }), 150_000, [0.8, 0.5])).rejects.toBeInstanceOf(ImageError);
  });
});
