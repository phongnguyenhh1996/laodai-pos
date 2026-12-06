// Ảnh món (ADR 0007): bucket công khai `product-images` — ai cũng đọc, chỉ chủ ghi / xóa; `products.image_path` chỉ nhận
// đường dẫn products/<id của chính món>/<uuid>.webp|.jpg; đổi ảnh đi qua đường sửa món của chủ (có nhật ký).
import type { SupabaseClient } from '@supabase/supabase-js';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { PRODUCT_IMAGE_BUCKET, productImagePath, productImageUrl } from '@/domain/productImage';
import { saveSetting } from '@/owner/settings/api';
import { anonClient, clearProductImages, ownerClient, resetDb, serviceClient, sql, tabletClient } from '../support/db';
import { ENV } from '../support/env';
import { SEED } from '../support/seed-ids';

const XOI_GA = SEED.products.xoiGa;
const webp = (bytes = 2048) => new Blob([new Uint8Array(bytes).fill(7)], { type: 'image/webp' });
const newPath = (productId = XOI_GA) => productImagePath(productId, crypto.randomUUID());
const bucket = (c: SupabaseClient) => c.storage.from(PRODUCT_IMAGE_BUCKET);
const exists = async (path: string) => {
  const [dir, file] = [path.slice(0, path.lastIndexOf('/')), path.slice(path.lastIndexOf('/') + 1)];
  const { data } = await bucket(serviceClient()).list(dir, { search: file });
  return (data ?? []).some((o) => o.name === file);
};

let owner: SupabaseClient;
let tab: SupabaseClient;

beforeEach(async () => {
  await resetDb();
  [owner, tab] = await Promise.all([ownerClient(), tabletClient(SEED.tablets.A)]);
});

// Dọn file test (bảng nghiệp vụ được resetDb, còn object Storage thì không).
afterAll(clearProductImages);

describe('bucket product-images', () => {
  it('chủ tải lên được, ai cũng đọc được qua URL công khai, chủ xóa được', async () => {
    const path = newPath();
    const { error } = await bucket(owner).upload(path, webp(), { contentType: 'image/webp' });
    expect(error).toBeNull();

    const res = await fetch(productImageUrl(path, ENV.url)!);
    expect(res.status).toBe(200);
    expect((await res.arrayBuffer()).byteLength).toBe(2048);

    const { data, error: delErr } = await bucket(owner).remove([path]);
    expect(delErr).toBeNull();
    expect(data).toHaveLength(1);
    expect(await exists(path)).toBe(false);
  });

  it('tablet và anon không ghi được', async () => {
    for (const c of [tab, anonClient()]) {
      const { error } = await bucket(c).upload(newPath(), webp(), { contentType: 'image/webp' });
      expect(error).not.toBeNull();
    }
    const { data } = await bucket(serviceClient()).list('products');
    expect(data ?? []).toHaveLength(0);
  });

  it('tablet và anon không xóa / ghi đè được file của chủ', async () => {
    const path = newPath();
    expect((await bucket(owner).upload(path, webp(), { contentType: 'image/webp' })).error).toBeNull();
    for (const c of [tab, anonClient()]) {
      await bucket(c).remove([path]);
      const { error } = await bucket(c).upload(path, webp(10), { contentType: 'image/webp', upsert: true });
      expect(error).not.toBeNull();
    }
    expect(await exists(path)).toBe(true);
    const res = await fetch(productImageUrl(path, ENV.url)!);
    expect((await res.arrayBuffer()).byteLength).toBe(2048);
  });

  it('chủ tải được JPEG (máy không nén được WebP, vd. iPhone)', async () => {
    const path = productImagePath(XOI_GA, crypto.randomUUID(), 'image/jpeg');
    const jpeg = new Blob([new Uint8Array(2048).fill(7)], { type: 'image/jpeg' });
    const { error } = await bucket(owner).upload(path, jpeg, { contentType: 'image/jpeg' });
    expect(error).toBeNull();
    expect(await exists(path)).toBe(true);
  });

  it('chủ cũng chỉ ghi được vào thư mục products/, đúng WebP / JPEG, dưới 150 KB', async () => {
    const outside = await bucket(owner).upload(`khac/${crypto.randomUUID()}.webp`, webp(), { contentType: 'image/webp' });
    expect(outside.error).not.toBeNull();
    const png = await bucket(owner).upload(newPath(), new Blob([new Uint8Array(100)], { type: 'image/png' }), { contentType: 'image/png' });
    expect(png.error).not.toBeNull();
    const big = await bucket(owner).upload(newPath(), webp(150 * 1024 + 1), { contentType: 'image/webp' });
    expect(big.error).not.toBeNull();
  });
});

describe('products.image_path', () => {
  it('chủ gắn / gỡ ảnh qua đường sửa món: có nhật ký trước / sau, tablet đọc được đường dẫn', async () => {
    const path = newPath();
    await saveSetting(owner, 'products', XOI_GA, { image_path: path });
    const { data } = await tab.from('products').select('image_path').eq('id', XOI_GA).single();
    expect(data).toEqual({ image_path: path });

    await saveSetting(owner, 'products', XOI_GA, { image_path: null });
    const log = await sql<{ before: string | null; after: string | null }>(
      `select before ->> 'image_path' as before, after ->> 'image_path' as after from audit_log
        where action = 'settings_update' and entity = 'products' and entity_id = $1 order by at, id`,
      [XOI_GA],
    );
    expect(log).toEqual([
      { before: null, after: path },
      { before: path, after: null },
    ]);
  });

  it('tablet không đổi được image_path', async () => {
    const { data } = await tab.from('products').update({ image_path: newPath() }).eq('id', XOI_GA).select('id');
    expect(data ?? []).toHaveLength(0);
    const [row] = await sql<{ image_path: string | null }>('select image_path from products where id = $1', [XOI_GA]);
    expect(row.image_path).toBeNull();
  });

  it('nhận đường dẫn .jpg của chính món', async () => {
    const path = productImagePath(XOI_GA, crypto.randomUUID(), 'image/jpeg');
    await saveSetting(owner, 'products', XOI_GA, { image_path: path });
    const [row] = await sql<{ image_path: string | null }>('select image_path from products where id = $1', [XOI_GA]);
    expect(row.image_path).toBe(path);
  });

  it('từ chối đường dẫn sai: món khác, không phải .webp / .jpg, ngoài products/, có ..', async () => {
    const bad = [
      newPath(SEED.products.xoiXeo),
      `products/${XOI_GA}/${crypto.randomUUID()}.png`,
      `products/${XOI_GA}/${crypto.randomUUID()}.jpeg`,
      `khac/${XOI_GA}/${crypto.randomUUID()}.webp`,
      `products/${XOI_GA}/../x.webp`,
      `products/${XOI_GA}/a/b.webp`,
      `/products/${XOI_GA}/${crypto.randomUUID()}.webp`,
    ];
    for (const p of bad) {
      await expect(saveSetting(owner, 'products', XOI_GA, { image_path: p }), p).rejects.toThrow();
    }
  });
});
