import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore, type MutableRefObject } from 'react';
import { Armchair, ArrowLeftRight, Bike, ChefHat, ChevronDown, ChevronUp, Check, CircleAlert, Minus, Plus, Receipt, Save, ShoppingBag, Tag, Trash2, UtensilsCrossed, Wallet, X } from 'lucide-react';
import { v7 as uuidv7 } from 'uuid';
import {
  addProduct,
  draftChanged,
  draftTable,
  draftProblem,
  draftShip,
  draftTotal,
  lineSummary,
  newDraft,
  replaceWithProduct,
  setDineType,
  setTable,
  stepLineQty,
  stepProductQty,
  toDraftCustomer,
  withDefaultDineType,
  withShipDefaults,
  type CartDraft,
  type DraftCustomer,
} from '@/domain/cart';
import { DELETE_REASON_LABELS } from '@/domain/audit';
import { soldOutAt } from '@/domain/catalog';
import { formatVnd } from '@/domain/money';
import { shipProblem } from '@/domain/orderWrite';
import { firstFreeTable, missingTable, tableChoices, type TableChoice } from '@/domain/tables';
import { lineTotal, orderTotal } from '@/domain/pricing';
import { businessDate } from '@/domain/time';
import { DINE_LABELS, type DeleteReason, type DineType, type Order, type Product } from '@/domain/types';
import { pos, tabletStore } from '@/lib/pos';
import { EMPTY_VOICE_MENU, VOICE_FAILED, voiceMenu, voiceOrderDraft, type VoiceMenu, type VoiceOrderResult } from '@/domain/voiceOrder';
import { Splash, errorMessage } from '@/app/ui';
import { useIsTablet } from '@/app/useMediaQuery';
import { playSound } from '@/app/sound';
import { Badge, FIELD, FIELD_ICON, IconTile, ItemThumb, Segmented, SheetHandle, iconBtn, staffBtn } from '@/app/kit';
import { MenuBoard } from './MenuBoard';
import { Notice, Sheet, useTablet, type LeaveGuard } from './parts';
import { useDebtBook } from './debt';
import { ShipSheet, ShipSummary } from './ShipSheet';
import { ReprintKitchenButton } from './PrinterStatus';
import type { ToastTone } from './Toast';
import { cartPage, touchedLine } from './cartPages';
import { CartPay, DebtSheet, type ConfirmPay, type PayMethod, type PayOrder } from './CartPay';
import type { PaymentInput } from '@/pos';
import { VoiceMicButton, VoiceNotice, VoicePanel, useVoiceMic, type VoiceSaved } from './VoiceMic';

const DINE_TYPES: ReadonlyArray<{ id: DineType; Icon: typeof ShoppingBag }> = [
  { id: 'dinein', Icon: UtensilsCrossed },
  { id: 'takeaway', Icon: ShoppingBag },
  { id: 'delivery', Icon: Bike },
];

/** Ô bảng chọn bàn: cùng màu với ô bàn ở cột đơn (trống / chờ ra món / chờ thanh toán / đang chọn). */
const TABLE_LOOK = {
  empty: { box: 'bg-[#f6f6f6]', title: 'text-[#111]', sub: 'text-[#aaa]' },
  serve: { box: 'bg-[#ffeee7]', title: 'text-[#c2380a]', sub: 'text-[#c2380a]' },
  pay: { box: 'bg-[#e8efff]', title: 'text-[#1d4ed8]', sub: 'text-[#1d4ed8]' },
  selected: { box: 'bg-brand', title: 'text-white', sub: 'text-white' },
} as const;

const DELETE_REASONS = (['mistake', 'customer_left', 'customer_changed', 'other'] as const).map((id) => ({ id, label: DELETE_REASON_LABELS[id] }));

/** Nút −/+ của dòng món (Figma BH2 / BHP2): 36 (điện thoại 34) nền xám bo 10. */
/**
 * Trang giỏ: chiều cao một dòng món theo class của `cartLines` (py + ô ảnh / chữ + viền đáy 1px), [không topping, có topping].
 * Thanh ▲▼ = nút 40 + đệm 8 / 4 (Figma GB8 / GBP8).
 */
const LINE_H = { tablet: [77, 80], phone: [61, 72] } as const;
const PAGER_H = 52;
const PAGER_BTN =
  'flex h-10 w-10 items-center justify-center rounded-xl bg-[#f3f3f3] text-[#111] transition-colors duration-fast hover:bg-[#e9e9e9] disabled:opacity-[.35] disabled:hover:bg-[#f3f3f3]';
const QTY_BTN = 'flex h-[34px] w-[34px] shrink-0 md:h-9 md:w-9 items-center justify-center rounded-[10px] bg-[#f3f3f3] text-[#111] transition-colors duration-fast hover:bg-[#e9e9e9]';

/** Chờ ngần này sau lần sửa cuối mới tự lưu (gõ nhãn, bấm +/− liên tục chỉ ra một update_order). */
const AUTOSAVE_MS = 800;

type Dialog = { kind: 'delete' } | { kind: 'discard'; go: () => void } | null;

/** Giỏ xong việc với đơn đang sửa ⇒ về đơn mới trống. */
/** Vị trí cuộn thực đơn của một menu. */
export interface MenuScroll {
  menu: string;
  top: number;
}

export interface OrderDone {
  /** Thông báo một lần (đã thu / đã xóa / đơn đổi ở máy khác). */
  toast?: { text: string; tone: ToastTone };
  /** Đơn vừa thanh toán trên máy này: thẻ rời hàng đợi kèm dấu "Đã thanh toán". */
  paidId?: string;
  /** Vừa tạo đơn: chọn luôn đơn đó thay vì về đơn mới trống. */
  selectId?: string;
}

/**
 * Thực đơn + giỏ của màn Bán hàng (mục 4.2): danh sách món (1 chạm, không topping), Tại chỗ / Mang về / Ship (+ phí, địa chỉ), nhãn.
 * `orderId` = đơn đang chọn trong hàng đợi; null = đơn mới. Màn Bán hàng dựng lại component này mỗi khi đổi đơn đang chọn.
 * Điện thoại (Figma MS1 / MS2): chọn Ship không mở bàn phím; địa chỉ + khách nhập trong bảng riêng.
 * Nhân viên thấy giá nhưng không có ô nào để sửa giá hay giảm giá.
 * Đơn mới chỉ ghi lên server khi bấm Tạo đơn hoặc xác nhận thu tiền; Tạo đơn giữ đơn vừa tạo làm đơn đang chọn.
 * Đơn đã lưu thì tự lưu mỗi khi sửa (gom các chạm liên tiếp thành một update_order).
 * Máy khác sửa / thanh toán / xóa cùng đơn: đơn trong giỏ cập nhật theo (nếu chưa sửa dở) hoặc về đơn mới kèm thông báo.
 *
 * Phần tử gốc là `display: contents`: thực đơn và giỏ đặt thẳng vào lưới của màn Bán hàng (cột giữa / cột phải).
 */
