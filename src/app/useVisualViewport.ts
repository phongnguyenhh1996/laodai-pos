import { useEffect, useState } from 'react';

/** Phần màn đang thấy được (trừ bàn phím ảo): mép trên và chiều cao, px. `keyboard`: thấp hơn hẳn lúc cao nhất ⇒ bàn phím đang mở. */
export interface ViewportBox {
  top: number;
  height: number;
  keyboard: boolean;
}

/** Co quá mức này so với lúc cao nhất (cùng bề rộng) ⇒ coi là bàn phím ảo. Thanh địa chỉ trình duyệt ẩn / hiện chỉ ~60. */
const KEYBOARD_MIN = 120;

/**
 * Theo dõi `visualViewport` khi `on`: bàn phím ảo mở thì chiều cao co lại (cả khi trình duyệt không co layout viewport).
 * Không có `visualViewport` (jsdom, WebView quá cũ) hoặc `on` = false ⇒ null: dùng bố cục `fixed inset-0` thường.
 */
export function useVisualViewport(on: boolean): ViewportBox | null {
  const [box, setBox] = useState<ViewportBox | null>(null);
  useEffect(() => {
    const vv = typeof window === 'undefined' ? undefined : window.visualViewport;
    if (!on || !vv) {
      setBox(null);
      return;
    }
    // Cao nhất đã thấy theo bề rộng (xoay máy đổi bề rộng ⇒ đo lại). Không dùng innerHeight: Android `adjustResize`
    // / `interactive-widget=resizes-content` co cả layout viewport khi mở bàn phím.
    let width = vv.width;
    let tallest = vv.height;
    const update = () => {
      if (vv.width !== width) {
        width = vv.width;
        tallest = vv.height;
      }
      tallest = Math.max(tallest, vv.height);
      const next: ViewportBox = { top: Math.round(vv.offsetTop), height: Math.round(vv.height), keyboard: tallest - vv.height > KEYBOARD_MIN };
      setBox((prev) => (prev && prev.top === next.top && prev.height === next.height && prev.keyboard === next.keyboard ? prev : next));
    };
    update();
    vv.addEventListener('resize', update);
    vv.addEventListener('scroll', update);
    return () => {
      vv.removeEventListener('resize', update);
      vv.removeEventListener('scroll', update);
    };
  }, [on]);
  return box;
}
