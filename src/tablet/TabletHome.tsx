import { useEffect, useMemo, useRef, useState, useSyncExternalStore, type MouseEvent, type ReactNode } from 'react';
import { Link, NavLink, Navigate, Route, Routes, useLocation, useNavigate, useParams } from 'react-router-dom';
import { ChevronRight, CloudOff, HandCoins, KeyRound, Menu as MenuIcon, Power, RefreshCw, ShoppingBag, Store, UserRound, Wallet, WifiOff, X, type LucideIcon } from 'lucide-react';
import { startTablet, tabletStore } from '@/lib/pos';
import { startPrinting } from '@/lib/print';
import { ConnectionBadge } from '@/app/ConnectionBadge';
import { APP_VERSION } from '@/app/version';
import { useTabletName } from '@/app/useActivation';
import { Splash } from '@/app/ui';
import { useIsTablet } from '@/app/useMediaQuery';
import { SheetHandle, iconBtn } from '@/app/kit';
import { hhmm } from '@/domain/time';
import type { Activation, ConnState, TabletShift } from '@/pos';
import { CloseShiftScreen } from './CloseShiftScreen';
import { DebtScreen } from './DebtScreen';
import { ExpenseScreen } from './ExpenseScreen';
import { OpenShiftScreen } from './OpenShiftScreen';
import { PrintErrorToast, PrinterButton } from './PrinterStatus';
import { SalesScreen } from './SalesScreen';
import { ToastHost } from './Toast';
import { LeaveGuardContext, TabletContext, useLeave, type LeaveGuard, type TabletCtx } from './parts';

/**
 * Màn bán hàng của tablet (mục 7): chưa có ca ⇒ chọn tên + Mở ca; có ca ⇒ màn Bán hàng (hàng đợi + thực đơn + giỏ), thanh toán, đóng ca.
 * Dữ liệu lấy thẳng từ server và cập nhật realtime (src/pos): mọi máy dùng chung hồ sơ tablet thấy cùng ca, cùng hàng đợi.
 * Mọi thao tác ghi thẳng lên server; mất kết nối thì không lưu được (báo rõ trên màn hình).
 *
 * Khung theo Figma "Makaryo":
 * - Tablet (md+): thanh tab trắng trên cùng (Figma CD1): tên quầy, tab Bán hàng / Thu nợ / Chi tiền / Đóng ca, ca đang mở, kết nối, máy in, chế độ chủ.
 *   Mọi màn đều nằm dưới thanh này; chỉ màn thanh toán chiếm trọn màn hình.
 * - Điện thoại: chỉ màn Bán hàng có header một dòng, menu phụ (Thu nợ · Chi tiền · Đóng ca · Chế độ chủ) trong nút ☰; màn khác tự có header riêng.
 * Trạng thái máy in là icon nhỏ cạnh chỉ báo kết nối; sự kiện một lần (đã thu, in lỗi…) là toast.
 * Tablet và điện thoại dựng header riêng (chọn bằng `useIsTablet`), nên mỗi data-testid chỉ có một bản trong DOM.
 */
