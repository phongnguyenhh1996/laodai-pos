import type { OrderItem } from '@/domain/types';

/**
 * Trang giỏ (glossary): dòng món chia trang vừa khung, không có thanh cuộn.
 * Trang hiện tại được giữ bằng một "dòng neo" (chỉ số dòng nằm trên trang đang xem) thay vì số trang,
 * để khung co / giãn (bật Ship, đổi điện thoại ↔ tablet) vẫn ở đúng các dòng đang xem.
 */
export interface CartPageView {
  /** Chỉ số dòng đầu của mỗi trang. */
  starts: number[];
  /** Trang đang xem, từ 0. */
  page: number;
  /** Các dòng hiện: `items.slice(start, end)`. */
  start: number;
  end: number;
}

/**
 * Chia trang tham lam theo chiều cao từng dòng. Vừa hết khung ⇒ một trang (không có thanh ▲▼);
 * không vừa ⇒ mỗi trang chừa chỗ cho thanh ▲▼ (`bar`), mỗi trang ít nhất một dòng.
 */
export function pageStarts(heights: readonly number[], available: number, bar: number): number[] {
  if (heights.reduce((s, h) => s + h, 0) <= available) return [0];
  const room = available - bar;
  const starts = [0];
  let used = 0;
  heights.forEach((h, i) => {
    if (used > 0 && used + h > room) {
      starts.push(i);
      used = 0;
    }
    used += h;
  });
  return starts;
}

/** Trang chứa dòng neo. Chưa đo được khung (`available` null, vd. jsdom) ⇒ một trang hiện hết. Neo quá cuối (vừa xóa dòng) ⇒ trang cuối. */
export function cartPage(heights: readonly number[], available: number | null, bar: number, anchor: number): CartPageView {
  const n = heights.length;
  if (available === null || n === 0) return { starts: [0], page: 0, start: 0, end: n };
  const starts = pageStarts(heights, available, bar);
  const a = Math.min(Math.max(anchor, 0), n - 1);
  let page = 0;
  while (page + 1 < starts.length && starts[page + 1] <= a) page++;
  return { starts, page, start: starts[page], end: starts[page + 1] ?? n };
}

/** Dòng vừa được thêm món vào (dòng mới, hoặc dòng trùng được cộng số lượng); -1 nếu không có. */
export function touchedLine(prev: readonly Pick<OrderItem, 'id' | 'qty'>[], next: readonly Pick<OrderItem, 'id' | 'qty'>[]): number {
  const before = new Map(prev.map((it) => [it.id, it.qty]));
  return next.findIndex((it) => {
    const q = before.get(it.id);
    return q === undefined || it.qty > q;
  });
}
