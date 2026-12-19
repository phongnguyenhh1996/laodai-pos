import { useCallback, useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { Link, Route, Routes, useParams, useSearchParams } from 'react-router-dom';
import {
  ArrowLeftRight,
  Banknote,
  Check,
  ChevronRight,
  CircleAlert,
  Eye,
  EyeOff,
  HandCoins,
  Landmark,
  MapPin,
  Pencil,
  Phone,
  Plus,
  StickyNote,
  TriangleAlert,
  UserRound,
  type LucideIcon,
} from 'lucide-react';
import { ErrorText, Splash, errorMessage } from '@/app/ui';
import { Badge, FIELD, FIELD_ICON, Segmented, staffBtn } from '@/app/kit';
import { MoneyInput } from '@/app/MoneyInput';
import { useIsTablet } from '@/app/useMediaQuery';
import { customerLabel, customerSubtitle, debtPaymentProblem, filterDebtRows, findSamePhone, type DebtFilter } from '@/domain/debt';
import { formatVnd } from '@/domain/money';
import { shortDate } from '@/domain/report';
import { businessDate, dayTime, hhmm } from '@/domain/time';
import { DINE_LABELS } from '@/domain/types';
import { Sheet } from '@/tablet/parts';
import { useOwner } from '../OwnerContext';
import { Chip, OwnerLayout } from '../OwnerLayout';
import { IconTile, KV, Note, PageHead, SearchBox, SelectBox, Section, TONE, btn, card } from '../ui';
import {
  BOUGHT_PAGE,
  listDebts,
  loadBoughtOrders,
  loadCustomerDebt,
  loadCustomerStats,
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

/** `/owner/debts/*` (mục 7, màn chủ số 5). Figma R26/T27, R27/T28; quản lý khách SN1–SN15 / SNP1–SNP15. */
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

function DebtList() {
  const { client } = useOwner();
  const isTablet = useIsTablet();
  const today = businessDate(new Date());
  const { data, error } = useLoad(
    useCallback(async () => {
      const [rows, summary] = await Promise.all([listDebts(client), loadDebtSummary(client, today)]);
      return { rows, summary };
    }, [client, today]),
  );
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState<DebtFilter>('all');
  const [picking, setPicking] = useState(false);
  const searchRef = useRef<HTMLInputElement>(null);

  const rows = data?.rows;
  const shown = rows && filterDebtRows(rows, filter, query);
  const subtitle = 'Dư nợ · lịch sử · chuyển nợ · ghi thu nợ';

  function startPayment() {
    setPicking(true);
    setFilter('owing');
    searchRef.current?.focus();
  }

  const summary = data && <SummaryCard rows={data.rows} s={data.summary} />;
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
  const tabs = rows && (
    <Segmented
      label="Lọc khách"
      stretch
      track="bg-[#ececec]"
      value={filter}
      onChange={setFilter}
      options={[
        { key: 'all', label: 'Tất cả', count: filterDebtRows(rows, 'all').length, testId: 'debt-filter-all' },
        { key: 'owing', label: 'Đang nợ', count: filterDebtRows(rows, 'owing').length, testId: 'debt-filter-owing' },
        { key: 'hidden', label: 'Đã ẩn', count: filterDebtRows(rows, 'hidden').length, testId: 'debt-filter-hidden' },
      ]}
    />
  );
  const empty = query.trim() ? 'Không tìm thấy khách.' : filter === 'owing' ? 'Không có khách nào đang nợ.' : filter === 'hidden' ? 'Chưa ẩn khách nào.' : 'Chưa có khách nào.';
  const list = data && shown && (
    <>
      {picking && (
        <p className="text-[13px] font-medium leading-4 text-[#c2380a]" data-testid="debt-pick-hint">
          Chọn khách để ghi thu nợ
        </p>
      )}
      <DebtTable rows={shown} lastPaidAt={data.summary.lastPaidAt} collect={picking} hiddenCol={filter === 'hidden'} empty={empty} />
    </>
  );

  return (
    <OwnerLayout title={isTablet ? 'Sổ nợ khách' : 'Sổ nợ'} subtitle={isTablet ? subtitle : undefined} back={isTablet ? '/owner' : '/owner/more'} tabBar wide testId="debt-list">
      {!isTablet && <PageHead title="Sổ nợ khách" subtitle={subtitle} />}
      <ErrorText testId="debt-error">{error}</ErrorText>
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
              {tabs}
              {list}
            </div>
          </div>
        ) : (
          <div className="flex flex-col gap-3.5">
            {summary}
            {search}
            {tabs}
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
        <MiniStat label="Ghi nợ hôm nay" value={s.todayDebt} testId="debt-today-new" />
        <MiniStat label="Thu nợ hôm nay" value={s.todayPaid} testId="debt-today-paid" />
      </div>
    </section>
  );
}

function MiniStat({ label, value, testId }: { label: string; value: number; testId: string }) {
  return (
    <p className="flex flex-col gap-0.5 rounded-[10px] bg-white px-2.5 py-2">
      <span className="text-[11px] leading-[14px] text-[#888]">{label}</span>
      <b className="num text-sm leading-[18px]" data-testid={testId}>
        {formatVnd(value)}
      </b>
    </p>
  );
}

function DebtTable({
  rows,
  lastPaidAt,
  collect,
  hiddenCol,
  empty,
}: {
  rows: DebtRow[];
  lastPaidAt: Map<string, string>;
  collect: boolean;
  /** Bộ lọc "Đã ẩn": cột phải là ngày ẩn thay cho dư nợ. */
  hiddenCol: boolean;
  empty: string;
}) {
  return (
    <div className={`${card} overflow-hidden`}>
      <p className="flex items-center justify-between bg-[#f8f8f8] px-3.5 py-2.5 text-xs font-medium leading-[15px] text-[#6d6d6d]">
        <span>Khách</span>
        <span>{hiddenCol ? 'Ngày ẩn' : 'Dư nợ'}</span>
      </p>
      {rows.length === 0 && (
        <p className="px-3.5 py-5 text-center text-sm text-[#888]" data-testid="debt-empty">
          {empty}
        </p>
      )}
      {rows.map((r) => (
        <DebtTableRow key={r.customer.id} r={r} lastPaidAt={lastPaidAt.get(r.customer.id)} collect={collect} />
      ))}
    </div>
  );
}

function DebtTableRow({ r, lastPaidAt, collect }: { r: DebtRow; lastPaidAt?: string; collect: boolean }) {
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
          {sub && <span className="truncate text-xs leading-[15px] text-[#888]">{sub}</span>}
        </span>
      </span>
      <span className="flex shrink-0 items-center gap-1.5">
        {hidden ? (
          <span className="num text-[13px] leading-4 text-[#888]">{ddmm(hidden)}</span>
        ) : (
          <b className={`num text-[15px] leading-[19px] ${r.balance ? 'text-[#a16207]' : 'text-[#888]'}`}>{formatVnd(r.balance)}</b>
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

type Dialog = 'edit' | 'hide' | null;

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
      {data && <CustomerBody data={data} actions={isTablet ? null : actions(true)} onChanged={reload} />}
      {d && dialog === 'edit' && <EditSheet d={d} onClose={() => setDialog(null)} onSaved={reload} />}
      {d && dialog === 'hide' && <HideSheet d={d} onClose={() => setDialog(null)} onHidden={reload} />}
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

/** Các đơn ghi nợ còn chưa trả hết (tiền trả trừ vào đơn cũ nhất trước). */
function openOrders(d: CustomerDebt) {
  let paid = Math.max(0, d.orders.reduce((s, o) => s + o.total, 0) - d.balance);
  return [...d.orders]
    .sort((a, b) => a.paid_at.localeCompare(b.paid_at))
    .filter((o) => {
      const used = Math.min(paid, o.total);
      paid -= used;
      return o.total - used > 0;
    });
}

function CustomerBody({ data, actions, onChanged }: { data: CustomerData; actions: ReactNode; onChanged: () => Promise<void> }) {
  const { d } = data;
  const isTablet = useIsTablet();
  const [picked, setPicked] = useState<string[]>([]);
  // Khoản nợ đã chuyển đi thì bỏ chọn.
  useEffect(() => setPicked((p) => p.filter((id) => d.orders.some((o) => o.id === id))), [d]);

  const hiddenAt = d.customer.hidden_at;
  const note = hiddenAt && (
    <Note tone="gray" testId="customer-hidden-note">
      Khách đang ẩn từ {ddmm(hiddenAt)}: không hiện ở các chỗ chọn khách. Có đơn mới thì tự hiện lại.
    </Note>
  );
  const head = <CustomerCard d={d} actions={actions} />;
  const history = <History d={d} picked={picked} setPicked={setPicked} />;
  const transfer = d.orders.length > 0 && <TransferForm d={d} picked={picked} onDone={onChanged} />;
  const payment = d.balance > 0 && <PaymentForm d={d} onDone={onChanged} />;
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
            {transfer}
            {payment}
            {bought}
          </div>
        </div>
      ) : (
        <div className="flex flex-col gap-3.5">
          {head}
          {history}
          {transfer}
          {payment}
          {bought}
        </div>
      )}
    </>
  );
}

/** Dòng phụ dưới tên khách: "2 khoản nợ · từ 08/12" / "Đã trả hết" / "Chưa từng nợ"; khách ẩn thêm "Đã ẩn · ". */
function customerStatus(d: CustomerDebt): string {
  const open = openOrders(d);
  const s = open.length ? `${open.length} khoản nợ · từ ${ddmm(open[0].paid_at)}` : d.orders.length || d.payments.length ? 'Đã trả hết' : 'Chưa từng nợ';
  return d.customer.hidden_at ? `Đã ẩn · ${s.charAt(0).toLowerCase()}${s.slice(1)}` : s;
}

function CustomerCard({ d, actions }: { d: CustomerDebt; actions: ReactNode }) {
  const hidden = !!d.customer.hidden_at;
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
      {actions && <div className="flex gap-2.5">{actions}</div>}
    </section>
  );
}

function History({ d, picked, setPicked }: { d: CustomerDebt; picked: string[]; setPicked: (f: (p: string[]) => string[]) => void }) {
  const rows = [...d.orders.map((o) => ({ at: o.paid_at, key: o.id, kind: 'order' as const, o })), ...d.payments.map((p) => ({ at: p.at, key: p.id, kind: 'payment' as const, p }))].sort((a, b) =>
    a.at.localeCompare(b.at),
  );

  return (
    <section className={`${card} overflow-hidden`}>
      <div className="flex items-center justify-between gap-2 p-3.5">
        <h2 className="text-base font-bold leading-5 tracking-normal">Lịch sử nợ</h2>
        {d.orders.length > 0 && <span className={`whitespace-nowrap rounded-full px-2.5 py-1 text-[11px] font-semibold leading-[14px] ${TONE.gray}`}>Chọn để chuyển nợ</span>}
      </div>
      {rows.length === 0 && <p className="border-t border-line px-3.5 py-4 text-sm text-[#888]">Chưa từng ghi nợ.</p>}
      {rows.map((h) =>
        h.kind === 'order' ? (
          <label key={h.key} className="flex cursor-pointer items-start gap-3 border-t border-line px-3.5 py-3 hover:bg-[#fafafa]" data-testid={`debt-order-${h.o.id}`}>
            <span className="relative mt-px flex h-[22px] w-[22px] shrink-0">
              <input
                type="checkbox"
                className="peer h-[22px] w-[22px] cursor-pointer appearance-none rounded-[7px] border-[1.5px] border-[#d4d4d4] bg-white checked:border-brand checked:bg-brand focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand"
                checked={picked.includes(h.o.id)}
                onChange={(e) => setPicked((p) => (e.target.checked ? [...p, h.o.id] : p.filter((x) => x !== h.o.id)))}
                aria-label={`Chọn đơn #${h.o.code}`}
                data-testid={`debt-pick-${h.o.id}`}
              />
              <Check aria-hidden strokeWidth={3} className="pointer-events-none absolute left-1 top-1 hidden h-[14px] w-[14px] text-white peer-checked:block" />
            </span>
            <span className="flex min-w-0 flex-1 flex-col gap-[3px]">
              <span className="flex items-start justify-between gap-2">
                <span className="text-sm font-semibold leading-[18px]">
                  Ghi nợ · đơn #<span className="font-mono">{h.o.code}</span>
                </span>
                <b className="num shrink-0 text-sm leading-[18px] text-[#a16207]">+{formatVnd(h.o.total)}</b>
              </span>
              {h.o.items && (
                <span className="text-[13px] leading-4" data-testid={`debt-items-${h.o.id}`}>
                  {h.o.items}
                </span>
              )}
              <span className="text-xs leading-[15px] text-[#888]">{[dayTime(h.o.paid_at), [h.o.staff_name, h.o.tablet_name].filter(Boolean).join(' – ')].filter(Boolean).join(' · ')}</span>
            </span>
          </label>
        ) : (
          <div key={h.key} className="flex items-start gap-3 border-t border-line px-3.5 py-3" data-testid="debt-payment-row">
            <IconTile icon={HandCoins} className="mt-px h-[22px] w-[22px] rounded-[7px]" iconClass="h-[13px] w-[13px]" tone={TONE.green} />
            <span className="flex min-w-0 flex-1 flex-col gap-[3px]">
              <span className="flex items-start justify-between gap-2">
                <span className="text-sm font-semibold leading-[18px]">Trả nợ · {h.p.method === 'cash' ? 'Tiền mặt' : 'Chuyển khoản'}</span>
                <b className="num shrink-0 text-sm leading-[18px] text-[#15803d]">−{formatVnd(h.p.amount)}</b>
              </span>
              <span className="text-xs leading-[15px] text-[#888]">
                {dayTime(h.p.at)} · {h.p.by}
              </span>
            </span>
          </div>
        ),
      )}
    </section>
  );
}

const BIG_BTN = 'min-h-[45px] text-[15px] leading-[19px]';

/** Chuyển khoản nợ: chọn đơn ghi nợ ở Lịch sử → chọn khách nhận → Chuyển. */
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
      subtitle="Đánh dấu các đơn ghi nợ ở trên, rồi chọn khách nhận."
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
        {picked.length ? `Chuyển ${formatVnd(amount)} sang ${target ? customerLabel(target.customer) : 'khách'}` : 'Chưa chọn khoản nợ'}
      </button>
    </Section>
  );
}