export function OrderEditor({
  orderId,
  leaveRef,
  onDone,
  onClose,
  hideCard,
  menuScroll,
  newTable = null,
  onNewTable,
}: {
  orderId: string | null;
  /** Đơn mới tạo từ ô bàn trống: Tại chỗ, gán sẵn bàn này. */
  newTable?: string | null;
  /** Đơn mới từ ô bàn: nhân viên chọn bàn khác trong giỏ ⇒ cột đơn chuyển ô đang chọn theo. */
  onNewTable?: (name: string) => void;
  /** Màn Bán hàng gọi trước khi đổi đơn đang chọn / sang màn khác (luật rời đơn). */
  leaveRef: MutableRefObject<LeaveGuard | null>;
  /** Lưu / ra món / thanh toán / xóa xong, hoặc đơn biến mất ⇒ về đơn mới trống. */
  onDone: (r: OrderDone) => void;
  /** Bỏ chọn đơn (nút ✕), đã qua luật rời đơn. */
  onClose: () => void;
  /** Ẩn thẻ của đơn vừa tạo đang thu tiền ngay (null = hiện lại). */
  hideCard: (id: string | null) => void;
  /** Vị trí cuộn thực đơn, giữ qua các lần giỏ dựng lại (đổi đơn): cùng menu ⇒ cuộn về chỗ cũ. */
  menuScroll?: MutableRefObject<MenuScroll | null>;
}) {
  const { catalog, orders } = useTablet();
  // Có sẵn đơn / bản nháp ngay lần render đầu: đổi đơn (giỏ dựng lại) không thay thực đơn bằng màn chờ.
  const [saved, setSaved] = useState<Order | null>(() => (orderId ? (orders.find((o) => o.id === orderId) ?? null) : null));
  const [draft, setDraft] = useState<CartDraft | null>(() => initialDraft());
  const [dialog, setDialog] = useState<Dialog>(null);
  /** Dòng đang chọn để đổi món: bấm món / combo kế tiếp sẽ thay dòng này thay vì thêm mới. */
  const [swapId, setSwapId] = useState<string | null>(null);
  /**
   * Đang thanh toán trong giỏ: hình thức đang mở (đơn mới chưa được tạo, chỉ tạo khi xác nhận thu). Ghi nợ là bảng đè lên giỏ; `back` = hình thức đang mở trước đó
   * (đóng bảng ghi nợ ⇒ về đó, null ⇒ về giỏ).
   */
  const [paying, setPaying] = useState<{ method: PayMethod; back: PayMethod | null } | null>(null);
  /** Điện thoại: giỏ đang mở rộng (tablet luôn hiện đủ). Chọn đơn trong hàng đợi ⇒ mở sẵn. */
  const [cartOpen, setCartOpen] = useState(!!orderId);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  /** Chế độ báo hết món (mục 4.8) + món đang gửi lên server. */
  const [marking, setMarking] = useState(false);
  const [markingPending, setMarkingPending] = useState<string | null>(null);
  /** Đang gõ địa chỉ: chưa tự lưu (mỗi lần đổi địa chỉ đơn ship là một tin Telegram), lưu khi rời ô. */
  const [typingAddress, setTypingAddress] = useState(false);
  /** Bảng giao hàng đang mở. Thay đổi trong bảng tự lưu như giỏ (trừ lúc đang gõ địa chỉ). */
  const [shipOpen, setShipOpen] = useState(false);
  /** Bảng chọn bàn đang mở (tablet: khung ngay dưới nút bàn; điện thoại: sheet). */
  const [tableOpen, setTableOpen] = useState(false);
  const isTablet = useIsTablet();
  const conn = useSyncExternalStore(tabletStore.subscribe, tabletStore.getSnapshot).conn;
  /** Gọi món bằng giọng nói (mục 4.12): chỉ tạo đơn mới, cần có mạng. Kết quả đi qua `voiceResult` (bản mới nhất của giỏ). */
  const voiceResult = useRef<(r: VoiceOrderResult) => Promise<VoiceSaved>>(async () => ({ ok: false, speech: VOICE_FAILED }));
  /** Menu của quầy trên máy (ngữ cảnh TinyASR), bản mới nhất của giỏ. */
  const voiceMenuNow = useRef<() => VoiceMenu>(() => EMPTY_VOICE_MENU);
  const mic = useVoiceMic({
    disabled: !!orderId || !!saved || conn === 'offline' || busy,
    onResult: (r) => voiceResult.current(r),
    menu: () => voiceMenuNow.current(),
    // Chỉ tablet đọc to (app Android); điện thoại / trình duyệt chỉ hiện toast.
    speak: isTablet,
    profileId: catalog?.profile.id ?? null,
  });
  /** Trang giỏ: dòng neo (dòng nằm trên trang đang xem) và chiều cao khung dòng món đo được (null = chưa đo, vd. jsdom ⇒ hiện hết). */
  const [anchor, setAnchor] = useState(0);
  const [linesEl, setLinesEl] = useState<HTMLDivElement | null>(null);
  const [linesH, setLinesH] = useState<number | null>(null);
  useEffect(() => {
    if (!linesEl || typeof ResizeObserver === 'undefined') return;
    // Giỏ thu gọn trên điện thoại (khung ẩn, cao 0) ⇒ giữ số đo cũ: mở lại vẫn ở trang cũ.
    const ro = new ResizeObserver(() => {
      if (linesEl.clientHeight > 0) setLinesH(linesEl.clientHeight);
    });
    ro.observe(linesEl);
    return () => ro.disconnect();
  }, [linesEl]);
  const busyRef = useRef(false);

  // Các lần ghi (tự lưu và nút bấm) chạy nối tiếp, luôn đọc bản nháp / đơn mới nhất qua ref.
  const savedRef = useRef<Order | null>(null);
  const draftRef = useRef<CartDraft | null>(null);
  savedRef.current = saved;
  draftRef.current = draft;
  const queueRef = useRef<Promise<unknown>>(Promise.resolve());
  /** Id của đơn mới, cố định cho tới khi tạo xong: bấm lại sau lỗi mạng không tạo đơn thứ hai. */
  const newIdRef = useRef(uuidv7());
  /** Đơn được tạo trong giỏ này (thu tiền ngay ⇒ không hiện thẻ "Đã thanh toán"). */
  const createdHere = useRef<string | null>(null);
  /** Đã báo xong (về đơn mới): đổi URL là chuyển tiếp chậm, trong lúc chờ không phản ứng với đơn biến mất nữa. */
  const finished = useRef(false);

  /** Ghi bản nháp: đơn mới ⇒ create_order; đơn cũ có thay đổi ⇒ update_order. */
  async function persist(): Promise<Order> {
    const x = draftRef.current!;
    const s = savedRef.current;
    const fields = {
      dine_type: x.dine_type,
      label: x.label,
      table_no: draftTable(x),
      address: x.address,
      customer: x.customer,
      ship_fee: x.ship_fee,
      ship_mode: x.ship_mode,
      ship_payout: x.ship_payout,
      items: x.items,
    };
    let o: Order;
    if (!s) {
      // Từ đây đơn đã có trên server (savedRef bên dưới): bước sau lỗi rồi bấm lại là sửa chứ không tạo đơn thứ hai.
      o = await pos.createOrder({ id: newIdRef.current, ...fields });
      createdHere.current = o.id;
      // Điện thoại tạo đơn (bấm tay, giọng nói, thu tiền ngay) ⇒ tablet cùng quầy kêu báo (mục 4.12). Không đụng gì tới giỏ của tablet.
      if (!isTablet) mic.announceCreated();
    } else if (draftChanged(x, s)) {
      o = await pos.updateOrder(s.id, fields);
    } else {
      return s;
    }
    savedRef.current = o;
    setSaved(o);
    return o;
  }

  function flush(): Promise<Order> {
    const p = queueRef.current.then(persist);
    queueRef.current = p.catch(() => undefined);
    return p;
  }

  /** Đơn đã lưu, còn món và có thay đổi ⇒ ghi ngay (không bao giờ tạo đơn mới). */
  function flushAuto(): Promise<unknown> {
    const s = savedRef.current;
    const x = draftRef.current;
    if (!s || !x || draftProblem(x) || !draftChanged(x, s)) return queueRef.current;
    return flush();
  }

  const autoPending = !!saved && !!draft && !draftProblem(draft) && draftChanged(draft, saved);
  useEffect(() => {
    if (!autoPending || typingAddress) return;
    const t = setTimeout(() => {
      flushAuto().catch((e) => setError(errorMessage(e)));
    }, AUTOSAVE_MS);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [autoPending, draft, typingAddress]);

  // Tablet tắt màn / chuyển app giữa chừng: ghi luôn phần đang chờ. Rời giỏ (vd. nút Back của trình duyệt) cũng vậy.
  useEffect(() => {
    const onHide = () => {
      if (document.visibilityState === 'hidden') flushAuto().catch(() => undefined);
    };
    document.addEventListener('visibilitychange', onHide);
    return () => {
      document.removeEventListener('visibilitychange', onHide);
      flushAuto().catch(() => undefined);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Màn Bán hàng gọi luật rời đơn qua `leaveRef` (hàm cố định cho cả vòng đời giỏ này, luôn chạy bản mới nhất).
  const latestLeave = useRef<LeaveGuard>((go) => go());
  const stableLeave = useRef<LeaveGuard>((go) => latestLeave.current(go));
  leaveRef.current = stableLeave.current;
  useEffect(
    () => () => {
      if (leaveRef.current === stableLeave.current) leaveRef.current = null;
    },
    [leaveRef],
  );

  const book = useDebtBook();

  /** Bản mới nhất của đơn đang sửa trên server (cập nhật realtime). */
  const remote = (saved ?? orderId) ? (orders.find((o) => o.id === (saved?.id ?? orderId)) ?? null) : null;

  // Nạp đơn (sửa) hoặc dựng bản nháp mới theo loại đơn mặc định của quầy.
  useEffect(() => {
    if (orderId) {
      if (!remote) {
        // đã thanh toán / đã xóa / không có
        finished.current = true;
        return void onDone({});
      }
      adopt(remote);
    } else if (!draft && catalog) {
      setDraft(newDraft(catalog.profile, pos.cachedShipDefaults(), newTable, freeTable()));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [orderId, !!catalog]);

  // Đơn mới: kiểu ship / phí / trả shipper mặc định theo đơn ship gần nhất của ca (hỏi server, mọi máy cùng quầy giống nhau).
  // Đến muộn thì chỉ áp khi đơn chưa lưu và nhân viên chưa tự bấm.
  useEffect(() => {
    if (orderId) return;
    let live = true;
    void pos.shipDefaults().then((v) => {
      if (live && !savedRef.current) setDraft((prev) => (prev ? withShipDefaults(prev, v) : prev));
    });
    return () => {
      live = false;
    };
  }, [orderId]);

  // Máy khác vừa đổi đơn này. Đang sửa dở / đang lưu ⇒ giữ bản trên màn (lần lưu tới ghi đè);
  // chưa sửa gì ⇒ hiện bản mới. Đơn bị thanh toán / xóa ở máy khác ⇒ về đơn mới kèm thông báo.
  useEffect(() => {
    const s = savedRef.current;
    if (!s || busyRef.current || finished.current) return;
    if (!remote) {
      finished.current = true;
      onDone({ toast: { text: `Đơn ${s.code} đã được thanh toán hoặc xóa ở máy khác`, tone: 'info' } });
      return;
    }
    if (remote === s) return;
    const x = draftRef.current;
    if (x && !draftChanged(x, s)) adopt(remote);
    else setSaved(remote);
    // `busy`: đơn biến mất đúng lúc đang ghi (vd. server từ chối vì máy khác vừa thu) ⇒ xét lại khi ghi xong.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [remote, busy]);

  /** Bản nháp đầu tiên: đơn đang chọn (đã có trên máy), hoặc đơn mới theo mặc định của quầy; chưa có danh mục / đơn ⇒ null (màn chờ). */
  function initialDraft(): CartDraft | null {
    if (orderId) {
      const o = orders.find((x) => x.id === orderId);
      return o ? draftOf(o, null) : null;
    }
    return catalog ? newDraft(catalog.profile, pos.cachedShipDefaults(), newTable, freeTable()) : null;
  }

  /** Bảng chọn bàn theo các đơn đang mở mà máy này thấy (đơn đang sửa không tính). */
  function choicesNow(): TableChoice[] {
    return tableChoices(catalog?.tables ?? [], orders, saved?.id ?? orderId);
  }

  /** Bàn trống đầu tiên để tự gán khi đơn thành Tại chỗ (null = hết bàn trống). */
  function freeTable(): string | null {
    return firstFreeTable(choicesNow());
  }

  function adopt(o: Order) {
    savedRef.current = o;
    setSaved(o);
    setDraft((prev) => draftOf(o, prev?.customer ?? null));
  }

  function draftOf(o: Order, currentCustomer: DraftCustomer | null): CartDraft {
    return {
      dine_type: o.dine_type,
      dine_type_touched: true,
      label: o.label ?? '',
      table_no: o.table_no,
      address: o.address ?? '',
      customer: customerOf(o, currentCustomer),
      ship_fee: o.ship_fee ?? 0,
      ship_mode: o.ship_mode ?? 'shop',
      ship_payout: o.ship_payout ?? 0,
      ship_touched: true,
      items: o.items,
    };
  }

  /** Khách của đơn đã lưu, lấy từ danh sách khách (khách vừa tạo chưa có trong danh sách ⇒ giữ bản trên màn). */
  function customerOf(o: Order, current: DraftCustomer | null): DraftCustomer | null {
    if (!o.customer_id) return null;
    const c = catalog?.customers.find((x) => x.id === o.customer_id);
    if (c) return toDraftCustomer(c);
    if (current?.id === o.customer_id) return current;
    return { id: o.customer_id, name: 'Khách', description: null, phone: null, address: null, is_new: false };
  }

  // Chủ đổi loại đơn mặc định của quầy (danh mục mới đồng bộ về) ⇒ đơn mới chưa có món, chưa tự chọn thì theo mặc định mới.
  const defaultDine = catalog?.profile.default_dine_type;
  useEffect(() => {
    if (!defaultDine || savedRef.current) return;
    setDraft((prev) => (prev ? withDefaultDineType(prev, { default_dine_type: defaultDine }, freeTable()) : prev));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [defaultDine]);

  const menuId = catalog?.profile.menu_id ?? '';
  // Thực đơn vừa hiện (giỏ mới dựng lại) ⇒ cuộn về chỗ cũ nếu cùng menu.
  const menuEl = useRef<HTMLDivElement | null>(null);
  const menuRestored = useRef(false);
  useLayoutEffect(() => {
    const el = menuEl.current;
    if (!el || menuRestored.current) return;
    menuRestored.current = true;
    const m = menuScroll?.current;
    if (m && m.menu === menuId) el.scrollTop = m.top;
  });

  const cell = 'min-h-0 md:col-start-2 md:row-span-2 md:row-start-1';
  if (!catalog)
    return (
      <div className={cell}>
        <Splash />
      </div>
    );
  if (!draft)
    return (
      <div className={cell}>
        <Splash />
      </div>
    );

  const cat = catalog;
  const d = draft;
  const total = draftTotal(d);
  const dirty = saved ? draftChanged(d, saved) : d.items.length > 0 || d.label.trim() !== '' || d.address.trim() !== '' || d.customer !== null;
  const empty = d.items.length === 0;
  /** Shipper ngoài chưa chọn tiền trả shipper / chưa có món: chưa lưu / ra món / thanh toán được. */
  const problem = draftProblem(d);
  const noPayout = shipProblem(d) === 'bad_ship_payout';
  const blocked = !!problem || busy || mic.phase !== 'idle';
  /** Tại chỗ chưa có bàn (hết bàn trống): chặn Tạo đơn / Thanh toán. Luật chỉ ở giỏ, server không kiểm (ADR 0010). */
  const choices = choicesNow();
  // Danh mục chưa có bàn nào (bản lưu trên máy từ trước khi có bảng `tables`) ⇒ không có gì để chọn, không chặn.
  const noTable = missingTable(d) && choices.length > 0;
  // Dòng đang chọn đã bị bớt hết / đổi đi ⇒ coi như không chọn.
  const swapLine = swapId ? (d.items.find((it) => it.id === swapId) ?? null) : null;
  const soldOut = soldOutAt(cat.sold_out, cat.profile.id, businessDate(new Date(), cat.config.timezone));

  async function toggleSoldOut(kind: 'product' | 'topping', id: string, sold_out: boolean) {
    if (markingPending) return;
    setError(null);
    setMarkingPending(`${kind}:${id}`);
    try {
      await pos.setSoldOut({ item_kind: kind, item_id: id, sold_out });
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setMarkingPending(null);
    }
  }

  function edit(fn: (d: CartDraft) => CartDraft) {
    setError(null);
    try {
      setDraft(fn(d));
    } catch (e) {
      setError(errorMessage(e));
    }
  }

  /** Thêm món ⇒ Trang giỏ nhảy tới trang chứa dòng vừa thêm. Đổi món, +/− ⇒ giữ trang. */
  function jumpTo(prev: CartDraft['items'], next: CartDraft['items']) {
    const i = touchedLine(prev, next);
    if (i >= 0) setAnchor(i);
  }

  /** Bấm món ⇒ thêm thẳng một phần, không topping; đang chọn dòng (khách đổi món) ⇒ thay dòng đó. */
  function onProduct(p: Product) {
    const target = swapLine?.id;
    edit((x) => {
      if (target) return { ...x, items: replaceWithProduct(x.items, target, uuidv7(), p, [], menuId) };
      const items = addProduct(x.items, uuidv7(), p, [], menuId, 1);
      jumpTo(x.items, items);
      return { ...x, items };
    });
    setSwapId(null);
  }

  /** Chạy một thao tác ghi (chặn bấm đúp: không bao giờ tạo hai đơn). */
  async function run(fn: () => Promise<void>) {
    if (busyRef.current) return;
    busyRef.current = true;
    setBusy(true);
    setError(null);
    try {
      await fn();
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  }

  const done = (r: OrderDone = {}) => {
    finished.current = true;
    onDone(r);
  };

  /** Tạo đơn: đơn vừa tạo thành đơn đang chọn (giỏ giữ đơn đó để ra món / thanh toán tiếp). */
  const save = () =>
    run(async () => {
      const isNew = !savedRef.current;
      const o = await flush();
      if (isNew) playSound('created');
      done({ selectId: o.id });
    });
  const serve = () =>
    run(async () => {
      const o = await flush();
      if (o.status === 'open') await pos.serveOrder(o.id);
      done();
    });
  /**
   * Mở thanh toán trong giỏ: chỉ hiện phần TM / CK / bảng Ghi nợ, KHÔNG lưu đơn (bấm nhầm hình thức rồi "‹ Giỏ" không được tạo đơn,
   * in bill bếp). Đơn được lưu (đơn mới ⇒ tạo đơn) khi bấm xác nhận thu.
   */
  const openPay = (method: PayMethod) => {
    if (busyRef.current) return;
    setError(null);
    setSwapId(null);
    setCartOpen(true);
    setPaying({ method, back: null });
  };
  const pickPayMethod = (method: PayMethod) => setPaying((cur) => ({ method, back: method === 'debt' ? (cur?.method ?? null) : null }));
  /** Lưu đơn (đơn mới ⇒ tạo đơn) rồi thu tiền ngay. */
  const payNow = (payment: (o: Order) => PaymentInput, toast: (o: Order) => string) =>
    run(async () => {
      // Đơn mới: thẻ không hiện trong hàng đợi (chỉ lóe lên rồi mất). Đơn đã có thẻ ⇒ thẻ hiện "Đã thanh toán" rồi biến mất.
      const fresh = !savedRef.current || createdHere.current === savedRef.current.id;
      if (fresh) hideCard(savedRef.current?.id ?? newIdRef.current);
      try {
        const o = await flush();
        await pos.payOrder(o.id, payment(o));
        playSound('paid');
        done({ toast: { text: toast(o), tone: 'ok' }, paidId: fresh ? undefined : o.id });
      } catch (e) {
        if (fresh) hideCard(null);
        throw e;
      }
    });
  const confirmPay: ConfirmPay = (payment, toast) => void payNow(() => payment, (o) => toast(o.code));
  const remove = (reason: DeleteReason) =>
    run(async () => {
      if (!saved) return;
      await pos.deleteOrder(saved.id, reason);
      setDialog(null);
      done({ toast: { text: `Đã xóa đơn ${saved.code}`, tone: 'info' } });
    });

  /**
   * Giọng nói (mục 4.12): kết quả `voice-order` ⇒ điền giỏ rồi tạo đơn ngay bằng đúng đường Tạo đơn (vào hàng đợi, tự in phiếu bếp),
   * lưu xong giỏ về đơn mới. Không ra món / lưu lỗi ⇒ không lưu (lưu lỗi thì giỏ giữ các món vừa điền + báo lỗi như Tạo đơn).
   */
  voiceMenuNow.current = () =>
    voiceMenu({ menuId, products: cat.products, toppings: cat.toppings, combos: cat.combos, choices: choicesNow(), soldOut });

  voiceResult.current = async (r) => {
    const x = draftRef.current;
    if (!x || savedRef.current || busyRef.current) return { ok: false, speech: VOICE_FAILED };
    const out = voiceOrderDraft(r, {
      base: x,
      menuId,
      products: cat.products,
      toppings: cat.toppings,
      combos: cat.combos,
      choices: choicesNow(),
      soldOut,
      newId: uuidv7,
    });
    if (!out.ok) return out;
    if (draftProblem(out.draft)) return { ok: false, speech: VOICE_FAILED };
    busyRef.current = true;
    setBusy(true);
    setError(null);
    draftRef.current = out.draft;
    setDraft(out.draft);
    jumpTo(x.items, out.draft.items);
    try {
      await flush();
      playSound('created');
      done();
      return { ok: true, speech: out.speech };
    } catch (e) {
      setError(errorMessage(e));
      return { ok: false, speech: VOICE_FAILED };
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  };

  /**
   * Luật rời đơn (bỏ chọn, chọn thẻ khác, sang màn khác): đơn đã lưu ⇒ ghi nốt phần đang chờ tự lưu rồi đi, không hỏi.
   * Đơn mới đã có món, hoặc đơn ship không lưu được (thiếu tiền trả shipper) ⇒ hỏi "Bỏ thay đổi?".
   */
  function requestLeave(go: () => void) {
    if (busyRef.current) return;
    if (saved && !problem)
      void run(async () => {
        await flushAuto();
        go();
      });
    else if (dirty) setDialog({ kind: 'discard', go });
    else go();
  }
  latestLeave.current = requestLeave;

  const itemCount = d.items.reduce((s, it) => s + it.qty, 0);
  /** Điện thoại: tiêu đề hàng tóm tắt giỏ (Figma BHP1 / BHP2): "Đơn mới · 5 món", "#K7Q · Bàn 3". */
  const phoneTitle = `${saved ? `#${saved.code}` : 'Đơn mới'} · ${empty ? 'chưa có món' : saved && d.label.trim() ? d.label.trim() : `${itemCount} món`}`;
  /** Điện thoại: sheet giỏ phủ cả phần thực đơn (giỏ mở rộng, đang thanh toán; Figma BHP2 / BHP4 / BHP6). */
  const sheetFull = !isTablet && (cartOpen || !!paying);
  const isShip = d.dine_type === 'delivery';
  const { ship_fee: shipFee, ship_mode: shipMode, ship_payout: payout } = draftShip(d);
  const external = shipMode === 'external';
  /** Đơn đang thanh toán, theo bản nháp (đơn mới chưa có mã). */
  const payOrder: PayOrder = {
    code: saved?.code ?? null,
    items: d.items,
    total,
    ship_fee: shipFee,
    ship_mode: shipMode,
    ship_payout: payout,
    customer: isShip && d.customer ? { id: d.customer.id, name: d.customer.name, description: d.customer.description, phone: d.customer.phone } : null,
  };
  const cartQty = (productId: string) => d.items.reduce((s, it) => s + (it.product_id === productId ? it.qty : 0), 0);

  const dineSegment = (
    <Segmented
      stretch
      className="shrink-0"
      label="Tại chỗ / Mang về / Ship"
      value={d.dine_type}
      onChange={(t) => {
        edit((x) => setDineType(x, t, freeTable()));
        if (t !== 'dinein') setTableOpen(false);
        // Bấm Ship mà đơn chưa có địa chỉ ⇒ mở luôn Bảng giao hàng.
        if (t !== 'delivery') setShipOpen(false);
        else if (d.dine_type !== 'delivery' && !d.address.trim()) setShipOpen(true);
      }}
      options={DINE_TYPES.map(({ id, Icon }) => ({ key: id, label: DINE_LABELS[id], icon: Icon, testId: `order-dine-${id}` }))}
    />
  );

  const labelField = (
    <span className="relative min-w-0 flex-1">
      <Tag aria-hidden className={FIELD_ICON} />
      <input
        className={`${FIELD} pl-[39px]`}
        aria-label="Nhãn"
        placeholder="Nhãn (tùy chọn)"
        maxLength={40}
        value={d.label}
        onChange={(e) => edit((x) => ({ ...x, label: e.target.value }))}
        data-testid="order-label"
      />
    </span>
  );

  const pickTable = (name: string) => {
    edit((x) => setTable(x, name));
    setTableOpen(false);
    if (!saved && newTable) onNewTable?.(name);
  };
  const tableName = draftTable(d);

  /** Nút bàn (Figma CD6 / CD7 / CDP2): "Bàn X", hết bàn trống ⇒ "Chọn bàn" đỏ. Bấm mở / đóng bảng chọn bàn. */
  const tableButton = (
    <button
      type="button"
      className={`flex h-[45px] shrink-0 items-center gap-2 rounded-xl px-3.5 text-[15px] font-semibold leading-[19px] transition-colors duration-fast ${
        noTable
          ? 'border border-[#f8b4b4] bg-[#fdecec] text-[#b91c1c]'
          : tableOpen
            ? 'border-2 border-brand bg-white px-[13px] text-[#111]'
            : 'border border-line bg-white text-[#111]'
      }`}
      aria-expanded={tableOpen}
      aria-haspopup="dialog"
      onClick={() => setTableOpen((v) => !v)}
      data-testid="order-table"
      data-missing={noTable || undefined}
    >
      {noTable ? <CircleAlert aria-hidden className="h-4 w-4" /> : <Armchair aria-hidden className="h-4 w-4 text-[#6d6d6d]" />}
      <span>{noTable ? 'Chọn bàn' : `Bàn ${tableName}`}</span>
      {!noTable && (tableOpen ? <ChevronUp aria-hidden className="h-4 w-4 text-[#888]" /> : <ChevronDown aria-hidden className="h-4 w-4 text-[#888]" />)}
    </button>
  );

  /** Lưới bàn 4 cột (cùng kiểu ô ở cột đơn): bàn đang chọn cam đặc; bàn có đơn vẫn chọn được, dòng dưới "có đơn". */
  const tableGrid = (
    <div className="grid grid-cols-4 gap-2" role="listbox" aria-label="Chọn bàn">
      {choices.map((c) => {
        const look = TABLE_LOOK[c.name === tableName ? 'selected' : c.state];
        return (
          <button
            key={c.name}
            type="button"
            role="option"
            aria-selected={c.name === tableName}
            className={`flex h-[52px] min-w-0 flex-col items-center justify-center gap-0.5 rounded-[10px] px-1 text-center transition-colors duration-fast ${look.box}`}
            onClick={() => pickTable(c.name)}
            data-testid={`table-pick-${c.name}`}
            data-state={c.state}
          >
            <span className={`w-full truncate text-[15px] font-bold leading-[18px] ${look.title}`}>{c.name}</span>
            <span className={`w-full truncate text-[11px] font-medium leading-[14px] ${look.sub}`}>{c.state === 'empty' ? 'trống' : 'có đơn'}</span>
          </button>
        );
      })}
    </div>
  );

  /** Tablet: khung ngay dưới nút bàn (Figma CD6). */
  const tablePanel = (
    <div className="flex shrink-0 flex-col gap-3 rounded-2xl border border-line bg-white p-3 shadow-raised" data-testid="table-picker">
      <div className="flex items-start gap-3">
        <span className="flex min-w-0 flex-1 flex-col gap-0.5">
          <span className="text-base font-bold leading-[21px] text-[#111]">Chọn bàn</span>
          <span className="text-xs leading-[15px] text-[#888]">Bàn đang có đơn vẫn chọn được</span>
        </span>
        <button type="button" className="flex h-8 w-8 shrink-0 items-center justify-center rounded-[10px] bg-[#f3f3f3] text-[#111]" onClick={() => setTableOpen(false)} aria-label="Đóng">
          <X aria-hidden className="h-4 w-4" />
        </button>
      </div>
      {tableGrid}
    </div>
  );

  const lineH = isTablet ? LINE_H.tablet : LINE_H.phone;
  const pageView = cartPage(
    d.items.map((it) => lineH[it.toppings_snap.length > 0 ? 1 : 0]),
    linesH,
    PAGER_H,
    anchor,
  );
  const pages = pageView.starts.length;

  /**
   * Dòng món (Figma BH2): ô ảnh, tên, topping dòng phụ, thành tiền cam đậm, −/+ 36. Bấm tên ⇒ chọn dòng để đổi món.
   * Trang giỏ (Figma GB7–GB10 / GBP7–GBP10): chỉ hiện các dòng vừa khung, thanh ▲ n / N ▼ ở đáy khung khi nhiều trang.
   */
  const cartLines = (
    <div ref={setLinesEl} className={`${cartOpen ? 'flex' : 'hidden'} min-h-0 flex-1 flex-col md:flex`} data-testid="cart-lines-area">
      <ul className="flex min-h-0 flex-1 flex-col overflow-y-auto md:px-4" data-testid="cart-lines">
        {empty && (
          <li className="flex flex-1 flex-col items-center justify-center gap-2 py-8 text-center">
            <span aria-hidden className="flex h-16 w-16 items-center justify-center rounded-full bg-[#f4f4f4] text-[#b5b5b5]">
              <ShoppingBag className="h-7 w-7" />
            </span>
            <span className="text-base font-semibold leading-5 text-[#111]">Chưa có món</span>
            <span className="text-[13px] leading-4 text-[#888]">Bấm món để thêm</span>
          </li>
        )}
        {d.items.slice(pageView.start, pageView.end).map((it) => {
          const picking = swapLine?.id === it.id;
          return (
            <li
              key={it.id}
              data-testid={`cart-line-${it.id}`}
              data-product={it.product_id}
              data-swapping={picking || undefined}
              className={`flex items-center gap-3 border-b py-2 last:border-b-0 md:py-3 ${picking ? 'rounded-xl border-brand bg-[#ffeee7] px-2 ring-2 ring-brand/30' : 'border-line'}`}
            >
              <ItemThumb className="h-11 w-11 rounded-xl md:h-[52px] md:w-[52px]" iconClass="h-5 w-5 md:h-6 md:w-6" />
              <button
                type="button"
                className="flex min-w-0 flex-1 flex-col gap-[3px] rounded-lg text-left"
                aria-pressed={picking}
                aria-label={`Đổi món ${lineSummary(it)}`}
                onClick={() => {
                  // Điện thoại: chọn dòng để đổi ⇒ thu gọn giỏ cho thấy thực đơn.
                  if (!picking) setCartOpen(false);
                  setSwapId((cur) => (cur === it.id ? null : it.id));
                }}
                data-testid={`cart-line-${it.id}-pick`}
              >
                <span className="truncate text-sm font-semibold leading-[18px] text-[#111]">{it.name_snap}</span>
                {it.toppings_snap.length > 0 && <span className="truncate text-xs leading-[15px] text-[#888]">+ {it.toppings_snap.map((t) => t.name).join(', ')}</span>}
                <span className="num text-[13px] font-semibold leading-4 text-[#c2380a]" data-testid={`cart-line-${it.id}-total`}>
                  {picking ? 'Chọn món mới…' : formatVnd(lineTotal(it))}
                </span>
              </button>
              <span className="flex shrink-0 items-center gap-1">
                <button type="button" className={QTY_BTN} onClick={() => edit((x) => ({ ...x, items: stepLineQty(x.items, it.id, -1) }))} aria-label="Bớt" data-testid={`cart-line-${it.id}-minus`}>
                  <Minus aria-hidden className="h-[18px] w-[18px]" />
                </button>
                <span className="num w-[26px] text-center text-[15px] font-bold leading-[19px] text-[#111]" data-testid={`cart-line-${it.id}-qty`}>
                  {it.qty}
                </span>
                <button type="button" className={QTY_BTN} onClick={() => edit((x) => ({ ...x, items: stepLineQty(x.items, it.id, 1) }))} aria-label="Thêm" data-testid={`cart-line-${it.id}-plus`}>
                  <Plus aria-hidden className="h-[18px] w-[18px]" />
                </button>
              </span>
            </li>
          );
        })}
      </ul>
      {pages > 1 && (
        <div className="flex shrink-0 items-center justify-center gap-4 pb-1 pt-2" data-testid="cart-pager">
          <button
            type="button"
            className={PAGER_BTN}
            disabled={pageView.page === 0}
            onClick={() => setAnchor(pageView.starts[pageView.page - 1])}
            aria-label="Trang trước"
            data-testid="cart-page-prev"
          >
            <ChevronUp aria-hidden className="h-5 w-5" />
          </button>
          <span className="num min-w-8 text-center text-[15px] font-bold leading-[19px] text-[#111]" data-testid="cart-page">
            {pageView.page + 1} / {pages}
          </span>
          <button
            type="button"
            className={PAGER_BTN}
            disabled={pageView.page === pages - 1}
            onClick={() => setAnchor(pageView.starts[pageView.page + 1])}
            aria-label="Trang sau"
            data-testid="cart-page-next"
          >
            <ChevronDown aria-hidden className="h-5 w-5" />
          </button>
        </div>
      )}
    </div>
  );

  const errorNotice = (
    <Notice testId="order-error" tone="error">
      {error ?? (saved && empty ? 'Đơn không còn món nào: thêm món, hoặc bấm Xóa đơn.' : null)}
    </Notice>
  );

  const payBtn = (
    <button type="button" className={staffBtn('primary', 'lg', 'w-full shrink-0 max-md:min-h-12')} disabled={blocked || empty || noTable} onClick={() => openPay('cash')} data-testid="order-pay">
      <Wallet aria-hidden />
      <span>
        Thanh toán ·{' '}
        <span className="num" data-testid="order-total">
          {formatVnd(total)}
        </span>
      </span>
    </button>
  );

  /** Đơn mới: chỉ Tạo đơn. Đơn đã tạo: Đã ra món (khi còn chờ ra món) + Xóa đơn. */
  const actionRow = (
    <div className="order-2 grid shrink-0 grid-cols-2 gap-2 md:order-none">
      {!saved && (
        <button type="button" className={staffBtn('secondary', 'md', 'col-span-2')} disabled={blocked || empty || noTable} onClick={() => void save()} data-testid="order-save">
          <Save aria-hidden />
          Tạo đơn
        </button>
      )}
      {saved?.status === 'open' && (
        <button type="button" className={staffBtn('secondary')} disabled={blocked} onClick={() => void serve()} data-testid="order-serve">
          <ChefHat aria-hidden />
          Đã ra món
        </button>
      )}
      {saved && (
        <button
          type="button"
          className={staffBtn('danger', 'md', saved.status === 'served' ? 'col-span-2' : '')}
          disabled={busy}
          onClick={() => setDialog({ kind: 'delete' })}
          data-testid="order-delete"
        >
          <Trash2 aria-hidden />
          Xóa đơn
        </button>
      )}
    </div>
  );

  // Điện thoại: hàng đợi ở trên, thực đơn cuộn ở giữa, giỏ (thu gọn còn một dòng) + nút thao tác luôn ở đáy:
  // bấm món là thấy ngay số món / tổng tiền, không phải cuộn xuống mới tạo đơn được.
  // Tablet (md+), theo Figma: hàng đợi + thực đơn ở cột giữa, cột giỏ trắng bên phải (đầu đơn ở đầu cột).
  return (
    <div data-testid="order-screen" data-menu={menuId} data-order={saved?.id} className="contents">
      <div
        ref={menuEl}
        data-testid="menu-scroll"
        onScroll={(e) => {
          if (menuScroll) menuScroll.current = { menu: menuId, top: e.currentTarget.scrollTop };
        }}
        className={`${sheetFull ? 'hidden' : 'flex'} row-start-2 min-h-0 flex-col gap-3 overflow-y-auto px-4 py-3 md:col-start-2 md:row-span-2 md:row-start-1 md:flex md:p-5`}
      >
        {swapLine && (
          <div
            data-testid="swap-banner"
            role="status"
            className="sticky top-0 z-10 flex items-center gap-3 rounded-xl border border-brand-line bg-brand-soft px-4 py-3 text-lg font-medium text-brand-deep shadow-card"
          >
            <ArrowLeftRight aria-hidden className="h-5 w-5 shrink-0" />
            <span className="min-w-0 flex-1">
              Đổi <b>{lineSummary(swapLine)}</b>: bấm món mới để thay
            </span>
            <button type="button" className="btn btn-secondary shrink-0" onClick={() => setSwapId(null)} data-testid="swap-cancel">
              <X aria-hidden className="h-5 w-5" />
              Thôi
            </button>
          </div>
        )}
        <MenuBoard
          catalog={cat}
          onProduct={onProduct}
          cartQty={cartQty}
          onStepProduct={(p, delta) => edit((x) => ({ ...x, items: stepProductQty(x.items, p.id, delta) }))}
          soldOut={soldOut}
          marking={{
            active: marking,
            onToggleActive: () => {
              setSwapId(null);
              setMarking((m) => !m);
            },
            onToggle: (kind, id, v) => void toggleSoldOut(kind, id, v),
            pending: markingPending,
          }}
        />
      </div>

      <aside
        data-testid="cart"
        className={`${sheetFull ? 'row-span-2 row-start-2' : 'row-start-3 max-h-[78vh]'} relative flex min-w-0 flex-col gap-2.5 rounded-t-3xl bg-white px-4 pb-[max(20px,env(safe-area-inset-bottom))] pt-2 shadow-raised md:col-start-3 md:row-span-2 md:row-start-1 md:max-h-none md:min-h-0 md:gap-0 md:rounded-none md:border-l md:border-line md:p-0 md:shadow-none`}
      >
        <SheetHandle className="md:hidden" />
        {/* Đầu giỏ. Tablet (Figma BH1 / BH3): ô icon, "Đơn mới" / "Đơn #mã" + trạng thái lưu, in lại phiếu bếp, ✕ bỏ chọn.
            Điện thoại (Figma BHP1 / BHP2): một hàng tóm tắt (ô túi + số món, tiêu đề, tổng), bấm để mở / thu gọn giỏ; đang chọn đơn ⇒ in lại + ✕ thay mũi tên. */}
        <div className="flex shrink-0 items-center gap-3 md:border-b md:border-line md:px-4 md:py-3.5">
          <button type="button" className="flex min-w-0 flex-1 items-center gap-3 text-left md:hidden" aria-expanded={cartOpen} onClick={() => setCartOpen((v) => !v)} data-testid="cart-toggle">
            <span className="icon-tile relative h-11 w-11 rounded-xl bg-[#ffeee7] text-brand">
              <ShoppingBag aria-hidden className="h-[22px] w-[22px]" />
              {itemCount > 0 && (
                <span className="num absolute -right-1.5 -top-1.5 flex h-5 min-w-5 items-center justify-center rounded-full border-2 border-white bg-brand px-1 text-[11px] font-bold leading-[14px] text-white">
                  {itemCount}
                </span>
              )}
            </span>
            <span className="flex min-w-0 flex-1 flex-col gap-0.5">
              <span className="truncate text-[15px] font-bold leading-[19px] text-[#111]">{phoneTitle}</span>
              {shipFee > 0 || payout > 0 ? (
                <span className="num truncate text-xs leading-[15px] text-[#888]" data-testid="cart-ship-breakdown">
                  {formatVnd(orderTotal(d.items))}
                  {shipFee > 0 && ` + ${external ? 'phụ thu' : 'phí'} ${formatVnd(shipFee)}`}
                  {payout > 0 && ` · trả ship ${formatVnd(payout)}`}
                </span>
              ) : (
                <span className="truncate text-xs leading-[15px] text-[#888]">{cartOpen ? 'Bấm để thu gọn' : 'Bấm để xem giỏ'}</span>
              )}
            </span>
            <span className="num shrink-0 text-lg font-bold leading-[23px] text-[#111]" data-testid="cart-total">
              {formatVnd(total)}
            </span>
            {!saved && <ChevronUp aria-hidden className={`h-5 w-5 shrink-0 text-[#6d6d6d] transition-transform duration-fast ${cartOpen ? 'rotate-180' : ''}`} />}
          </button>
          <IconTile icon={Receipt} className="hidden h-11 w-11 rounded-xl md:flex" iconClass="h-[22px] w-[22px]" tone="bg-[#ffeee7] text-brand" />
          {saved ? (
            <span className="hidden min-w-0 flex-1 flex-col gap-1 md:flex">
              <span className="truncate text-lg font-bold leading-[23px] text-[#111]">
                Đơn #
                <span className="font-mono leading-none tracking-wider" data-testid="order-code">
                  {saved.code}
                </span>
              </span>
              <span className="flex flex-wrap items-center gap-1.5">
                <Badge tone={autoPending ? 'amber' : empty ? 'gray' : 'green'} icon={autoPending || empty ? undefined : Check} testId="order-autosave" data-state={autoPending ? 'saving' : 'saved'}>
                  {autoPending ? 'Đang lưu…' : empty ? 'Chưa lưu: đơn trống' : 'Đã lưu'}
                </Badge>
                {saved.status === 'open' ? (
                  <Badge tone="amber" icon={ChefHat} testId="order-status">
                    Chờ ra món
                  </Badge>
                ) : (
                  <Badge tone="blue" icon={Wallet} testId="order-status">
                    Chờ thanh toán
                  </Badge>
                )}
              </span>
            </span>
          ) : (
            <span className="hidden min-w-0 flex-1 flex-col gap-1 md:flex">
              <span className="text-lg font-bold leading-[23px] text-[#111]" data-testid="order-code">
                Đơn mới
              </span>
              <span className="text-xs leading-[15px] text-[#888]">{empty ? 'Chưa có món' : 'Chưa lưu'}</span>
            </span>
          )}
          {mic.available && !paying && (isTablet || (!saved && !orderId)) && (
            <VoiceMicButton mic={mic} disabled={!!orderId || !!saved || conn === 'offline' || busy} offline={conn === 'offline'} compact={!isTablet || !!saved || !!orderId} />
          )}
          {(saved || newTable) && (
            <span className="flex shrink-0 items-center gap-2">
              {saved && <ReprintKitchenButton orderId={saved.id} code={saved.code} testId="order-reprint" className="h-9 w-9 md:h-10 md:w-10" />}
              <button
                type="button"
                className={iconBtn('h-9 w-9 md:h-10 md:w-10')}
                onClick={() => requestLeave(onClose)}
                aria-label="Bỏ chọn, về đơn mới"
                title="Bỏ chọn, về đơn mới"
                data-testid="order-deselect"
              >
                <X aria-hidden className="h-4 w-4 md:h-[18px] md:w-[18px]" />
              </button>
            </span>
          )}
        </div>
        {paying ? (
          <div className="flex min-h-0 flex-1 flex-col">
            <CartPay
              key={saved?.id ?? newIdRef.current}
              order={payOrder}
              method={paying.method}
              busy={busy}
              error={paying.method === 'debt' ? null : error}
              onMethod={pickPayMethod}
              onBack={() => {
                setError(null);
                setPaying(null);
              }}
              onConfirm={confirmPay}
            />
          </div>
        ) : (
          <>
            {/* Tablet: loại đơn + nhãn + món cuộn chung, đơn ship (nhiều hàng chọn) không đẩy phần tóm tắt ra khỏi cột (Figma BH7).
                Điện thoại: `contents`, các phần nằm thẳng trong sheet giỏ; nhãn + dòng món chỉ hiện khi mở rộng. */}
            <div className="contents md:relative md:flex md:min-h-0 md:flex-1 md:flex-col">
              <div className="contents md:flex md:min-h-0 md:flex-1 md:flex-col md:overflow-y-auto">
                <div className="contents md:flex md:shrink-0 md:flex-col md:gap-2.5 md:px-4 md:py-3.5">
                  {mic.available && <VoiceNotice mic={mic} />}
                  {dineSegment}
                  {/* Mọi thông tin ship gom vào một dòng tóm tắt, bấm mở Bảng giao hàng (Figma GB1–GB3 / GBP1–GBP3). */}
                  {isShip && <ShipSummary draft={d} onOpen={() => setShipOpen(true)} />}
                  {/* Đơn Tại chỗ: nút bàn + nhãn chung một hàng (Figma CD6 / CDP2). Hết bàn trống ⇒ nút đỏ + dòng báo (CD7). */}
                  <span className={`${cartOpen ? 'flex' : 'hidden'} shrink-0 gap-2 md:flex`}>
                    {d.dine_type === 'dinein' && choices.length > 0 && tableButton}
                    {labelField}
                  </span>
                  {noTable && (
                    <span className={`${cartOpen ? 'flex' : 'hidden'} shrink-0 items-center gap-1.5 text-[13px] font-medium leading-4 text-[#b91c1c] md:flex`} data-testid="order-table-missing">
                      <CircleAlert aria-hidden className="h-3.5 w-3.5" />
                      Hết bàn trống · chọn bàn để tạo đơn
                    </span>
                  )}
                  {tableOpen && isTablet && d.dine_type === 'dinein' && tablePanel}
                </div>
                {cartLines}
              </div>
              {mic.available && <VoicePanel mic={mic} phone={!isTablet} />}
            </div>
            {/* Chân giỏ (Figma GT1–GT3 / GTP1–GTP3): chỉ nút. Tổng nằm trên nút Thanh toán; số món, phí ship, hình thức thanh toán chỉ hiện khi bấm Thanh toán. */}
            <div className="contents md:relative md:flex md:shrink-0 md:flex-col md:gap-2.5 md:border-t md:border-line md:bg-white md:px-4 md:pb-4 md:pt-3">
              {errorNotice}
              {payBtn}
              {actionRow}
            </div>
          </>
        )}
        {paying?.method === 'debt' && (
          <DebtSheet
            order={payOrder}
            busy={busy}
            error={error}
            onClose={() => {
              setError(null);
              setPaying((cur) => (cur?.back ? { method: cur.back, back: null } : null));
            }}
            onConfirm={confirmPay}
          />
        )}
      </aside>

      {shipOpen && isShip && (
        <ShipSheet
          draft={d}
          book={book}
          subtitle={`${saved ? `#${saved.code}` : 'Đơn mới'} · tổng ${formatVnd(total)}`}
          onEdit={edit}
          onTypingAddress={setTypingAddress}
          onClose={() => {
            setTypingAddress(false);
            setShipOpen(false);
          }}
        />
      )}

      {tableOpen && !isTablet && d.dine_type === 'dinein' && (
        <Sheet testId="table-picker" size="md" title="Chọn bàn" subtitle="Bàn đang có đơn vẫn chọn được" onClose={() => setTableOpen(false)}>
          {tableGrid}
        </Sheet>
      )}

      {dialog?.kind === 'delete' && (
        <Sheet
          testId="delete-sheet"
          size="md"
          title={`Xóa đơn ${saved?.code ? `#${saved.code}` : ''}?`}
          subtitle="Chọn lý do để ghi vào nhật ký"
          icon={<IconTile icon={Trash2} className="h-11 w-11 rounded-xl" iconClass="h-[22px] w-[22px]" tone="bg-[#fdecec] text-[#dc2626]" />}
        >
          <div className="grid grid-cols-2 gap-2.5">
            {DELETE_REASONS.map((r) => (
              <button key={r.id} type="button" className={staffBtn('danger', 'md', 'min-h-[47px] px-2')} disabled={busy} onClick={() => void remove(r.id)} data-testid={`delete-reason-${r.id}`}>
                {r.label}
              </button>
            ))}
          </div>
          <button type="button" className={staffBtn('secondary', 'md', 'min-h-[47px] w-full')} onClick={() => setDialog(null)} data-testid="delete-cancel">
            Không xóa
          </button>
        </Sheet>
      )}

      {dialog?.kind === 'discard' && (
        <Sheet
          testId="discard-sheet"
          size="sm"
          title="Bỏ thay đổi?"
          subtitle={
            saved
              ? `Đơn ${saved.code} chưa lưu được (${noPayout ? 'chưa chọn tiền trả shipper' : 'không còn món'}). Rời đơn sẽ bỏ các thay đổi.`
              : `Đơn mới chưa lưu${itemCount > 0 ? ` có ${itemCount} món` : ''}. Rời đơn sẽ bỏ các thay đổi này.`
          }
        >
          <div className="grid grid-cols-2 gap-2.5">
            <button type="button" className={staffBtn('secondary', 'md', 'min-h-[47px]')} onClick={() => setDialog(null)} data-testid="discard-no">
              Ở lại
            </button>
            <button
              type="button"
              className={staffBtn('dangerSolid', 'md', 'min-h-[47px]')}
              onClick={() => {
                const go = dialog.go;
                setDialog(null);
                go();
              }}
              data-testid="discard-yes"
            >
              Bỏ thay đổi
            </button>
          </div>
        </Sheet>
      )}
    </div>
  );
}
