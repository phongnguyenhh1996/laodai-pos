import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { v7 as uuidv7 } from 'uuid';
import { Link, Route, Routes, useParams, useSearchParams } from 'react-router-dom';
import {
  ArrowLeftRight,
  Banknote,
  CalendarDays,
  Check,
  CheckCheck,
  ChevronRight,
  CircleAlert,
  Eye,
  EyeOff,
  HandCoins,
  Landmark,
  Lock,
  MapPin,
  Pencil,
  Phone,
  Plus,
  Send,
  StickyNote,
  TriangleAlert,
  UserRound,
  X,
  type LucideIcon,
} from 'lucide-react';
import { ErrorText, Splash, errorMessage } from '@/app/ui';
import { Badge, FIELD, FIELD_ICON, Segmented, staffBtn } from '@/app/kit';
import { useIsTablet } from '@/app/useMediaQuery';
import {
  DEBT_ORDER_STATUS_LABEL,
  customerLabel,
  customerSubtitle,
  debtPickProblem,
  filterDebtRows,
  findSamePhone,
  paidForText,
  pickedDebtTotal,
  unpaidDebtOrders,
  type DebtDay,
  type DebtDayCustomer,
  type DebtFilter,
} from '@/domain/debt';
import { formatVnd } from '@/domain/money';
import { shortDate } from '@/domain/report';
import { businessDate, dayTime, hhmm } from '@/domain/time';
import { DINE_LABELS } from '@/domain/types';
import { Sheet } from '@/tablet/parts';
import { useOwner } from '../OwnerContext';
import { Chip, OwnerLayout } from '../OwnerLayout';
import { CheckMark, IconTile, KV, Note, PageHead, SearchBox, SelectBox, Section, TONE, btn, card } from '../ui';
import { DebtBillSheet } from './DebtBillSheet';
import {
  BOUGHT_PAGE,
  listDebts,
  loadBoughtOrders,
  loadCustomerDebt,
  loadCustomerStats,
  loadDebtDay,
  loadDebtSummary,
  recordOwnerDebtPayment,
  setCustomerHidden,
  transferDebt,
  updateCustomer,
  type BoughtOrder,
  type CustomerDebt,
  type CustomerStats,
  type DebtRow,
  type DebtSummary,
} from './api';

/** `/owner/debts/*` (mục 7, màn chủ số 5). Figma R26/T27, R27/T28; quản lý khách SN1–SN15; lọc ngày, thu nợ theo đơn, bill nợ BN1–BN12 / BNP. */
export function DebtRoutes() {
  return (
    <Routes>
      <Route index element={<DebtList />} />
      <Route path=":customerId" element={<CustomerPage />} />
    </Routes>
  );
}

const ddmm = (at: string) => shortDate(businessDate(new Date(at)));
const initial = (name: string) => name.trim().charAt(0).toUpperCase();

function useLoad<T>(load: () => Promise<T>) {
  const [data, setData] = useState<T | undefined>(undefined);
  const [error, setError] = useState<string | null>(null);
  const reload = useCallback(async () => {
    try {
      setData(await load());
      setError(null);
    } catch (e) {
      setError(errorMessage(e));
    }
  }, [load]);
  useEffect(() => {
    void reload();
  }, [reload]);
  return { data, error, reload };
}

/** Thẻ vàng nhạt (Figma "Tổng nợ" / "Khách"). */
const AMBER_CARD = 'flex flex-col rounded-2xl border border-[#f6dfae] bg-[#fef5e1]';

type DayKey = '' | 'today' | 'yesterday' | 'pick';

const DAY_CHIP = 'relative inline-flex h-[34px] shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full border px-3.5 text-[13px] font-semibold leading-4 transition-colors duration-fast';
const dayChip = (on: boolean) => `${DAY_CHIP} ${on ? 'border-brand bg-brand text-white' : 'border-line bg-white text-[#6d6d6d] hover:text-[#111]'}`;

/** Lọc theo ngày ghi nợ (Figma BN1–BN3): Mọi ngày / Hôm nay / Hôm qua / Chọn ngày (lịch của máy). */
function DayFilter({ day, today, yesterday, onChange }: { day: string; today: string; yesterday: string; onChange: (d: string) => void }) {
  const key: DayKey = !day ? '' : day === today ? 'today' : day === yesterday ? 'yesterday' : 'pick';
  const quick: Array<[DayKey, string, string]> = [
    ['', 'Mọi ngày', ''],
    ['today', 'Hôm nay', today],
    ['yesterday', 'Hôm qua', yesterday],
  ];
  return (
    <div className="flex items-center gap-2 overflow-x-auto" role="group" aria-label="Lọc theo ngày ghi nợ">
      {quick.map(([k, label, d]) => (
        <button key={k || 'all'} type="button" aria-pressed={key === k} className={dayChip(key === k)} onClick={() => onChange(d)} data-testid={`debt-day-${k || 'all'}`}>
          {label}
        </button>
      ))}
      <span className={dayChip(key === 'pick')}>
        <CalendarDays aria-hidden className="h-3.5 w-3.5" />
        {key === 'pick' ? shortDate(day) : 'Chọn ngày'}
        {/* Ô ngày gốc phủ lên chip: bấm là mở lịch của máy. */}
        <input
          type="date"
          value={day}
          max={today}
          onChange={(e) => onChange(e.target.value)}
          onClick={(e) => {
            try {
              e.currentTarget.showPicker();
            } catch {
              /* trình duyệt cũ: ô ngày gốc tự xử lý */
            }
          }}
          className="absolute inset-0 cursor-pointer opacity-0"
          aria-label="Chọn ngày ghi nợ"
          data-testid="debt-day-pick"
        />
      </span>
      {day && (
        <button
          type="button"
          onClick={() => onChange('')}
          aria-label="Bỏ lọc ngày"
          className="-ml-1 flex h-[28px] w-[28px] shrink-0 items-center justify-center rounded-full text-[#888] hover:bg-white hover:text-[#111]"
          data-testid="debt-day-clear"
        >
          <X aria-hidden className="h-4 w-4" />
        </button>
      )}
    </div>
  );
}

