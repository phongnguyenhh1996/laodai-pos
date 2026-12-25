import { describe, expect, it, vi } from 'vitest';
import { createSessionRetryFetch } from './sessionRetryFetch';

const REST = 'https://x.supabase.co/rest/v1/rpc/sync_push';

const JWT_EXPIRED = '{"code":"PGRST301","message":"JWT expired"}';

function authOf(init: RequestInit | undefined): string | null {
  return new Headers(init?.headers).get('Authorization');
}

describe('createSessionRetryFetch', () => {
  // Lỗi thật 19/12: token tablet hết hạn, supabase-js không tự làm mới (đồng hồ máy lệch) ⇒ mọi request 401 mãi.
  it('401 ⇒ làm mới phiên rồi gửi lại đúng request đó với token mới', async () => {
    const base = vi.fn(async (_i: RequestInfo | URL, init?: RequestInit) =>
      new Response(JWT_EXPIRED, { status: authOf(init) === 'Bearer new' ? 200 : 401 }));
    const refresh = vi.fn(async () => 'new');
    const f = createSessionRetryFetch(refresh, base);

    const res = await f(REST, { method: 'POST', body: '{"op":1}', headers: { Authorization: 'Bearer old', apikey: 'k' } });

    expect(res.status).toBe(200);
    expect(refresh).toHaveBeenCalledTimes(1);
    expect(base).toHaveBeenCalledTimes(2);
    const retryInit = base.mock.calls[1][1];
    expect(retryInit?.body).toBe('{"op":1}');
    expect(authOf(retryInit)).toBe('Bearer new');
    expect(new Headers(retryInit?.headers).get('apikey')).toBe('k');
  });

  it('nhiều request cùng 401 ⇒ chỉ làm mới một lần', async () => {
    let token = 'old';
    const base = vi.fn(async (_i: RequestInfo | URL, init?: RequestInit) =>
      new Response(JWT_EXPIRED, { status: authOf(init) === `Bearer ${token}` && token === 'new' ? 200 : 401 }));
    const refresh = vi.fn(async () => {
      await new Promise((r) => setTimeout(r, 5));
      token = 'new';
      return 'new';
    });
    const f = createSessionRetryFetch(refresh, base);

    const all = await Promise.all([1, 2, 3].map(() => f(REST, { headers: { Authorization: 'Bearer old' } })));

    expect(all.map((r) => r.status)).toEqual([200, 200, 200]);
    expect(refresh).toHaveBeenCalledTimes(1);
  });

  it('không làm mới được (mất phiên thật) ⇒ trả nguyên 401, không lặp', async () => {
    const base = vi.fn(async () => new Response(JWT_EXPIRED, { status: 401 }));
    const refresh = vi.fn(async () => null);
    const f = createSessionRetryFetch(refresh, base);

    expect((await f(REST, {})).status).toBe(401);
    expect(base).toHaveBeenCalledTimes(1);
  });

  it('làm mới ném lỗi (mất mạng) ⇒ trả nguyên 401', async () => {
    const base = vi.fn(async () => new Response(JWT_EXPIRED, { status: 401 }));
    const f = createSessionRetryFetch(async () => { throw new Error('offline'); }, base);

    expect((await f(REST, {})).status).toBe(401);
  });

  it('gửi lại vẫn 401 ⇒ trả 401, không làm mới thêm', async () => {
    const base = vi.fn(async () => new Response(JWT_EXPIRED, { status: 401 }));
    const refresh = vi.fn(async () => 'new');
    const f = createSessionRetryFetch(refresh, base);

    expect((await f(REST, {})).status).toBe(401);
    expect(refresh).toHaveBeenCalledTimes(1);
    expect(base).toHaveBeenCalledTimes(2);
  });

  // Lỗi thật (A4c): sai PIN ⇒ Edge Function trả 401 wrong_pin; gửi lại thì server đếm 2 lần sai cho 1 lần nhập.
  it('401 không phải vì token (sai PIN) ⇒ trả nguyên, không làm mới, không gửi lại', async () => {
    const base = vi.fn(async () => new Response('{"error":"wrong_pin","remaining":4}', { status: 401 }));
    const refresh = vi.fn(async () => 'new');
    const f = createSessionRetryFetch(refresh, base);

    const res = await f('https://x.supabase.co/functions/v1/owner-pin-unlock', { method: 'POST', body: '{}' });

    expect(res.status).toBe(401);
    expect(await res.json()).toEqual({ error: 'wrong_pin', remaining: 4 });
    expect(refresh).not.toHaveBeenCalled();
    expect(base).toHaveBeenCalledTimes(1);
  });

  it('cổng Edge báo "Invalid JWT" ⇒ vẫn làm mới và gửi lại', async () => {
    const base = vi.fn(async (_i: RequestInfo | URL, init?: RequestInit) =>
      new Response('{"code":401,"message":"Invalid JWT"}', { status: authOf(init) === 'Bearer new' ? 200 : 401 }));
    const f = createSessionRetryFetch(async () => 'new', base);

    expect((await f('https://x.supabase.co/functions/v1/telegram', {})).status).toBe(200);
  });

  it('request tới auth / storage, hoặc không phải 401 ⇒ không đụng tới', async () => {
    const base = vi.fn(async () => new Response(JWT_EXPIRED, { status: 401 }));
    const refresh = vi.fn(async () => 'new');
    const f = createSessionRetryFetch(refresh, base);

    await f('https://x.supabase.co/auth/v1/token?grant_type=refresh_token', {});
    await f(new URL('https://x.supabase.co/storage/v1/object/a'), {});
    expect(refresh).not.toHaveBeenCalled();

    const ok = createSessionRetryFetch(refresh, vi.fn(async () => new Response('{}', { status: 200 })));
    expect((await ok('https://x.supabase.co/functions/v1/owner-pin-unlock', {})).status).toBe(200);
    expect(refresh).not.toHaveBeenCalled();
  });

  it('functions/v1 cũng được làm mới; Request object thì không gửi lại (body có thể đã đọc)', async () => {
    const base = vi.fn(async (_i: RequestInfo | URL, init?: RequestInit) =>
      new Response(JWT_EXPIRED, { status: authOf(init) === 'Bearer new' ? 200 : 401 }));
    const refresh = vi.fn(async () => 'new');
    const f = createSessionRetryFetch(refresh, base);

    expect((await f('https://x.supabase.co/functions/v1/telegram', {})).status).toBe(200);
    expect((await f(new Request(REST), undefined)).status).toBe(401);
  });
});
