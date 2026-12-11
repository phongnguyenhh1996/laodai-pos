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

/** Hàm dừng lượt phát lặp đang chạy (null = không có). */
let stopRepeat: (() => void) | null = null;

/**
 * Phát `times` lần liền nhau (chờ hết lần trước), xong thì resolve. Không phát được / bị `stopSound` ⇒ resolve ngay.
 * Dùng cho tablet báo "điện thoại vừa tạo đơn" (SPEC 4.12).
 */
export function playSoundTimes(kind: SoundKind, times: number): Promise<void> {
  stopSound();
  return new Promise<void>((resolve) => {
    let a: HTMLAudioElement | null = null;
    try {
      a = element(kind);
    } catch {
      a = null;
    }
    if (!a || times <= 0) return resolve();
    const el = a;
    let left = times;
    let over = false;
    // Phòng file không bao giờ báo `ended` (lỗi giải mã…): tối đa 4 giây mỗi lần.
    const guard = setTimeout(() => finish(), times * 4000);
    function finish() {
      if (over) return;
      over = true;
      clearTimeout(guard);
      el.removeEventListener('ended', next);
      if (stopRepeat === stop) stopRepeat = null;
      resolve();
    }
    function stop() {
      try {
        el.pause();
      } catch {
        // bỏ qua
      }
      finish();
    }
    function play() {
      try {
        el.currentTime = 0;
        const p = el.play();
        if (!p) return finish();
        p.catch(() => finish());
      } catch {
        finish();
      }
    }
    function next() {
      left -= 1;
      if (left <= 0) finish();
      else play();
    }
    el.addEventListener('ended', next);
    stopRepeat = stop;
    play();
  });
}

/** Dừng lượt phát lặp đang chạy (tablet bấm mic: tiếng loa không lọt vào file ghi âm). */
export function stopSound(): void {
  stopRepeat?.();
}
