// Tải / gỡ ảnh món (ADR 0007, SPEC mục 4.10, docs/plans/anh-mon.md ticket 3).
import type { SupabaseClient } from '@supabase/supabase-js';
import { v4 as uuidv4 } from 'uuid';
import { PRODUCT_IMAGE_BUCKET, productImagePath, productImageType } from '@/domain/productImage';

/** Ảnh trên form món, chưa lưu: giữ nguyên, gỡ, hoặc ảnh mới đã cắt + nén (`url` = object URL để xem trước). */
export type ImageDraft = { kind: 'keep' } | { kind: 'remove' } | { kind: 'new'; blob: Blob; url: string };

export const KEEP: ImageDraft = { kind: 'keep' };

export const UPLOAD_FAILED = 'Không tải được ảnh nên món chưa được lưu. Bấm Lưu để thử lại.';

export class ImageUploadError extends Error {
  constructor() {
    super(UPLOAD_FAILED);
  }
}

export interface ImageStore {
  upload(path: string, blob: Blob): Promise<void>;
  remove(path: string): Promise<void>;
}

/** Kho ảnh món trên Supabase Storage (chỉ chủ ghi / xóa được, RLS storage.objects). */
export function supabaseImageStore(client: SupabaseClient): ImageStore {
  const bucket = () => client.storage.from(PRODUCT_IMAGE_BUCKET);
  return {
    async upload(path, blob) {
      // Đường dẫn bất biến ⇒ cache lâu, không bao giờ ghi đè.
      const { error } = await bucket().upload(path, blob, { contentType: blob.type, cacheControl: '31536000', upsert: false });
      if (error) throw error;
    },
    async remove(path) {
      const { error } = await bucket().remove([path]);
      if (error) throw error;
    },
  };
}

/** Xóa file không còn dùng; lỗi thì bỏ qua (chỉ để lại rác trong bucket, không ảnh hưởng món). */
const discard = (store: ImageStore, path: string | null | undefined) => (path ? store.remove(path).catch(() => undefined) : Promise.resolve());

/**
 * Lưu món kèm ảnh: ảnh mới thì tải file trước → lưu món với `image_path` mới → xóa file cũ.
 * Tải lỗi ⇒ ImageUploadError, món không được lưu. Lưu món lỗi sau khi đã tải ⇒ xóa file vừa tải rồi ném lỗi lưu.
 * Gỡ ảnh ⇒ lưu `image_path = null` rồi xóa file cũ. Giữ nguyên ⇒ không gửi `image_path` (không đụng ảnh đang có).
 *
 * Món mới chưa có id: tạo id trước để đường dẫn ảnh khớp check `products/<id>/…` trong DB.
 */
export async function saveProductWithImage(opts: {
  store: ImageStore;
  save: (id: string | null, values: Record<string, unknown>) => Promise<string>;
  id: string | null;
  values: Record<string, unknown>;
  oldPath: string | null;
  draft: ImageDraft;
  onUploaded?: () => void;
  newId?: () => string;
}): Promise<string> {
  const { store, save, id, values, oldPath, draft } = opts;
  if (draft.kind === 'keep') return save(id, values);
  if (draft.kind === 'remove') {
    const savedId = await save(id, { ...values, image_path: null });
    await discard(store, oldPath);
    return savedId;
  }
  const type = productImageType(draft.blob.type);
  if (!type) throw new ImageUploadError();
  const productId = id ?? (opts.newId ?? uuidv4)();
  const path = productImagePath(productId, uuidv4(), type);
  try {
    await store.upload(path, draft.blob);
  } catch {
    throw new ImageUploadError();
  }
  opts.onUploaded?.();
  let savedId: string;
  try {
    savedId = await save(id, id ? { ...values, image_path: path } : { ...values, id: productId, image_path: path });
  } catch (err) {
    await discard(store, path);
    throw err;
  }
  await discard(store, oldPath);
  return savedId;
}