export function TabletHome({ activation }: { activation: Activation }) {
  const snap = useSyncExternalStore(tabletStore.subscribe, tabletStore.getSnapshot);
  const tabletName = useTabletName(activation);
  const { pathname } = useLocation();
  const isTablet = useIsTablet();
  /** Luật rời đơn của giỏ trên màn Bán hàng: menu gọi trước khi sang màn khác. */
  const leaveGuard = useRef<LeaveGuard | null>(null);

  // Chạy suốt vòng đời app từ lúc vào màn bán hàng (kể cả khi chuyển sang chế độ chủ): không dừng khi rời màn.
  // Mỗi lần quay lại màn bán hàng (vd. vừa thoát chế độ chủ) thì tải lại ngay.
  useEffect(() => {
    startTablet(activation.tablet_profile_id);
    startPrinting(activation.tablet_profile_id);
    void tabletStore.refresh();
  }, [activation.tablet_profile_id]);

  const ctx = useMemo<TabletCtx | null>(
    () => (snap.open ? { activation, catalog: snap.catalog, shift: snap.open.shift, orders: snap.open.orders, expenses: snap.open.expenses ?? [] } : null),
    [activation, snap.catalog, snap.open],
  );

  const onQueue = pathname === '/';
  /** Thanh toán: toàn màn hình, không có thanh trên. */
  const fullScreen = pathname.startsWith('/order');
  const shift = ctx?.shift ?? null;
  /** Điện thoại có ca: Chế độ chủ nằm trong ☰ (thay thanh đáy cũ). */
  const phoneMenu = !!shift && !isTablet;
  const orders = ctx?.orders;

  return (
    <LeaveGuardContext.Provider value={leaveGuard}>
      <ToastHost extra={<PrintErrorToast canReprint={(id) => !!orders?.some((o) => o.id === id)} />}>
        <div data-testid="tablet-home" className="flex h-full flex-col bg-canvas">
          {fullScreen ? null : isTablet ? (
            <TopBar tabletName={tabletName} shift={shift} conn={snap.conn} printer={!!ctx} />
          ) : (
            (onQueue || !ctx) && (
              <header className="flex shrink-0 items-center gap-2 border-b border-line bg-white px-4 py-2.5">
                <div className="flex min-w-0 items-center gap-2.5">
                  <span aria-hidden className="icon-tile h-9 w-9 bg-brand text-white">
                    <Store className="h-[18px] w-[18px]" />
                  </span>
                  <h1 className="min-w-0 truncate text-[17px] font-bold leading-[22px] text-[#111]" data-testid="tablet-name" title={`v${APP_VERSION.split('-')[0]}`}>
                    {tabletName}
                  </h1>
                </div>
                {/* Figma BHP1: huy hiệu tên nhân viên bo 6 cạnh tên quầy. */}
                {shift && (
                  <span
                    data-testid="shift-staff"
                    className="flex min-w-0 shrink items-center gap-1 rounded-md bg-[#ffeee7] px-2 py-[3px] text-xs font-semibold leading-[15px] text-[#c2380a]"
                  >
                    <UserRound aria-hidden className="h-3 w-3 shrink-0" />
                    <span className="truncate">
                      <span className="sr-only">Ca của </span>
                      {shift.staff_name}
                    </span>
                  </span>
                )}
                <span className="ml-auto">
                  <ConnectionBadge state={snap.conn} />
                </span>
                {!phoneMenu && (
                  <GuardedLink to="/owner" className="btn btn-secondary min-h-[44px] min-w-[44px] shrink-0 px-2.5" data-testid="open-owner-mode" aria-label="Chế độ chủ">
                    <KeyRound aria-hidden className="h-5 w-5" />
                  </GuardedLink>
                )}
                {ctx && <PrinterButton />}
                {phoneMenu && <PhoneMenu shift={shift} tabletName={tabletName} />}
              </header>
            )
          )}

          <div className="flex min-h-0 min-w-0 flex-1 flex-col">
            {ctx && snap.conn === 'offline' && (
              <p
                data-testid="offline-banner"
                role="alert"
                className="flex items-center gap-2 border-b border-[#f5c2c2] bg-[#fdecec] px-4 py-[9px] text-[13px] font-semibold leading-4 text-[#b91c1c] md:px-5 md:py-2.5"
              >
                <WifiOff aria-hidden className="h-4 w-4 shrink-0" />
                <span className="md:hidden">Mất kết nối: đơn, thanh toán… chưa lưu được.</span>
                <span className="hidden md:inline">Mất kết nối máy chủ: đơn, thanh toán, đóng ca… sẽ không lưu được cho tới khi có mạng.</span>
              </p>
            )}
            <div className="min-h-0 flex-1">
              {!ctx ? (
                snap.error ? (
                  <LoadError />
                ) : (
                  <Splash />
                )
              ) : (
                <TabletContext.Provider value={ctx}>
                  <TabletRoutes hasShift={!!ctx.shift} />
                </TabletContext.Provider>
              )}
            </div>
          </div>
        </div>
      </ToastHost>
    </LeaveGuardContext.Provider>
  );
}