function DebtList() {
  const { client } = useOwner();
  const isTablet = useIsTablet();
  const today = businessDate(new Date());
  const yesterday = businessDate(Date.now() - 86_400_000);
  const { data, error } = useLoad(
    useCallback(async () => {
      const [rows, summary] = await Promise.all([listDebts(client), loadDebtSummary(client, today)]);
      return { rows, summary };
    }, [client, today]),
  );
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState<DebtFilter>('all');
  const [day, setDay] = useState('');
  const [dayData, setDayData] = useState<{ day: string; d: DebtDay } | null>(null);
  const [dayError, setDayError] = useState<string | null>(null);
  const [picking, setPicking] = useState(false);
  const searchRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!day) return;
    let alive = true;
    setDayError(null);
    loadDebtDay(client, day)
      .then((d) => alive && setDayData({ day, d }))
      .catch((e: unknown) => alive && setDayError(errorMessage(e)));
    return () => {
      alive = false;
    };
  }, [client, day]);

  const rows = data?.rows;
  // Đang lọc ngày mà số liệu ngày đó chưa về ⇒ chờ (không hiện danh sách chưa lọc).
  const dd = day ? (dayData?.day === day ? dayData.d : null) : undefined;
  const ready = rows && dd !== null;
  const shown = ready ? filterDebtRows(rows, filter, query, dd) : undefined;
  const subtitle = 'Dư nợ · lịch sử · thu nợ theo đơn · bill nợ';

  function startPayment() {
    setPicking(true);
    setFilter('owing');
    searchRef.current?.focus();
  }

  const summary = data && (dd ? <DayCard day={day} d={dd} /> : !day && <SummaryCard rows={data.rows} s={data.summary} />);
  const cta = rows && (
    <button
      type="button"
      className={btn('brand', 'min-h-[47px] rounded-[14px] text-[15px] leading-[19px]')}
      onClick={startPayment}
      disabled={!rows.some((r) => r.balance > 0)}
      data-testid="debt-collect"
    >
      <Plus aria-hidden className="h-[18px] w-[18px]" />
      Ghi thu nợ
    </button>
  );
  const search = rows && <SearchBox value={query} onChange={setQuery} placeholder="Tìm tên hoặc số điện thoại…" testId="debt-search" inputRef={searchRef} />;
  const days = rows && <DayFilter day={day} today={today} yesterday={yesterday} onChange={setDay} />;
  const tabs = ready && (
    <Segmented
      label="Lọc khách"
      stretch
      track="bg-[#ececec]"
      value={filter}
      onChange={setFilter}
      options={[
        { key: 'all', label: 'Tất cả', count: filterDebtRows(rows, 'all', '', dd).length, testId: 'debt-filter-all' },
        { key: 'owing', label: 'Đang nợ', count: filterDebtRows(rows, 'owing', '', dd).length, testId: 'debt-filter-owing' },
        { key: 'hidden', label: 'Đã ẩn', count: filterDebtRows(rows, 'hidden', '', dd).length, testId: 'debt-filter-hidden' },
      ]}
    />
  );
  const empty: ReactNode = query.trim() ? (
    'Không tìm thấy khách.'
  ) : dd && filterDebtRows(rows ?? [], 'all', '', dd).length + filterDebtRows(rows ?? [], 'hidden', '', dd).length === 0 ? (
    <span className="flex flex-col items-center gap-1">
      <CalendarDays aria-hidden className="h-6 w-6 text-[#bbb]" />
      <span className="font-semibold text-[#6d6d6d]">Ngày {shortDate(day)} không có đơn ghi nợ.</span>
      <span className="text-xs">Chọn ngày khác hoặc bấm “Mọi ngày”.</span>
    </span>
  ) : filter === 'owing' ? (
    'Không có khách nào đang nợ.'
  ) : filter === 'hidden' ? (
    'Chưa ẩn khách nào.'
  ) : (
    'Chưa có khách nào.'
  );
  const list = data && shown && (
    <>
      {picking && (
        <p className="text-[13px] font-medium leading-4 text-[#c2380a]" data-testid="debt-pick-hint">
          Chọn khách để ghi thu nợ
        </p>
      )}
      <DebtTable rows={shown} lastPaidAt={data.summary.lastPaidAt} collect={picking} hiddenCol={filter === 'hidden'} day={dd ? day : null} dayRows={dd?.byCustomer} empty={empty} />
    </>
  );
  const loadingDay = day && !dd && !dayError && <Splash />;

  return (
    <OwnerLayout title={isTablet ? 'Sổ nợ khách' : 'Sổ nợ'} subtitle={isTablet ? subtitle : undefined} back={isTablet ? '/owner' : '/owner/more'} tabBar wide testId="debt-list">
      {!isTablet && <PageHead title="Sổ nợ khách" subtitle={subtitle} />}
      <ErrorText testId="debt-error">{error ?? dayError}</ErrorText>
      {!data && !error && <Splash />}
      {data &&
        (isTablet ? (
          <div className="grid grid-cols-[minmax(0,338fr)_minmax(0,506fr)] items-start gap-5">
            <div className="flex flex-col gap-4">
              {summary}
              {cta}
            </div>
            <div className="flex flex-col gap-4">
              {search}
              {days}
              {tabs}
              {loadingDay}
              {list}
            </div>
          </div>
        ) : (
          <div className="flex flex-col gap-3.5">
            {summary}
            {search}
            {days}
            {tabs}
            {loadingDay}
            {list}
            {cta}
          </div>
        ))}
    </OwnerLayout>
  );
}

function SummaryCard({ rows, s }: { rows: DebtRow[]; s: DebtSummary }) {
  const total = rows.reduce((sum, r) => sum + r.balance, 0);
  const owing = rows.filter((r) => r.balance > 0).length;
  return (
    <section className={`${AMBER_CARD} gap-3 p-4`}>
      <div className="flex items-center justify-between gap-2">
        <span className="flex items-center gap-2 text-sm font-medium leading-[18px] text-[#a16207]">
          <IconTile icon={HandCoins} className="h-8 w-8 rounded-[10px]" iconClass="h-4 w-4" tone="bg-white text-[#a16207]" />
          Tổng dư nợ
        </span>
        <Chip className="bg-white text-[#a16207]">{owing} khách</Chip>
      </div>
      <b className="num text-[32px] leading-[38px] text-[#a16207]" data-testid="debt-total">
        {formatVnd(total)}
      </b>
      <div className="grid grid-cols-2 gap-2">
        <MiniStat label="Ghi nợ hôm nay" value={formatVnd(s.todayDebt)} testId="debt-today-new" />
        <MiniStat label="Thu nợ hôm nay" value={formatVnd(s.todayPaid)} testId="debt-today-paid" />
      </div>
    </section>
  );
}

