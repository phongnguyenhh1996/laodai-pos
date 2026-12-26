// Gọi món bằng giọng nói (ADR 0011): tablet gửi file ghi âm ⇒ STT (Gemini Transcribe, hết lượt ⇒ Groq Whisper) ⇒ Jev ⇒ dòng giỏ.
// Logic ở _shared/voice-order-handler.ts + _shared/voice-order.ts; file này chỉ nối Supabase + secret.
// Secret: TYPESAFE_API_KEY (Jev), GEMINI_API_KEY (Gemini), STT_API_KEY (Groq `gsk_...`, dự phòng).
// Chỉ function đọc, web / APK không bao giờ thấy.
import { createClient } from 'npm:@supabase/supabase-js@2';
import { handleVoiceOrder, type VoiceContext } from '../_shared/voice-order-handler.ts';

const url = Deno.env.get('SUPABASE_URL')!;
const anon = Deno.env.get('SUPABASE_ANON_KEY')!;
const opts = { auth: { persistSession: false, autoRefreshToken: false } };
/** Tạm bật để gom data xem STT hay Jev sai (đọc bằng Supabase logs, giữ ~1 ngày). Tắt: đổi thành false rồi deploy lại. */
const DEBUG_LOG = false;

/** Đọc bằng CHÍNH phiên tablet (RLS): chỉ thấy quầy, ca đang mở, bàn, hết món của quầy mình. */
async function loadContext(authorization: string): Promise<VoiceContext> {
  const jwt = authorization.replace(/^Bearer\s+/i, '');
  if (!jwt) return { status: 'forbidden' };
  const db = createClient(url, anon, { ...opts, global: { headers: { Authorization: `Bearer ${jwt}` } } });
  const { data: who } = await db.auth.getUser(jwt);
  const meta = who.user?.app_metadata;
  const profileId = meta?.role === 'tablet' && typeof meta.tablet_profile_id === 'string' ? meta.tablet_profile_id : null;
  if (!profileId) return { status: 'forbidden' };

  const [profile, shift, tables, soldOut] = await Promise.all([
    db.from('tablet_profiles').select('menu_id').eq('id', profileId).maybeSingle(),
    db.from('shifts').select('id').eq('tablet_profile_id', profileId).eq('status', 'open').limit(1),
    db.from('tables').select('name').eq('tablet_profile_id', profileId).eq('active', true).order('sort').order('name'),
    db.rpc('sold_out_today'),
  ]);
  for (const r of [profile, shift, tables, soldOut]) if (r.error) throw new Error(r.error.message);
  if (!profile.data?.menu_id) return { status: 'forbidden' };
  if (!shift.data?.length) return { status: 'shift_closed' };

  const menuId = profile.data.menu_id as string;
  const [products, toppings, combos] = await Promise.all([
    db.from('products').select('id,name').eq('menu_id', menuId).eq('active', true).order('sort').order('name'),
    db.from('toppings').select('id,name').eq('menu_id', menuId).eq('active', true).order('sort').order('name'),
    db.from('combos').select('id,name,product_id,topping_ids').eq('menu_id', menuId).eq('active', true).order('sort').order('name'),
  ]);
  for (const r of [products, toppings, combos]) if (r.error) throw new Error(r.error.message);

  const sold = (soldOut.data ?? []) as Array<{ item_kind: string; item_id: string }>;
  const ids = (kind: string) => sold.filter((s) => s.item_kind === kind).map((s) => s.item_id);
  return {
    status: 'ok',
    menu: {
      products: products.data ?? [],
      toppings: toppings.data ?? [],
      combos: combos.data ?? [],
      tables: (tables.data ?? []).map((t: { name: string }) => t.name),
      sold_out: { product_ids: ids('product'), topping_ids: ids('topping') },
    },
  };
}

Deno.serve((req) =>
  handleVoiceOrder(req, {
    loadContext,
    geminiKey: Deno.env.get('GEMINI_API_KEY'),
    groqKey: Deno.env.get('STT_API_KEY'),
    jevKey: Deno.env.get('TYPESAFE_API_KEY'),
    fetch,
    log: (msg) => console.error(`voice-order ${msg}`),
    debug: DEBUG_LOG ? (entry) => console.log(`voice-order debug ${JSON.stringify(entry)}`) : undefined,
  }),
);
