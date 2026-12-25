import { Capacitor } from '@capacitor/core';
import { Directory, Filesystem } from '@capacitor/filesystem';
import { Share } from '@capacitor/share';

/**
 * Gửi một ảnh kèm tin qua bảng chia sẻ của máy (Zalo, Messenger…).
 * - `native`: app Android có plugin Share ⇒ ghi PNG vào cache của app rồi mở bảng chia sẻ Android.
 *   WebView của app không có Web Share API và không tải được link `blob:`, nên đây là đường duy nhất trong APK.
 * - `web`: Chrome / PWA có Web Share API kèm file.
 * - `none`: không gửi thẳng được (máy tính, APK cũ chưa có plugin Share).
 * Mọi đường đều chép tin vào bộ nhớ tạm trước: Zalo / Messenger hay bỏ phần chữ khi gửi kèm ảnh.
 */
export type ShareMode = 'native' | 'web' | 'none';

export function shareMode(): ShareMode {
  try {
    if (Capacitor.isNativePlatform()) return Capacitor.isPluginAvailable('Share') && Capacitor.isPluginAvailable('Filesystem') ? 'native' : 'none';
  } catch {
    /* không có Capacitor ⇒ xem như trình duyệt */
  }
  if (typeof navigator !== 'undefined' && typeof navigator.share === 'function' && typeof navigator.canShare === 'function') return 'web';
  return 'none';
}

/** Chủ đóng bảng chia sẻ mà không chọn app nào. */
export function isShareCanceled(e: unknown): boolean {
  if (e instanceof DOMException && e.name === 'AbortError') return true;
  const message = e instanceof Error ? e.message : typeof e === 'string' ? e : '';
  return /cancel/i.test(message);
}

async function blobToBase64(blob: Blob): Promise<string> {
  const bytes = new Uint8Array(await blob.arrayBuffer());
  let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(bin);
}

export async function copyText(text: string): Promise<void> {
  await navigator.clipboard?.writeText(text).catch(() => {});
}

/**
 * Mở bảng chia sẻ với ảnh + tin. Trả `false` nếu máy không gửi thẳng được (gọi nơi khác tự lo đường dự phòng).
 * Chủ hủy bảng chia sẻ ⇒ ném lỗi; kiểm bằng `isShareCanceled`.
 */
export async function shareImage({ blob, name, text, title }: { blob: Blob; name: string; text: string; title?: string }): Promise<boolean> {
  const mode = shareMode();
  if (mode === 'native') {
    await copyText(text);
    const { uri } = await Filesystem.writeFile({ path: name, data: await blobToBase64(blob), directory: Directory.Cache });
    await Share.share({ files: [uri], text, dialogTitle: title });
    return true;
  }
  if (mode === 'web') {
    const file = new File([blob], name, { type: blob.type || 'image/png' });
    if (!navigator.canShare({ files: [file], text })) return false;
    await copyText(text);
    await navigator.share({ files: [file], text });
    return true;
  }
  return false;
}
