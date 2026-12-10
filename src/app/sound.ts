/**
 * Âm báo ngắn cho thao tác ở quầy: file mp3 trong `public/sounds` (precache cùng PWA ⇒ phát được khi mất mạng).
 * Trình duyệt không phát được (môi trường test, chặn autoplay…) ⇒ im lặng, không bao giờ làm hỏng luồng bán.
 */
export type SoundKind = 'created' | 'paid';

const FILES: Record<SoundKind, string> = {
  created: '/sounds/order-created.mp3', // tạo đơn: tiếng thông báo
  paid: '/sounds/order-paid.mp3', // hoàn tất (đã thu tiền): tiếng máy tính tiền
};

const cache = new Map<SoundKind, HTMLAudioElement>();

function element(kind: SoundKind): HTMLAudioElement | null {
  if (typeof Audio === 'undefined') return null;
  let a = cache.get(kind);
  if (!a) {
    a = new Audio(FILES[kind]);
    a.preload = 'auto';
    cache.set(kind, a);
  }
  return a;
}

export function playSound(kind: SoundKind): void {
  try {
    const a = element(kind);
    if (!a) return;
    a.currentTime = 0; // bấm liên tiếp: phát lại từ đầu
    void a.play()?.catch(() => undefined);
  } catch {
    // Âm báo chỉ là phụ: lỗi phát không được chặn thao tác.
  }
}