function PaymentForm({ d, onDone }: { d: CustomerDebt; onDone: () => Promise<void> }) {
  const { client } = useOwner();
  const [params] = useSearchParams();
  const [amount, setAmount] = useState<number | null>(null);
  const [method, setMethod] = useState<'cash' | 'transfer'>('transfer');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const amountRef = useRef<HTMLInputElement>(null);
  const parsed = amount;

  // Từ nút "Ghi thu nợ" ở danh sách: cuộn tới và đặt con trỏ vào ô số tiền.
  const jump = params.get('thu') === '1';
  useEffect(() => {
    if (!jump) return;
    amountRef.current?.scrollIntoView({ block: 'center' });
    amountRef.current?.focus({ preventScroll: true });
  }, [jump]);

  async function submit(e: FormEvent) {
    e.preventDefault();
    const problem = debtPaymentProblem(parsed, d.balance);
    if (problem) {
      setError(problem);
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await recordOwnerDebtPayment(client, d.customer.id, parsed!, method);
      setAmount(null);
      await onDone();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Section
      title="Ghi thu nợ (chủ thu)"
      subtitle="Khoản chủ tự thu, không tính vào két ca nào."
      right={<IconTile icon={HandCoins} className="h-[34px] w-[34px] rounded-[10px]" iconClass="h-[17px] w-[17px]" tone={TONE.green} />}
    >
      <form className="flex flex-col gap-3.5" onSubmit={submit} data-testid="owner-debt-form">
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
                className={`flex min-h-[76px] flex-col items-center justify-center gap-2 rounded-[14px] px-2 py-3.5 text-[13px] leading-4 transition-colors duration-fast ${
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
        <MoneyInput size="owner" label="Số tiền" value={amount} onChange={setAmount} inputRef={amountRef} testId="owner-debt-amount" />
        <ErrorText testId="owner-debt-error">{error}</ErrorText>
        <button type="submit" className={btn('brand', BIG_BTN)} disabled={busy} data-testid="owner-debt-submit">
          <Check aria-hidden className="h-[17px] w-[17px]" />
          {parsed ? `Ghi thu ${formatVnd(parsed)}` : 'Ghi thu'}
        </button>
      </form>
    </Section>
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
