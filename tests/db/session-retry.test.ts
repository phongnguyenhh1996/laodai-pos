// Lỗi thật 19/12: token tablet hết hạn trên server nhưng máy tưởng còn hạn (đồng hồ lệch / timer WebView kẹt)
// ⇒ supabase-js không tự làm mới, mọi request 401, quầy không lưu được đơn. Client chính phải tự làm mới rồi gửi lại.
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { beforeEach, describe, expect, it } from 'vitest';
import { createSessionRetryFetch, refreshAccessToken } from '@/lib/sessionRetryFetch';
import { ENV } from '../support/env';
import { resetDb, tabletSession } from '../support/db';
import { SEED } from '../support/seed-ids';

const KEY = 'laodai-auth-test';

/** Client giống client chính của tablet, với phiên đã lưu trên máy nhưng token server không còn nhận. */
async function tabletWithRejectedToken(retry: boolean): Promise<SupabaseClient> {
  const s = await tabletSession(SEED.tablets.A);
  const mem = new Map<string, string>();
  const [h, p] = s.access_token.split('.');
  // Máy tưởng còn hạn (expires_at còn xa) nhưng server từ chối token (giả lập hết hạn: chữ ký hỏng ⇒ 401 như JWT expired).
  mem.set(KEY, JSON.stringify({ ...s, access_token: `${h}.${p}.hong`, token_type: 'bearer', expires_in: 3600, expires_at: Math.floor(Date.now() / 1000) + 3000, user: null }));
  const storage = { getItem: (k: string) => mem.get(k) ?? null, setItem: (k: string, v: string) => void mem.set(k, v), removeItem: (k: string) => void mem.delete(k) };
  const c: SupabaseClient = createClient(ENV.url, ENV.anonKey, {
    auth: { persistSession: true, autoRefreshToken: false, storageKey: KEY, storage },
    ...(retry ? { global: { fetch: createSessionRetryFetch(() => refreshAccessToken(c)) } } : {}),
  });
  return c;
}

beforeEach(resetDb);

describe('tablet tự làm mới phiên khi server trả 401', () => {
  it('không có cơ chế này ⇒ 401 mãi (tái hiện lỗi)', async () => {
    const c = await tabletWithRejectedToken(false);
    const r1 = await c.rpc('tablet_config');
    const r2 = await c.rpc('tablet_config');
    expect(r1.status).toBe(401);
    expect(r2.status).toBe(401);
  });

  it('có cơ chế ⇒ làm mới bằng refresh token, request đầu tiên đã thành công, các request sau dùng token mới', async () => {
    const c = await tabletWithRejectedToken(true);
    const r1 = await c.rpc('tablet_config');
    expect(r1.error).toBeNull();
    expect(r1.status).toBe(200);
    const { data } = await c.auth.getSession();
    expect(data.session?.access_token.endsWith('.hong')).toBe(false);
    const r2 = await c.from('menus').select('id');
    expect(r2.status).toBe(200);
  });
});
