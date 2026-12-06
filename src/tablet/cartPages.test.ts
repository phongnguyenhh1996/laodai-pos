import { describe, expect, it } from 'vitest';
import { cartPage, pageStarts, touchedLine } from './cartPages';

const BAR = 52;

describe('pageStarts', () => {
  it('vừa khung ⇒ một trang, không chừa chỗ thanh ▲▼', () => {
    // Figma GB7: 3 dòng 80 trong 254.
    expect(pageStarts([80, 80, 80], 254, BAR)).toEqual([0]);
  });

  it('không vừa ⇒ mỗi trang chừa thanh ▲▼', () => {
    // Figma GB8: 254 − 52 = 202 ⇒ 2 dòng 80 / trang.
    expect(pageStarts([80, 80, 80, 80, 80], 254, BAR)).toEqual([0, 2, 4]);
    // Đơn ship (GB: 162) ⇒ 1 dòng / trang.
    expect(pageStarts([80, 80, 80], 162, BAR)).toEqual([0, 1, 2]);
  });

  it('dòng cao thấp khác nhau (topping) ⇒ chia theo tổng chiều cao', () => {
    // Figma GBP8: 72 + 72 + 60 = 204 ≤ 272 − 52.
    expect(pageStarts([72, 72, 60, 72, 60], 272, BAR)).toEqual([0, 3]);
  });

  it('khung nhỏ hơn một dòng ⇒ vẫn một dòng / trang', () => {
    expect(pageStarts([80, 80], 60, BAR)).toEqual([0, 1]);
  });
});

describe('cartPage', () => {
  const five = [80, 80, 80, 80, 80];

  it('chưa đo được khung ⇒ hiện hết', () => {
    expect(cartPage(five, null, BAR, 4)).toEqual({ starts: [0], page: 0, start: 0, end: 5 });
  });

  it('giỏ trống', () => {
    expect(cartPage([], 254, BAR, 0)).toEqual({ starts: [0], page: 0, start: 0, end: 0 });
  });

  it('trang chứa dòng neo', () => {
    expect(cartPage(five, 254, BAR, 0)).toMatchObject({ page: 0, start: 0, end: 2 });
    expect(cartPage(five, 254, BAR, 3)).toMatchObject({ page: 1, start: 2, end: 4 });
    expect(cartPage(five, 254, BAR, 4)).toMatchObject({ page: 2, start: 4, end: 5, starts: [0, 2, 4] });
  });

  it('xóa dòng làm trang cuối trống ⇒ lùi một trang', () => {
    // Đang ở trang 3 (neo = dòng 4), xóa dòng 4 ⇒ còn 4 dòng.
    expect(cartPage([80, 80, 80, 80], 254, BAR, 4)).toMatchObject({ page: 1, start: 2, end: 4 });
  });

  it('neo âm ⇒ trang đầu', () => {
    expect(cartPage(five, 254, BAR, -1)).toMatchObject({ page: 0 });
  });

  it('khung co lại (bật Ship) ⇒ vẫn ở trang chứa dòng neo', () => {
    expect(cartPage(five, 162, BAR, 3)).toMatchObject({ page: 3, start: 3, end: 4 });
  });
});

describe('touchedLine', () => {
  const a = { id: 'a', qty: 1 };
  const b = { id: 'b', qty: 2 };

  it('dòng mới', () => {
    expect(touchedLine([a, b], [a, b, { id: 'c', qty: 1 }])).toBe(2);
  });

  it('trùng dòng đã có ⇒ dòng được cộng số lượng', () => {
    expect(touchedLine([a, b], [a, { id: 'b', qty: 3 }])).toBe(1);
  });

  it('không thêm gì', () => {
    expect(touchedLine([a, b], [a, b])).toBe(-1);
    expect(touchedLine([a, b], [a])).toBe(-1);
  });
});
