/**
 * Làm mới phiên rồi gửi lại khi server trả 401, để tablet chỉ phải kích hoạt (đăng nhập) một lần.
 *
 * supabase-js tự làm mới token theo đồng hồ của máy. Đồng hồ tablet lệch (hoặc bộ hẹn giờ của WebView kẹt)
 * thì token hết hạn trên server mà máy không biết ⇒ mọi request 401 mãi và quầy không lưu được đơn
 * (lỗi thật 19/12). Ở đây không tin đồng hồ máy: server nói hết hạn thì ép làm mới bằng refresh token
 * (refresh token không hết hạn) và gửi lại đúng request đó một lần.
 *
 * Chỉ 401 vì token (body nhắc tới JWT: PostgREST `PGRST30x`, cổng Edge "Invalid JWT") mới gửi lại. 401 nghiệp vụ
 * của Edge Function (sai PIN) thì không: gửi lại là server đếm thêm một lần sai (lỗi thật: sai 1 lần mất 2 lượt).
 */

import type { SupabaseClient } from '@supabase/supabase-js';

/** Ép làm mới phiên; trả access token mới, hoặc null nếu không làm mới được (mất phiên thật). */
export type RefreshAccessToken = () => Promise<string | null>;

/** Ép làm mới phiên của `client` bằng refresh token (bỏ qua đồng hồ máy). Không còn phiên / bị thu hồi ⇒ null. */
export async function refreshAccessToken(client: SupabaseClient): Promise<string | null> {
  const { data, error } = await client.auth.refreshSession();
  return error ? null : (data.session?.access_token ?? null);
}

/** Chỉ REST / RPC và Edge Functions: auth tự lo token của nó, storage có thể gửi body dạng stream. */
const RETRY_PATHS = ['/rest/v1/', '/functions/v1/'];

/** 401 này có phải vì token (hết hạn / sai chữ ký) không. Đọc bản sao body, response gốc vẫn nguyên. */
async function isTokenError(res: Response): Promise<boolean> {
  const body = await res
    .clone()
    .text()
    .catch(() => '');
  return /jwt/i.test(body);
}

export function createSessionRetryFetch(
  refresh: RefreshAccessToken,
  baseFetch: typeof fetch = (...args) => fetch(...args),
): typeof fetch {
  let inflight: Promise<string | null> | null = null;

  // Nhiều request cùng 401 ⇒ dùng chung một lần làm mới (refresh token chỉ dùng được một lần).
  const refreshOnce = (): Promise<string | null> => {
    inflight ??= refresh()
      .catch(() => null)
      .finally(() => {
        inflight = null;
      });
    return inflight;
  };

  return async (input, init) => {
    const res = await baseFetch(input, init);
    if (res.status !== 401 || input instanceof Request) return res;
    const url = input instanceof URL ? input.href : input;
    if (!RETRY_PATHS.some((p) => url.includes(p))) return res;
    if (!(await isTokenError(res))) return res;

    const token = await refreshOnce();
    if (!token) return res;
    const headers = new Headers(init?.headers);
    headers.set('Authorization', `Bearer ${token}`);
    return baseFetch(input, { ...init, headers });
  };
}