/** Chữ cái đầu tên nhân viên (avatar trên thanh tab tablet, bảng ☰ điện thoại). */
const initial = (name: string) => name.trim().charAt(0).toLocaleUpperCase('vi') || '?';

/** Các mục menu bán hàng (thanh tab tablet, bảng ☰ điện thoại). */
const NAV: ReadonlyArray<{ to: string; icon: LucideIcon; label: string; testId: string; end?: boolean }> = [
  { to: '/', icon: ShoppingBag, label: 'Bán hàng', testId: 'nav-sales', end: true },
  { to: '/debt', icon: HandCoins, label: 'Thu nợ', testId: 'open-debt' },
  { to: '/expenses', icon: Wallet, label: 'Chi tiền', testId: 'open-expenses' },
  { to: '/shift/close', icon: Power, label: 'Đóng ca', testId: 'open-close-shift' },
];

/**
 * Bấm sang màn khác: đi qua luật rời đơn của giỏ (đơn đã lưu ⇒ tự lưu; đơn mới có món ⇒ hỏi "Bỏ thay đổi?").
 * Bấm lại đúng màn đang mở thì không làm gì.
 */
function useGuardedClick(to: string, after?: () => void) {
  const leave = useLeave();
  const navigate = useNavigate();
  const { pathname, search } = useLocation();
  return (e: MouseEvent) => {
    e.preventDefault();
    if (pathname + search === to) return after?.();
    leave(() => {
      after?.();
      navigate(to);
    });
  };
}

function GuardedLink({ to, className, children, ...rest }: { to: string; className: string; children: ReactNode; 'data-testid'?: string; 'aria-label'?: string }) {
  const onClick = useGuardedClick(to);
  return (
    <Link to={to} className={className} onClick={onClick} {...rest}>
      {children}
    </Link>
  );
}

/**
 * Thanh tab trên cùng của tablet (Figma CD1, thay sidebar cũ): logo + tên quầy, các tab Bán hàng / Thu nợ / Chi tiền / Đóng ca
 * (chỉ khi có ca), bên phải là ca đang mở, kết nối, máy in, Chế độ chủ. Màn thanh toán không có thanh này.
 */
function TopBar({ tabletName, shift, conn, printer }: { tabletName: string; shift: TabletShift | null; conn: ConnState; printer: boolean }) {
  return (
    <header className="flex h-16 shrink-0 items-center gap-2 border-b border-line bg-white px-4">
      <span aria-hidden className="flex h-[38px] w-[38px] shrink-0 items-center justify-center rounded-[11px] bg-brand text-white">
        <Store className="h-5 w-5" />
      </span>
      <h1 className="ml-1 min-w-0 max-w-[180px] truncate text-[17px] font-bold leading-[22px] text-[#111]" data-testid="tablet-name" title={`v${APP_VERSION.split('-')[0]}`}>
        {tabletName}
      </h1>

      {shift && (
        <nav aria-label="Menu bán hàng" className="ml-6 flex shrink-0 items-center gap-1 rounded-[13px] bg-[#f1f1f1] p-1">
          {NAV.map((n) => (
            <TopTab key={n.to} {...n} />
          ))}
        </nav>
      )}

      <div className="ml-auto flex min-w-0 items-center">
        {shift && (
          <span data-testid="shift-staff" className="mr-3.5 flex min-w-0 items-center gap-2" title={`Ca của ${shift.staff_name}`}>
            <span aria-hidden className="flex h-[30px] w-[30px] shrink-0 items-center justify-center rounded-full bg-[#ffeee7] text-[13px] font-bold text-[#c2380a]">
              {initial(shift.staff_name)}
            </span>
            <span className="truncate text-[13px] font-medium leading-4 text-[#111]">
              <span className="sr-only">Ca của </span>
              {shift.staff_name} · từ {hhmm(shift.opened_at)}
            </span>
          </span>
        )}
        <ConnectionBadge state={conn} />
        {printer && <PrinterButton className="ml-2.5" />}
        <GuardedLink
          to="/owner"
          className="btn btn-secondary ml-2 min-h-[40px] shrink-0 gap-2 rounded-xl px-3.5 py-0 text-sm font-medium text-[#111] shadow-none"
          data-testid="open-owner-mode"
          aria-label="Chế độ chủ"
        >
          <KeyRound aria-hidden className="h-[18px] w-[18px]" />
          Chế độ chủ
        </GuardedLink>
      </div>
    </header>
  );
}