/** Thẻ tổng khi lọc ngày (Figma BN2): tổng các đơn ghi nợ ngày đó còn chưa trả. */
function DayCard({ day, d }: { day: string; d: DebtDay }) {
  const label = shortDate(day);
  return (
    <section className={`${AMBER_CARD} gap-3 p-4`} data-testid="debt-day-card">
      <div className="flex items-center justify-between gap-2">
        <span className="flex items-center gap-2 text-sm font-medium leading-[18px] text-[#a16207]">
          <IconTile icon={CalendarDays} className="h-8 w-8 rounded-[10px]" iconClass="h-4 w-4" tone="bg-white text-[#a16207]" />
          Tổng dư nợ ngày {label}
        </span>
        <Chip className="bg-white text-[#a16207]">{d.owingCustomers} khách</Chip>
      </div>
      <b className={`num text-[32px] leading-[38px] ${d.unpaid ? 'text-[#a16207]' : 'text-[#b58a3c]'}`} data-testid="debt-total">
        {formatVnd(d.unpaid)}
      </b>
      <p className="-mt-2 text-xs leading-[15px] text-[#a16207]">Các đơn ghi nợ ngày {label} còn chưa trả</p>
      <div className="grid grid-cols-2 gap-2">
        <MiniStat label="Ghi nợ trong ngày" value={`${d.orders} đơn · ${formatVnd(d.amount)}`} testId="debt-day-new" />
        <MiniStat label="Đã trả" value={`${d.paidOrders} đơn · ${formatVnd(d.paidAmount)}`} testId="debt-day-paid" />
      </div>
    </section>
  );
}

function MiniStat({ label, value, testId }: { label: string; value: string; testId: string }) {
  return (
    <p className="flex flex-col gap-0.5 rounded-[10px] bg-white px-2.5 py-2">
      <span className="text-[11px] leading-[14px] text-[#888]">{label}</span>
      <b className="num text-sm leading-[18px]" data-testid={testId}>
        {value}
      </b>
    </p>
  );
}

function DebtTable({
  rows,
  lastPaidAt,
  collect,
  hiddenCol,
  day,
  dayRows,
  empty,
}: {
  rows: DebtRow[];
  lastPaidAt: Map<string, string>;
  collect: boolean;
  /** Bộ lọc "Đã ẩn": cột phải là ngày ẩn thay cho dư nợ. */
  hiddenCol: boolean;
  /** Đang lọc ngày ("YYYY-MM-DD"): dòng có số đơn / tiền nợ của ngày cạnh dư nợ. */
  day: string | null;
  dayRows?: Map<string, DebtDayCustomer>;
  empty: ReactNode;
}) {
  return (
    <div className={`${card} overflow-hidden`}>
      <p className="flex items-center justify-between bg-[#f8f8f8] px-3.5 py-2.5 text-xs font-medium leading-[15px] text-[#6d6d6d]">
        <span>Khách</span>
        <span>{hiddenCol ? 'Ngày ẩn' : day ? `Nợ ngày ${shortDate(day)} · dư nợ` : 'Dư nợ'}</span>
      </p>
      {rows.length === 0 && (
        <div className="px-3.5 py-5 text-center text-sm text-[#888]" data-testid="debt-empty">
          {empty}
        </div>
      )}
      {rows.map((r) => (
        <DebtTableRow key={r.customer.id} r={r} lastPaidAt={lastPaidAt.get(r.customer.id)} collect={collect} dayRow={dayRows?.get(r.customer.id)} />
      ))}
    </div>
  );
}

function DebtTableRow({ r, lastPaidAt, collect, dayRow }: { r: DebtRow; lastPaidAt?: string; collect: boolean; dayRow?: DebtDayCustomer }) {
  const sub = customerSubtitle(r.customer, r.balance, lastPaidAt);
  const hidden = r.customer.hidden_at;
  return (
    <Link
      to={`/owner/debts/${r.customer.id}${collect && r.balance > 0 ? '?thu=1' : ''}`}
      className="flex items-center justify-between gap-3 border-t border-line px-3.5 py-3 transition-colors duration-fast first-of-type:border-t-0 hover:bg-[#fafafa]"
      data-testid={`debt-row-${r.customer.id}`}
    >
      <span className="flex min-w-0 items-center gap-2.5">
        <span
          aria-hidden
          className={`flex h-[38px] w-[38px] shrink-0 items-center justify-center rounded-full text-[15px] font-bold ${hidden ? 'bg-[#efefef] text-[#888]' : 'bg-[#fef5e1] text-[#a16207]'}`}
        >
          {initial(r.customer.name)}
        </span>
        <span className="flex min-w-0 flex-col gap-0.5">
          <span className={`truncate text-[15px] font-semibold leading-[19px] ${hidden ? 'text-[#6d6d6d]' : ''}`}>{r.customer.name}</span>
          {dayRow ? (
            <span className="flex items-center gap-1.5 text-xs leading-[15px]">
              <Badge tone="orange" small testId={`debt-row-day-${r.customer.id}`}>
                {dayRow.orders} đơn · {formatVnd(dayRow.amount)}
              </Badge>
              {r.customer.description && <span className="truncate text-[#888]">{r.customer.description}</span>}
            </span>
          ) : (
            sub && <span className="truncate text-xs leading-[15px] text-[#888]">{sub}</span>
          )}
        </span>
      </span>
      <span className="flex shrink-0 items-center gap-1.5">
        {hidden && !dayRow ? (
          <span className="num text-[13px] leading-4 text-[#888]">{ddmm(hidden)}</span>
        ) : (
          <span className="flex flex-col items-end gap-0.5">
            <b className={`num text-[15px] leading-[19px] ${r.balance ? 'text-[#a16207]' : 'text-[#888]'}`}>{formatVnd(r.balance)}</b>
            {dayRow && <span className="text-[11px] leading-[14px] text-[#888]">{r.balance ? 'dư nợ' : 'đã trả hết'}</span>}
          </span>
        )}
        <ChevronRight aria-hidden className="h-4 w-4 text-[#888]" />
      </span>
    </Link>
  );
}

interface CustomerData {
  d: CustomerDebt;
  stats: CustomerStats;
  /** Trang đầu của "Đơn đã mua". */
  bought: BoughtOrder[];
}

type Dialog = 'edit' | 'hide' | 'bill' | null;