/** Một tab của thanh trên (tab đang mở: nền cam, chữ trắng; còn lại chữ xám trên nền xám của khay). */
function TopTab({ to, end, icon: Icon, testId, label }: (typeof NAV)[number]) {
  const onClick = useGuardedClick(to);
  return (
    <NavLink
      to={to}
      end={end}
      data-testid={testId}
      onClick={onClick}
      className={({ isActive }) =>
        `flex h-9 items-center gap-2 rounded-[10px] px-4 text-sm leading-[18px] transition-colors duration-fast ${
          isActive ? 'bg-brand font-semibold text-white hover:bg-brand-strong' : 'font-medium text-[#6d6d6d] hover:bg-white/70'
        }`
      }
    >
      {({ isActive }) => (
        <>
          <Icon aria-hidden className={`h-[18px] w-[18px] shrink-0 ${isActive ? 'text-white' : 'text-[#9a9a9a]'}`} />
          {label}
        </>
      )}
    </NavLink>
  );
}

/** Một dòng trong bảng ☰ của điện thoại (Figma BHP9): ô icon 36 xám + mũi tên. */
function NavItem({ to, end, icon: Icon, testId, label, onNavigate }: (typeof NAV)[number] & { onNavigate?: () => void }) {
  const onClick = useGuardedClick(to, onNavigate);
  return (
    <NavLink
      to={to}
      end={end}
      data-testid={testId}
      onClick={onClick}
      className="flex min-h-[62px] items-center gap-3 rounded-[14px] border border-line bg-white px-[15px] text-[15px] font-semibold leading-[19px] text-[#111] hover:bg-[#f8f8f8]"
    >
      <span aria-hidden className="flex h-9 w-9 shrink-0 items-center justify-center rounded-[10px] bg-[#f1f1f1] text-[#6d6d6d]">
        <Icon className="h-[18px] w-[18px]" />
      </span>
      <span className="min-w-0 flex-1 truncate">{label}</span>
      <ChevronRight aria-hidden className="h-[18px] w-[18px] shrink-0 text-[#9a9a9a]" />
    </NavLink>
  );
}

/**
 * Điện thoại: nút ☰ trên header màn Bán hàng mở bảng menu (thay thanh đáy cũ; Figma P10).
 * Đầu bảng là ca đang mở; mục: Thu nợ · Chi tiền · Đóng ca · Chế độ chủ (đang ở Bán hàng nên không có mục đó).
 */
function PhoneMenu({ shift, tabletName }: { shift: TabletShift; tabletName: string }) {
  const [open, setOpen] = useState(false);
  const close = () => setOpen(false);
  return (
    <>
      <button type="button" className={iconBtn('h-10 w-10')} aria-label="Menu" aria-expanded={open} onClick={() => setOpen(true)} data-testid="open-menu">
        <MenuIcon aria-hidden className="h-[18px] w-[18px]" />
      </button>
      {open && (
        <div className="fixed inset-0 z-20 flex items-end bg-black/45" role="dialog" aria-modal aria-label="Menu" onClick={close}>
          <div
            data-testid="menu-sheet"
            onClick={(e) => e.stopPropagation()}
            className="flex w-full flex-col gap-2.5 rounded-t-3xl bg-white px-4 pb-[max(24px,env(safe-area-inset-bottom))] pt-2 shadow-[0_-8px_32px_rgba(0,0,0,0.16)]"
          >
            <SheetHandle />
            {/* Đầu bảng (Figma BHP9): avatar chữ cái, "Ca của …", giờ mở · quầy · phiên bản, ✕ 36. */}
            <div className="flex items-center gap-3 py-[5px]">
              <span aria-hidden className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-[#ffeee7] text-lg font-bold text-[#c2380a]">
                {initial(shift.staff_name)}
              </span>
              <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                <span className="truncate text-[17px] font-bold leading-[22px] text-[#111]">Ca của {shift.staff_name}</span>
                <span className="truncate text-xs leading-[15px] text-[#888]">
                  từ {hhmm(shift.opened_at)} · {tabletName} · v{APP_VERSION.split('-')[0]}
                </span>
              </span>
              <button type="button" className={iconBtn('h-9 w-9')} onClick={close} aria-label="Đóng">
                <X aria-hidden className="h-4 w-4" />
              </button>
            </div>
            <nav aria-label="Menu bán hàng" className="flex flex-col gap-2.5">
              {NAV.filter((n) => n.to !== '/').map((n) => (
                <NavItem key={n.to} {...n} onNavigate={close} />
              ))}
              <NavItem to="/owner" icon={KeyRound} label="Chế độ chủ" testId="open-owner-mode" onNavigate={close} />
            </nav>
          </div>
        </div>
      )}
    </>
  );
}

/** Chưa tải được ca / đơn lần nào (máy mất mạng lúc mở app). */
function LoadError() {
  return (
    <main data-testid="load-error" className="flex h-full flex-col items-center justify-center gap-6 p-6 text-center">
      <span aria-hidden className="flex h-16 w-16 items-center justify-center rounded-full bg-danger-soft text-danger">
        <CloudOff className="h-9 w-9" />
      </span>
      <p className="max-w-md text-2xl font-semibold">Không kết nối được máy chủ. Cần có mạng để bán hàng.</p>
      <button type="button" className="btn btn-secondary min-w-[200px]" onClick={() => void tabletStore.refresh()} data-testid="load-retry">
        <RefreshCw aria-hidden className="h-5 w-5" />
        Thử lại
      </button>
    </main>
  );
}

function TabletRoutes({ hasShift }: { hasShift: boolean }) {
  const needShift = (el: JSX.Element) => (hasShift ? el : <Navigate to="/" replace />);
  return (
    <Routes>
      <Route path="/" element={hasShift ? <SalesScreen /> : <OpenShiftScreen />} />
      {/* Đường dẫn cũ của màn đơn / thanh toán: gọi món và thanh toán nay nằm trong màn Bán hàng. */}
      <Route path="/order/new" element={<Navigate to="/" replace />} />
      <Route path="/order/:orderId" element={<OldOrderRedirect />} />
      <Route path="/order/:orderId/pay" element={<OldOrderRedirect />} />
      <Route path="/debt" element={needShift(<DebtScreen />)} />
      <Route path="/expenses" element={needShift(<ExpenseScreen />)} />
      {/* Đóng ca tự xử lý lúc không còn ca (ngay sau khi đóng: chỉ hiện "Đã đóng ca"). */}
      <Route path="/shift/close" element={<CloseShiftScreen />} />
      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
  );
}

/** `/order/:id` (đường dẫn cũ) ⇒ màn Bán hàng, đơn đó đang chọn. */
function OldOrderRedirect() {
  const { orderId } = useParams();
  return <Navigate to={orderId ? `/?order=${encodeURIComponent(orderId)}` : '/'} replace />;
}