function CustomerPage() {
  const { customerId = '' } = useParams();
  const { client } = useOwner();
  const isTablet = useIsTablet();
  const { data, error, reload } = useLoad(
    useCallback(async (): Promise<CustomerData | null> => {
      const [d, stats, bought] = await Promise.all([loadCustomerDebt(client, customerId), loadCustomerStats(client, customerId), loadBoughtOrders(client, customerId)]);
      return d && { d, stats, bought };
    }, [client, customerId]),
  );
  const [dialog, setDialog] = useState<Dialog>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function unhide(id: string) {
    setBusy(true);
    setActionError(null);
    try {
      await setCustomerHidden(client, id, false);
      await reload();
    } catch (e) {
      setActionError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  const d = data?.d;
  const actions = (stretch: boolean) =>
    d && (
      <CustomerActions hidden={!!d.customer.hidden_at} stretch={stretch} busy={busy} onEdit={() => setDialog('edit')} onHide={() => setDialog('hide')} onUnhide={() => void unhide(d.customer.id)} />
    );
  return (
    <OwnerLayout
      title={isTablet && d ? customerLabel(d.customer) : 'Sổ nợ'}
      subtitle={isTablet && d ? `Dư nợ ${formatVnd(d.balance)}` : undefined}
      actions={isTablet ? actions(false) : undefined}
      back="/owner/debts"
      tabBar
      wide
      testId="debt-customer"
    >
      <ErrorText testId="debt-error">{error ?? actionError}</ErrorText>
      {data === undefined && !error && <Splash />}
      {data === null && <p className="text-sm text-[#888]">Không có khách này.</p>}
      {data && <CustomerBody data={data} actions={isTablet ? null : actions(true)} onBill={() => setDialog('bill')} onChanged={reload} />}
      {d && dialog === 'edit' && <EditSheet d={d} onClose={() => setDialog(null)} onSaved={reload} />}
      {d && dialog === 'hide' && <HideSheet d={d} onClose={() => setDialog(null)} onHidden={reload} />}
      {d && dialog === 'bill' && <DebtBillSheet d={d} onClose={() => setDialog(null)} />}
    </OwnerLayout>
  );
}

function CustomerActions({ hidden, stretch, busy, onEdit, onHide, onUnhide }: { hidden: boolean; stretch: boolean; busy: boolean; onEdit: () => void; onHide: () => void; onUnhide: () => void }) {
  const x = stretch ? 'flex-1' : '';
  return (
    <>
      <button type="button" className={btn('outline', x)} onClick={onEdit} data-testid="customer-edit-open">
        <Pencil aria-hidden className="h-4 w-4" />
        Sửa
      </button>
      {hidden ? (
        <button type="button" className={btn('brand', x)} onClick={onUnhide} disabled={busy} data-testid="customer-unhide">
          <Eye aria-hidden className="h-4 w-4" />
          Hiện lại
        </button>
      ) : (
        <button type="button" className={btn('outline', x)} onClick={onHide} data-testid="customer-hide-open">
          <EyeOff aria-hidden className="h-4 w-4" />
          Ẩn khách
        </button>
      )}
    </>
  );
}

/** Đơn chưa trả, cũ nhất trước. */
const unpaidOf = (d: CustomerDebt) => unpaidDebtOrders(d.orders, new Set(d.orders.filter((o) => o.paid).map((o) => o.id)));

function CustomerBody({ data, actions, onBill, onChanged }: { data: CustomerData; actions: ReactNode; onBill: () => void; onChanged: () => Promise<void> }) {
  const { d } = data;
  const isTablet = useIsTablet();
  const [picked, setPicked] = useState<string[]>([]);
  // Đơn đã chuyển đi / vừa được trả thì bỏ chọn.
  useEffect(() => setPicked((p) => p.filter((id) => d.orders.some((o) => o.id === id && !o.paid))), [d]);
  const unpaid = useMemo(() => unpaidOf(d), [d]);

  const hiddenAt = d.customer.hidden_at;
  const note = hiddenAt && (
    <Note tone="gray" testId="customer-hidden-note">
      Khách đang ẩn từ {ddmm(hiddenAt)}: không hiện ở các chỗ chọn khách. Có đơn mới thì tự hiện lại.
    </Note>
  );
  const head = <CustomerCard d={d} unpaid={unpaid.length} actions={actions} onBill={onBill} />;
  const history = <History d={d} picked={picked} setPicked={setPicked} />;
  const transfer = unpaid.length > 0 && <TransferForm d={d} picked={picked} onDone={onChanged} />;
  const collect = unpaid.length > 0 && <CollectForm d={d} unpaid={unpaid} onDone={onChanged} />;
  const bought = <BoughtCard customerId={d.customer.id} stats={data.stats} first={data.bought} />;

  return (
    <>
      {note}
      {isTablet ? (
        <div className="grid grid-cols-2 items-start gap-5">
          <div className="flex flex-col gap-4">
            {head}
            {history}
          </div>
          <div className="flex flex-col gap-4">
            {collect}
            {transfer}
            {bought}
          </div>
        </div>
      ) : (
        <div className="flex flex-col gap-3.5">
          {head}
          {collect}
          {history}
          {transfer}
          {bought}
        </div>
      )}
    </>
  );
}

/** Dòng phụ dưới tên khách: "2 đơn chưa trả · từ 08/12" / "Đã trả hết" / "Chưa từng nợ"; khách ẩn thêm "Đã ẩn · ". */
function customerStatus(d: CustomerDebt): string {
  const open = unpaidOf(d);
  const s = open.length ? `${open.length} đơn chưa trả · từ ${ddmm(open[0].paid_at)}` : d.orders.length || d.payments.length ? 'Đã trả hết' : 'Chưa từng nợ';
  return d.customer.hidden_at ? `Đã ẩn · ${s.charAt(0).toLowerCase()}${s.slice(1)}` : s;
}

function CustomerCard({ d, unpaid, actions, onBill }: { d: CustomerDebt; unpaid: number; actions: ReactNode; onBill: () => void }) {
  const hidden = !!d.customer.hidden_at;
  // Bill nợ: dư nợ = 0 ⇒ nút mờ (SPEC màn chủ số 5).
  const settled = d.balance <= 0 || unpaid === 0;
  return (
    <section className={hidden ? `${card} gap-3.5 p-4` : `${AMBER_CARD} gap-3.5 p-4`}>
      <div className="flex items-center gap-3">
        <span aria-hidden className={`flex h-[46px] w-[46px] shrink-0 items-center justify-center rounded-full text-lg font-bold ${hidden ? 'bg-[#efefef] text-[#888]' : 'bg-white text-[#a16207]'}`}>
          {initial(d.customer.name)}
        </span>
        <span className="flex min-w-0 flex-1 flex-col gap-0.5">
          <b className="truncate text-[17px] leading-[22px]" data-testid="customer-label">
            {customerLabel(d.customer)}
          </b>
          <span className={`text-xs leading-[15px] ${hidden ? 'text-[#888]' : 'text-[#a16207]'}`} data-testid="customer-status">
            {customerStatus(d)}
          </span>
        </span>
      </div>
      <p className={`flex min-h-[54px] items-center justify-between gap-3 rounded-xl px-3.5 py-2 ${hidden ? 'bg-[#f8f8f8]' : 'bg-white'}`}>
        <span className="text-sm leading-[18px] text-[#6d6d6d]">Dư nợ</span>
        <b className={`num text-2xl leading-[30px] ${d.balance ? 'text-[#a16207]' : 'text-[#888]'}`} data-testid="debt-balance">
          {formatVnd(d.balance)}
        </b>
      </p>
      {(d.customer.phone || d.customer.address) && (
        <div className="-my-1 flex flex-col">
          {d.customer.phone && (
            <KV label="Số điện thoại" testId="customer-phone">
              {d.customer.phone}
            </KV>
          )}
          {d.customer.address && (
            <KV label="Địa chỉ giao gần nhất" testId="customer-address">
              {d.customer.address}
            </KV>
          )}
        </div>
      )}
      {(d.orders.length > 0 || d.payments.length > 0) && (
        <button type="button" disabled={settled} onClick={onBill} className={btn('brand', `${BIG_BTN} disabled:bg-white disabled:text-[#888] disabled:opacity-100`)} data-testid="debt-bill-open">
          {settled ? <CheckCheck aria-hidden className="h-[17px] w-[17px]" /> : <Send aria-hidden className="h-[17px] w-[17px]" />}
          {settled ? 'Khách đã trả hết' : 'Gửi bill nợ'}
        </button>
      )}
      {actions && <div className="flex gap-2.5">{actions}</div>}
    </section>
  );
}

function History({ d, picked, setPicked }: { d: CustomerDebt; picked: string[]; setPicked: (f: (p: string[]) => string[]) => void }) {
  const rows = [...d.orders.map((o) => ({ at: o.paid_at, key: o.id, kind: 'order' as const, o })), ...d.payments.map((p) => ({ at: p.at, key: p.id, kind: 'payment' as const, p }))].sort((a, b) =>
    a.at.localeCompare(b.at),
  );
  const anyUnpaid = d.orders.some((o) => !o.paid);

  return (
    <section className={`${card} overflow-hidden`}>
      <div className="flex items-center justify-between gap-2 p-3.5">
        <h2 className="text-base font-bold leading-5 tracking-normal">Lịch sử nợ</h2>
        {anyUnpaid && <span className={`whitespace-nowrap rounded-full px-2.5 py-1 text-[11px] font-semibold leading-[14px] ${TONE.gray}`}>Chọn đơn chưa trả để chuyển nợ</span>}
      </div>
      {rows.length === 0 && <p className="border-t border-line px-3.5 py-4 text-sm text-[#888]">Chưa từng ghi nợ.</p>}
      {rows.map((h) => {
        if (h.kind === 'payment')
          return (
            <div key={h.key} className="flex items-start gap-3 border-t border-line px-3.5 py-3" data-testid="debt-payment-row">
              <IconTile icon={HandCoins} className="mt-px h-[22px] w-[22px] rounded-[7px]" iconClass="h-[13px] w-[13px]" tone={TONE.green} />
              <span className="flex min-w-0 flex-1 flex-col gap-[3px]">
                <span className="flex items-start justify-between gap-2">
                  <span className="text-sm font-semibold leading-[18px]">Trả nợ · {h.p.method === 'cash' ? 'Tiền mặt' : 'Chuyển khoản'}</span>
                  <b className="num shrink-0 text-sm leading-[18px] text-[#15803d]">−{formatVnd(h.p.amount)}</b>
                </span>
                {h.p.codes.length > 0 && (
                  <span className="text-[13px] leading-4" data-testid={`debt-payment-codes-${h.p.id}`}>
                    trả cho <span className="font-mono font-semibold">{h.p.codes.join(', ')}</span>
                  </span>
                )}
                <span className="text-xs leading-[15px] text-[#888]">
                  {dayTime(h.p.at)} · {h.p.by}
                </span>
              </span>
            </div>
          );
        const o = h.o;
        const body = (
          <span className="flex min-w-0 flex-1 flex-col gap-[3px]">
            <span className="flex items-start justify-between gap-2">
              <span className="flex flex-wrap items-center gap-1.5 text-sm font-semibold leading-[18px]">
                <span>
                  Ghi nợ · đơn #<span className="font-mono">{o.code}</span>
                </span>
                <Badge tone={o.paid ? 'green' : 'amber'} small testId={`debt-order-status-${o.id}`}>
                  {DEBT_ORDER_STATUS_LABEL[o.paid ? 'paid' : 'unpaid']}
                </Badge>
              </span>
              <b className={`num shrink-0 text-sm leading-[18px] ${o.paid ? 'text-[#888]' : 'text-[#a16207]'}`}>+{formatVnd(o.total)}</b>
            </span>
            {o.items && (
              <span className="text-[13px] leading-4" data-testid={`debt-items-${o.id}`}>
                {o.items}
              </span>
            )}
            <span className="text-xs leading-[15px] text-[#888]">{[dayTime(o.paid_at), [o.staff_name, o.tablet_name].filter(Boolean).join(' – ')].filter(Boolean).join(' · ')}</span>
          </span>
        );
        // Đơn đã trả: không chọn để chuyển nợ được (ô khóa).
        if (o.paid)
          return (
            <div key={h.key} className="flex items-start gap-3 border-t border-line px-3.5 py-3" data-testid={`debt-order-${o.id}`}>
              <span aria-hidden className="mt-px flex h-[22px] w-[22px] shrink-0 items-center justify-center rounded-[7px] bg-[#f3f3f3] text-[#b5b5b5]">
                <Lock className="h-3 w-3" />
              </span>
              {body}
            </div>
          );
        return (
          <label key={h.key} className="flex cursor-pointer items-start gap-3 border-t border-line px-3.5 py-3 hover:bg-[#fafafa]" data-testid={`debt-order-${o.id}`}>
            <CheckMark
              className="mt-px h-[22px] w-[22px] rounded-[7px]"
              checked={picked.includes(o.id)}
              onChange={(e) => setPicked((p) => (e.target.checked ? [...p, o.id] : p.filter((x) => x !== o.id)))}
              aria-label={`Chọn đơn #${o.code}`}
              data-testid={`debt-pick-${o.id}`}
            />
            {body}
          </label>
        );
      })}
    </section>
  );
}

const BIG_BTN = 'min-h-[45px] text-[15px] leading-[19px]';

/** Chuyển nợ: chọn đơn chưa trả ở Lịch sử → chọn khách nhận → Chuyển. */
function TransferForm({ d, picked, onDone }: { d: CustomerDebt; picked: string[]; onDone: () => Promise<void> }) {
  const { client } = useOwner();
  const [others, setOthers] = useState<DebtRow[] | null>(null);
  const [targetId, setTargetId] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    listDebts(client)
      .then((r) => alive && setOthers(r.filter((x) => x.customer.id !== d.customer.id && !x.customer.hidden_at).sort((a, b) => a.customer.name.localeCompare(b.customer.name, 'vi'))))
      .catch((e: unknown) => alive && setError(errorMessage(e)));
    return () => {
      alive = false;
    };
  }, [client, d]);

  const target = others?.find((r) => r.customer.id === targetId) ?? null;
  const amount = d.orders.filter((o) => picked.includes(o.id)).reduce((s, o) => s + o.total, 0);

  async function submit() {
    if (!target) return;
    setBusy(true);
    setError(null);
    try {
      await transferDebt(client, picked, target.customer.id);
      setDone(`Đã chuyển ${formatVnd(amount)} sang ${customerLabel(target.customer)}`);
      setTargetId('');
      await onDone();
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Section
      title="Chuyển nợ sang khách khác"
      subtitle="Đánh dấu đơn chưa trả ở Lịch sử nợ, rồi chọn khách nhận."
      right={<IconTile icon={ArrowLeftRight} className="h-[34px] w-[34px] rounded-[10px]" iconClass="h-[17px] w-[17px]" tone={TONE.blue} />}
    >
      {done && (
        <p className={`rounded-xl px-3.5 py-2.5 text-sm font-medium ${TONE.green}`} data-testid="transfer-done">
          {done}
        </p>
      )}
      <SelectBox icon={UserRound} value={targetId} onChange={(e) => setTargetId(e.target.value)} aria-label="Khách nhận" data-testid="transfer-select">
        <option value="">Chọn khách nhận…</option>
        {others?.map((r) => (
          <option key={r.customer.id} value={r.customer.id}>
            {customerLabel(r.customer)} · nợ {formatVnd(r.balance)}
          </option>
        ))}
      </SelectBox>
      <ErrorText testId="transfer-error">{error}</ErrorText>
      <button
        type="button"
        className={btn('dark', `${BIG_BTN} disabled:bg-[#efefef] disabled:text-[#a3a3a3] disabled:opacity-100`)}
        disabled={busy || !target || picked.length === 0}
        onClick={() => void submit()}
        data-testid="transfer-submit"
      >
        <ArrowLeftRight aria-hidden className="h-[17px] w-[17px]" />
        {picked.length ? `Chuyển ${formatVnd(amount)} sang ${target ? customerLabel(target.customer) : 'khách'}` : 'Chưa chọn đơn'}
      </button>
    </Section>
  );
}

/**
 * Thu nợ theo đơn (SPEC 4.5, Figma BN4–BN7): tick đơn khách trả (hoặc "Trả hết"), số tiền = tổng các đơn tick, không sửa được.
 * Mỗi đơn trả trọn. Bấm lại sau lỗi mạng dùng lại mã lần thu ⇒ server không ghi hai lần.
 */
function CollectForm({ d, unpaid, onDone }: { d: CustomerDebt; unpaid: CustomerDebt['orders']; onDone: () => Promise<void> }) {
  const { client } = useOwner();
  const [params] = useSearchParams();
  const [picked, setPicked] = useState<Set<string>>(() => new Set());
  const [method, setMethod] = useState<'cash' | 'transfer'>('cash');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const attempt = useRef<{ key: string; id: string } | null>(null);
  const boxRef = useRef<HTMLDivElement>(null);

  // Đơn vừa được trả / chuyển đi thì bỏ tick.
  useEffect(() => setPicked((p) => new Set([...p].filter((id) => unpaid.some((o) => o.id === id)))), [unpaid]);

  // Từ nút "Ghi thu nợ" ở danh sách: cuộn tới thẻ Thu nợ.
  const jump = params.get('thu') === '1';
  useEffect(() => {
    if (jump) boxRef.current?.scrollIntoView?.({ block: 'start' });
  }, [jump]);

  const chosen = unpaid.filter((o) => picked.has(o.id));
  const amount = pickedDebtTotal(unpaid, picked);
  const all = chosen.length === unpaid.length;

  function toggle(id: string, on: boolean) {
    setDone(null);
    setPicked((p) => {
      const n = new Set(p);
      if (on) n.add(id);
      else n.delete(id);
      return n;
    });
  }

  async function submit() {
    const problem = debtPickProblem(unpaid, picked);
    if (problem) {
      setError(problem);
      return;
    }
    const orderIds = chosen.map((o) => o.id);
    const key = `${method}|${orderIds.join(',')}`;
    if (attempt.current?.key !== key) attempt.current = { key, id: uuidv7() };
    setBusy(true);
    setError(null);
    try {
      const r = await recordOwnerDebtPayment(client, { id: attempt.current.id, customerId: d.customer.id, orderIds, method });
      attempt.current = null;
      setDone(`Đã thu ${formatVnd(r.amount)} (${method === 'cash' ? 'tiền mặt' : 'chuyển khoản'}) · ${paidForText(r.order_codes)}`);
      setPicked(new Set());
      await onDone();
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div ref={boxRef} className="scroll-mt-24">
      <Section
        title="Thu nợ"
        subtitle="Tick các đơn khách trả. Mỗi đơn trả trọn, không trả một phần."
        right={
          <button
            type="button"
            className={btn(all ? 'soft' : 'outline', 'min-h-9 shrink-0 px-3 text-[13px]')}
            onClick={() => {
              setDone(null);
              setPicked(all ? new Set() : new Set(unpaid.map((o) => o.id)));
            }}
            aria-pressed={all}
            data-testid="owner-debt-all"
          >
            <CheckCheck aria-hidden className="h-4 w-4" />
            Trả hết
          </button>
        }
        testId="owner-debt-form"
      >
        {done && (
          <p className={`rounded-xl px-3.5 py-2.5 text-sm font-medium ${TONE.green}`} data-testid="owner-debt-done">
            {done}
          </p>
        )}
        <div className="flex flex-col overflow-hidden rounded-xl border border-line">
          {unpaid.map((o, i) => {
            const on = picked.has(o.id);
            return (
              <label key={o.id} className={`flex cursor-pointer items-start gap-3 px-3 py-2.5 ${i ? 'border-t border-line' : ''} ${on ? 'bg-[#fff8f4]' : 'bg-white'}`} data-testid={`owner-debt-order-${o.id}`}>
                <CheckMark checked={on} onChange={(e) => toggle(o.id, e.target.checked)} aria-label={`Trả đơn #${o.code}`} data-testid={`owner-debt-pick-${o.id}`} />
                <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                  <span className="flex items-center justify-between gap-2 text-sm font-semibold leading-[18px]">
                    <span>
                      <span className="num font-normal text-[#888]">{ddmm(o.paid_at)}</span> · <span className="font-mono">#{o.code}</span>
                    </span>
                    <b className="num">{formatVnd(o.total)}</b>
                  </span>
                  {o.items && <span className="truncate text-xs leading-[15px] text-[#6d6d6d]">{o.items}</span>}
                </span>
              </label>
            );
          })}
        </div>
        <div className="flex items-center justify-between gap-3 rounded-xl bg-[#f8f8f8] px-3.5 py-3">
          <span className="flex flex-col gap-0.5">
            <span className="text-[13px] font-medium leading-4 text-[#6d6d6d]">Số tiền</span>
            <span className="text-xs leading-[15px] text-[#888]">{chosen.length ? `Tổng ${chosen.length} đơn đã chọn` : 'Chưa chọn đơn nào'}</span>
          </span>
          <b className={`num text-2xl leading-[30px] ${amount ? 'text-[#111]' : 'text-[#bbb]'}`} data-testid="owner-debt-amount">
            {formatVnd(amount)}
          </b>
        </div>
        <div className="grid grid-cols-2 gap-2.5" role="group" aria-label="Hình thức">
          {(['cash', 'transfer'] as const).map((m) => {
            const on = method === m;
            const Icon = m === 'cash' ? Banknote : Landmark;
            return (
              <button
                key={m}
                type="button"
                aria-pressed={on}
                onClick={() => setMethod(m)}
                className={`flex min-h-[64px] flex-col items-center justify-center gap-1.5 rounded-[14px] px-2 py-3 text-[13px] leading-4 transition-colors duration-fast ${
                  on ? 'border-[1.5px] border-brand bg-[#ffeee7] font-semibold text-[#c2380a]' : 'border border-line bg-white font-medium text-[#111] hover:bg-[#f8f8f8]'
                }`}
                data-testid={`owner-debt-method-${m}`}
              >
                <Icon aria-hidden className="h-[22px] w-[22px]" />
                {m === 'cash' ? 'Tiền mặt' : 'Chuyển khoản'}
              </button>
            );
          })}
        </div>
        <ErrorText testId="owner-debt-error">{error}</ErrorText>
        <button
          type="button"
          className={btn('brand', `${BIG_BTN} disabled:bg-[#efefef] disabled:text-[#a3a3a3] disabled:opacity-100`)}
          disabled={busy || chosen.length === 0}
          onClick={() => void submit()}
          data-testid="owner-debt-submit"
        >
          <Check aria-hidden className="h-[17px] w-[17px]" />
          {chosen.length ? `Ghi thu ${formatVnd(amount)} · ${chosen.length} đơn` : 'Chọn đơn khách trả'}
        </button>
      </Section>
    </div>
  );
}

/** "14/12/2026" theo ngày kinh doanh. */
function fullDate(at: string): string {
  const [y, m, d] = businessDate(new Date(at)).split('-');
  return `${d}/${m}/${y}`;
}

/** Thẻ "Đơn đã mua" (SN6–SN8): thống kê từ server + 20 đơn mới nhất, "Xem thêm" tải tiếp; bấm đơn ⇒ chi tiết đơn. */
function BoughtCard({ customerId, stats, first }: { customerId: string; stats: CustomerStats; first: BoughtOrder[] }) {
  const { client } = useOwner();
  const [more, setMore] = useState<BoughtOrder[]>([]);
  // Trang vừa tải chưa đầy ⇒ hết đơn (số đơn của server có thể gồm khách đã gộp vào).
  const [ended, setEnded] = useState(first.length < BOUGHT_PAGE);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Trang khách tải lại (chuyển nợ, sửa…) ⇒ bỏ các trang đã tải thêm.
  useEffect(() => {
    setMore([]);
    setEnded(first.length < BOUGHT_PAGE);
  }, [first]);
  const rows = [...first, ...more];

  async function loadMore() {
    setBusy(true);
    setError(null);
    try {
      const page = await loadBoughtOrders(client, customerId, rows.length);
      setMore([...more, ...page]);
      setEnded(page.length < BOUGHT_PAGE);
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  const tiles: Array<[string, string, string]> = [
    ['Số đơn', String(stats.orders), 'bought-count'],
    ['Tổng tiền', formatVnd(stats.total), 'bought-total'],
    ['Mua gần nhất', stats.lastPaidAt ? fullDate(stats.lastPaidAt) : '—', 'bought-last'],
  ];
  return (
    <section className={`${card} overflow-hidden`} data-testid="bought">
      <div className="flex flex-col gap-3 p-3.5">
        <div className="flex flex-col gap-[3px]">
          <h2 className="text-base font-bold leading-5 tracking-normal">Đơn đã mua</h2>
          <p className="text-xs leading-[17px] text-[#888]">Chỉ tính đơn ship và ghi nợ, gồm phí ship.</p>
        </div>
        {stats.orders > 0 && (
          <div className="grid grid-cols-[2fr_3fr_3fr] gap-2">
            {tiles.map(([k, v, testId]) => (
              <p key={k} className="flex flex-col gap-0.5 rounded-[10px] bg-[#f8f8f8] px-2.5 py-2">
                <span className="text-[11px] leading-[14px] text-[#888]">{k}</span>
                <b className="num text-sm leading-[18px]" data-testid={testId}>
                  {v}
                </b>
              </p>
            ))}
          </div>
        )}
      </div>
      {rows.length === 0 && <p className="border-t border-line px-3.5 py-4 text-sm text-[#888]">Chưa có đơn nào.</p>}
      {rows.map((o) => (
        <Link
          key={o.id}
          to={`/owner/orders/${o.id}`}
          state={{ back: `/owner/debts/${customerId}` }}
          className="flex items-center gap-3 border-t border-line px-3.5 py-3 transition-colors duration-fast hover:bg-[#fafafa]"
          data-testid={`bought-${o.id}`}
        >
          <span className="flex min-w-0 flex-1 flex-col gap-[3px]">
            <span className="flex items-center justify-between gap-2">
              <span className="flex items-center gap-1.5 text-sm font-semibold leading-[18px]">
                <span className="font-mono">#{o.code}</span>
                {o.debt && (
                  <Badge tone="amber" small>
                    Nợ
                  </Badge>
                )}
              </span>
              <b className="num shrink-0 text-sm leading-[18px]">{formatVnd(o.total)}</b>
            </span>
            {o.items && <span className="text-[13px] leading-4">{o.items}</span>}
            <span className="text-xs leading-[15px] text-[#888]">
              {ddmm(o.paid_at)} {hhmm(o.paid_at)} · {DINE_LABELS[o.dine_type]}
            </span>
          </span>
          <ChevronRight aria-hidden className="h-4 w-4 shrink-0 text-[#888]" />
        </Link>
      ))}
      {!ended && stats.orders > rows.length && (
        <div className="flex flex-col items-center gap-2 border-t border-line p-3.5">
          <span className="num text-xs leading-[15px] text-[#888]" data-testid="bought-shown">
            Đang hiện {rows.length} / {stats.orders} đơn
          </span>
          <ErrorText testId="bought-error">{error}</ErrorText>
          <button type="button" className={btn('outline', 'w-full')} onClick={() => void loadMore()} disabled={busy} data-testid="bought-more">
            Xem thêm
          </button>
        </div>
      )}
    </section>
  );
}

function Field({
  label,
  icon: Icon,
  value,
  onChange,
  placeholder,
  error,
  testId,
  children,
}: {
  label: ReactNode;
  icon: LucideIcon;
  value: string;
  onChange: (v: string) => void;
  placeholder?: string;
  error?: string | null;
  testId: string;
  children?: ReactNode;
}) {
  return (
    <label className="flex flex-col gap-1.5">
      <span className="text-[13px] font-medium leading-4 text-[#6d6d6d]">{label}</span>
      <span className="relative">
        <Icon aria-hidden className={FIELD_ICON} />
        <input className={`${FIELD} pl-[39px]`} value={value} onChange={(e) => onChange(e.target.value)} placeholder={placeholder} aria-invalid={!!error} data-testid={testId} />
      </span>
      {error && (
        <span className="text-[13px] leading-4 text-[#b91c1c]" data-testid={`${testId}-error`}>
          {error}
        </span>
      )}
      {children}
    </label>
  );
}

/** Bảng sửa khách (SN10–SN13): tên bắt buộc; SĐT trùng khách khác ⇒ cảnh báo, vẫn cho lưu. */
function EditSheet({ d, onClose, onSaved }: { d: CustomerDebt; onClose: () => void; onSaved: () => Promise<void> }) {
  const { client } = useOwner();
  const c = d.customer;
  const [f, setF] = useState({ name: c.name, description: c.description ?? '', phone: c.phone ?? '', address: c.address ?? '' });
  const [tried, setTried] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [all, setAll] = useState<DebtRow[]>([]);

  useEffect(() => {
    let alive = true;
    // Chỉ để cảnh báo SĐT trùng: tải lỗi thì thôi, không chặn sửa.
    listDebts(client)
      .then((r) => alive && setAll(r))
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [client]);

  const set = (k: keyof typeof f) => (v: string) => setF((x) => ({ ...x, [k]: v }));
  const noName = !f.name.trim();
  const dup = f.phone.trim()
    ? findSamePhone(
        all.map((r) => r.customer),
        f.phone,
        c.id,
      )
    : null;

  async function save() {
    setTried(true);
    if (noName) return;
    setBusy(true);
    setError(null);
    try {
      await updateCustomer(client, c.id, f);
      await onSaved();
      onClose();
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Sheet
      testId="customer-edit"
      title="Sửa khách"
      subtitle="Đơn cũ và bill in lại sẽ hiện tên, số điện thoại mới."
      size="md"
      onClose={onClose}
      avoidKeyboard
      footer={
        <div className="grid shrink-0 grid-cols-2 gap-2.5">
          <button type="button" className={staffBtn('secondary')} onClick={onClose} data-testid="customer-edit-cancel">
            Hủy
          </button>
          <button type="button" className={staffBtn('primary')} onClick={() => void save()} disabled={busy} data-testid="customer-edit-save">
            <Check aria-hidden />
            {dup ? 'Vẫn lưu' : 'Lưu'}
          </button>
        </div>
      }
    >
      <Field
        label={
          <>
            Tên khách <span className="text-[#b91c1c]">*</span>
          </>
        }
        icon={UserRound}
        value={f.name}
        onChange={set('name')}
        placeholder="Tên khách"
        error={tried && noName ? 'Nhập tên khách.' : null}
        testId="customer-edit-name"
      />
      <Field label="Mô tả" icon={StickyNote} value={f.description} onChange={set('description')} placeholder="Để phân biệt khách trùng tên" testId="customer-edit-desc" />
      <Field label="Số điện thoại" icon={Phone} value={f.phone} onChange={set('phone')} testId="customer-edit-phone">
        {dup && (
          <span className={`flex items-start gap-2 rounded-xl px-3 py-2.5 text-[13px] leading-[18px] ${TONE.amber}`} data-testid="customer-edit-dup">
            <TriangleAlert aria-hidden className="mt-px h-4 w-4 shrink-0" />
            <span>Trùng số của {customerLabel(dup)}. Vẫn lưu được.</span>
          </span>
        )}
      </Field>
      <Field label="Địa chỉ giao gần nhất" icon={MapPin} value={f.address} onChange={set('address')} testId="customer-edit-address">
        <span className="text-xs leading-[17px] text-[#888]">Đơn ship sau có địa chỉ mới thì ô này đổi theo.</span>
      </Field>
      <ErrorText testId="customer-edit-error">{error}</ErrorText>
    </Sheet>
  );
}

const bigTile = (Icon: LucideIcon, tone: string) => <IconTile icon={Icon} className="h-11 w-11 rounded-xl" iconClass="h-[22px] w-[22px]" tone={tone} />;

/** Ẩn khách (SN14): hỏi lại; còn nợ thì không ẩn được kèm lý do (SN15). Server cũng chặn. */
function HideSheet({ d, onClose, onHidden }: { d: CustomerDebt; onClose: () => void; onHidden: () => Promise<void> }) {
  const { client } = useOwner();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const c = d.customer;

  if (d.balance !== 0)
    return (
      <Sheet testId="customer-hide-blocked" title={`Chưa ẩn được ${c.name}`} subtitle={c.description ?? undefined} icon={bigTile(CircleAlert, TONE.amber)} size="sm">
        <p className="flex items-center justify-between gap-3 rounded-xl bg-[#fef5e1] px-3.5 py-3 text-sm leading-[18px] text-[#a16207]">
          <span className="flex items-center gap-2">
            <HandCoins aria-hidden className="h-4 w-4" />
            Còn nợ
          </span>
          <b className="num text-lg leading-[23px]">{formatVnd(d.balance)}</b>
        </p>
        <p className="text-sm leading-5 text-[#444]">Thu hết nợ, hoặc chuyển nợ sang khách khác, rồi mới ẩn được.</p>
        <button type="button" className={staffBtn('primary')} onClick={onClose} data-testid="customer-hide-ok">
          Đã hiểu
        </button>
      </Sheet>
    );

  async function hide() {
    setBusy(true);
    setError(null);
    try {
      await setCustomerHidden(client, c.id, true);
      await onHidden();
      onClose();
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Sheet testId="customer-hide" title={`Ẩn ${c.name}?`} subtitle={[c.description, `dư nợ ${formatVnd(d.balance)}`].filter(Boolean).join(' · ')} icon={bigTile(EyeOff, TONE.gray)} size="sm">
      <ul className="flex list-none flex-col gap-2 text-sm leading-5 text-[#444]">
        <li>Không còn hiện khi nhân viên chọn khách, khi chuyển nợ và khi sửa đơn.</li>
        <li>Đơn cũ và báo cáo giữ nguyên.</li>
        <li>Khách có đơn mới thì tự hiện lại. Bạn cũng hiện lại được ở bộ lọc “Đã ẩn”.</li>
      </ul>
      <ErrorText testId="customer-hide-error">{error}</ErrorText>
      <div className="grid grid-cols-2 gap-2.5">
        <button type="button" className={staffBtn('secondary')} onClick={onClose} data-testid="customer-hide-cancel">
          Hủy
        </button>
        <button type="button" className={staffBtn('primary')} onClick={() => void hide()} disabled={busy} data-testid="customer-hide-confirm">
          <EyeOff aria-hidden />
          Ẩn khách
        </button>
      </div>
    </Sheet>
  );
}
