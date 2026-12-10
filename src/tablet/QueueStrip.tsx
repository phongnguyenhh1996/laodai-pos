import { useEffect, useLayoutEffect, useRef, useState, type MouseEvent, type ReactNode } from 'react';
import { Bike, Check, ChevronDown, Inbox } from 'lucide-react';
import { formatK } from '@/domain/money';
import {
  QUEUE_SECTIONS,
  buildQueue,
  filterQueue,
  orderTag,
  queueCounts,
  sectionSummary,
  tableCells,
  type QueueCard,
  type QueueFilter,
  type WaitColor,
} from '@/domain/queue';
import { DINE_LABELS, type DineType, type DiningTable } from '@/domain/types';
import { useNow } from '@/app/useLive';
import { useIsTablet } from '@/app/useMediaQuery';
import { Badge, Segmented, type Tone } from '@/app/kit';
import { useTablet } from './parts';
import { ENTER_MS, EXIT_MS, canAnimate, playEnter, playExit, useFlip } from './useQueueMotion';

const DEFAULT_WAIT = { wait_yellow_min: 5, wait_red_min: 10 };

/** Màu đồng hồ chờ trên thẻ điện thoại. Đơn chờ thanh toán không tính chờ (`none`) ⇒ xám. */
const WAIT_TONE: Record<WaitColor, Tone> = { none: 'gray', normal: 'green', yellow: 'amber', red: 'red' };

/** Chấm nhóm trên thẻ điện thoại: chờ ra món cam, chờ thanh toán xanh. */
const GROUP_DOT: Record<QueueCard['group'], string> = { serve: 'bg-[#f97316]', pay: 'bg-[#2563eb]' };

const CHIPS: ReadonlyArray<{ id: QueueFilter; label: string }> = [
  { id: 'all', label: 'Tất cả' },
  ...QUEUE_SECTIONS.map((id) => ({ id, label: DINE_LABELS[id] })),
];

/** Mục của cột đơn: "Ship" trên chip, "Đơn ship" trên tiêu đề mục. */
const SECTION_TITLE: Record<DineType, string> = { takeaway: 'Mang về', dinein: 'Tại chỗ', delivery: 'Đơn ship' };

/** Màu ô (cột đơn tablet): trống / chờ ra món / chờ thanh toán / đang chọn. */
const CELL_LOOK = {
  empty: { box: 'bg-[#f6f6f6]', title: 'text-[#111]', sub: 'text-[#aaa]' },
  serve: { box: 'bg-[#ffeee7]', title: 'text-[#c2380a]', sub: 'text-[#c2380a]' },
  pay: { box: 'bg-[#e8efff]', title: 'text-[#1d4ed8]', sub: 'text-[#1d4ed8]' },
  selected: { box: 'bg-brand', title: 'text-white', sub: 'text-white' },
} as const;

const LEGEND = [
  { label: 'Trống', dot: 'bg-[#d4d4d4]' },
  { label: 'Chờ ra món', dot: 'bg-[#f97316]' },
  { label: 'Chờ thanh toán', dot: 'bg-[#2563eb]' },
];

/** Mục đang thu gọn, nhớ trên máy. */
const COLLAPSED_KEY = 'laodai.queue.collapsed';

function readCollapsed(): Set<DineType> {
  try {
    const v: unknown = JSON.parse(localStorage.getItem(COLLAPSED_KEY) ?? '[]');
    return new Set(Array.isArray(v) ? v.filter((x): x is DineType => QUEUE_SECTIONS.includes(x as DineType)) : []);
  } catch {
    return new Set();
  }
}

function writeCollapsed(v: ReadonlySet<DineType>) {
  try {
    localStorage.setItem(COLLAPSED_KEY, JSON.stringify([...v]));
  } catch {
    // máy chặn localStorage: chỉ không nhớ được
  }
}

type ExitKind = keyof typeof EXIT_MS;

/** Thẻ đang rời hàng đợi (đã thanh toán / bị xóa / máy khác thu): vẫn vẽ ở chỗ cũ tới khi hiệu ứng xong. */
interface Leaving {
  card: QueueCard;
  index: number;
  kind: ExitKind;
  until: number;
}

/** Thẻ / ô đang vẽ: đơn trong hàng đợi, hoặc đơn đang rời đi (chỉ để chạy hiệu ứng). */
type Slot = QueueCard & { leaving?: ExitKind };

/** Chèn thẻ đang rời vào đúng chỗ cũ trong nhóm. */
function withLeaving(cards: QueueCard[], leaving: Leaving[]): Slot[] {
  const out: Slot[] = [...cards];
  for (const l of [...leaving].sort((a, b) => a.index - b.index)) {
    out.splice(Math.min(l.index, out.length), 0, { ...l.card, leaving: l.kind });
  }
  return out;
}

/**
 * Hàng đợi (mục 4.3) của màn Bán hàng.
 * - Tablet (Figma CD1–CD8): thẻ "Bàn & đơn" ở cột trái, 3 mục Mang về / Tại chỗ (lưới bàn) / Đơn ship, mỗi mục thu gọn được.
 * - Điện thoại (Figma CDP1): chip Tất cả / Mang về / Tại chỗ / Ship và một hàng thẻ đơn cuộn ngang.
 *
 * Bấm ô / thẻ có đơn ⇒ mở đơn đó trong giỏ; bấm ô bàn trống ⇒ đơn mới Tại chỗ ở bàn đó;
 * bấm lại ô đang chọn hoặc vùng trống ⇒ bỏ chọn.
 */
export function QueueStrip({
  selectedId,
  selectedTable,
  onSelect,
  onTable,
  onDeselect,
  hiddenIds,
  paidId,
}: {
  selectedId: string | null;
  /** Bàn của đơn mới đang soạn từ ô bàn trống (ô đó hiện là đang chọn). */
  selectedTable: string | null;
  onSelect: (id: string) => void;
  /** Bấm ô bàn trống. */
  onTable: (name: string) => void;
  onDeselect: () => void;
  /** Đơn vừa tạo trên máy này và đang thu tiền ngay: không hiện thẻ (thẻ chỉ lóe lên rồi mất). */
  hiddenIds: ReadonlySet<string>;
  /** Đơn vừa thanh toán trên máy này: thẻ rời hàng đợi với dấu tích "Đã thanh toán". */
  paidId: { current: string | null };
}) {
  const { catalog, orders } = useTablet();
  const now = useNow(1000);
  const isTablet = useIsTablet();
  const [filter, setFilter] = useState<QueueFilter>('all');
  const [collapsed, setCollapsed] = useState<Set<DineType>>(readCollapsed);
  const visible = hiddenIds.size > 0 ? orders.filter((o) => !hiddenIds.has(o.id)) : orders;
  const queue = buildQueue(visible, now, catalog?.config ?? DEFAULT_WAIT);
  const counts = queueCounts(queue);

  const [leaving, setLeaving] = useState<Leaving[]>([]);
  // Đơn mới vào hàng đợi (tạo trên máy này hoặc máy khác) ⇒ hiệu ứng xuất hiện.
  const [entering, setEntering] = useState<Map<string, number>>(new Map());

  // So với lần trước: đơn mới vào ⇒ xuất hiện; đơn rời đi ⇒ giữ thẻ lại để chạy hiệu ứng.
  const lastCards = useRef<Map<string, { card: QueueCard; index: number }> | null>(null);
  useLayoutEffect(() => {
    const cur = new Map<string, { card: QueueCard; index: number }>();
    for (const list of [queue.serve, queue.pay]) list.forEach((card, index) => cur.set(card.order.id, { card, index }));
    const prev = lastCards.current;
    lastCards.current = cur;
    if (!prev || !canAnimate()) return;
    const added = [...cur.keys()].filter((id) => !prev.has(id));
    if (added.length > 0) {
      setEntering((m) => {
        const next = new Map(m);
        for (const id of added) if (!next.has(id)) next.set(id, Date.now() + ENTER_MS);
        return next;
      });
    }
    // Thẻ đổi nhóm (đã ra món) ⇒ không chạy lại hiệu ứng xuất hiện ở chỗ mới.
    const regrouped = [...cur.entries()].filter(([id, { card }]) => prev.get(id) && prev.get(id)!.card.group !== card.group).map(([id]) => id);
    if (regrouped.length > 0) setEntering((m) => new Map([...m].filter(([k]) => !regrouped.includes(k))));
    const gone = [...prev.entries()].filter(([id]) => !cur.has(id) && !hiddenIds.has(id));
    if (gone.length === 0) return;
    setLeaving((l) => [
      ...l,
      ...gone
        .filter(([id]) => !l.some((x) => x.card.order.id === id))
        .map(([id, { card, index }]): Leaving => {
          const kind: ExitKind = id === paidId.current ? 'paid' : 'gone';
          return { card, index, kind, until: Date.now() + EXIT_MS[kind] };
        }),
    ]);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [orders, hiddenIds]);

  useEffect(() => {
    if (leaving.length === 0) return;
    const next = Math.min(...leaving.map((l) => l.until));
    const t = setTimeout(() => setLeaving((l) => l.filter((x) => x.until > Date.now() + 20)), Math.max(0, next - Date.now()));
    return () => clearTimeout(t);
  }, [leaving]);

  useEffect(() => {
    if (entering.size === 0) return;
    const next = Math.min(...entering.values());
    const t = setTimeout(() => setEntering((m) => new Map([...m].filter(([, until]) => until > Date.now() + 20))), Math.max(0, next - Date.now()));
    return () => clearTimeout(t);
  }, [entering]);

  const slots: Slot[] = [
    ...withLeaving(
      queue.serve,
      leaving.filter((l) => l.card.group === 'serve'),
    ),
    ...withLeaving(
      queue.pay,
      leaving.filter((l) => l.card.group === 'pay'),
    ),
  ];

  // Đã ra món ⇒ thẻ trượt sang chỗ mới; các thẻ còn lại trượt vào chỗ trống.
  const rootRef = useRef<HTMLDivElement>(null);
  const slotKey = (s: Slot) => `${s.order.id}${s.leaving ? '~' : ''}`;
  const layout = isTablet ? `t|${[...collapsed].join()}|${slots.map(slotKey).join(',')}` : `${filter}|${filterQueue(slots, filter).map(slotKey).join(',')}`;
  useFlip(rootRef, layout);

  // Ô / thẻ đang chọn luôn nằm trong tầm nhìn của cột / dải.
  useEffect(() => {
    if (!selectedId || !rootRef.current) return;
    const el = rootRef.current.querySelector<HTMLElement>(`[data-order-id="${CSS.escape(selectedId)}"]`);
    el?.scrollIntoView?.({ behavior: 'smooth', block: 'nearest', inline: 'nearest' });
  }, [selectedId, filter, isTablet]);

  /** Bấm vào thẻ / chip không tính là bấm vùng trống. */
  const stop = (e: MouseEvent) => e.stopPropagation();
  const pick = (e: MouseEvent, id: string) => {
    stop(e);
    if (id === selectedId) onDeselect();
    else onSelect(id);
  };
  const motion = (s: Slot) => ({ leaving: s.leaving, entering: !s.leaving && entering.has(s.order.id) });

  if (isTablet) {
    const toggle = (kind: DineType) => {
      const next = new Set(collapsed);
      if (next.has(kind)) next.delete(kind);
      else next.add(kind);
      setCollapsed(next);
      writeCollapsed(next);
    };
    const orderCell = (s: Slot) => (
      <Cell
        key={s.order.id}
        slot={s}
        {...motion(s)}
        title={s.order.code}
        selected={!s.leaving && s.order.id === selectedId}
        onClick={(e) => pick(e, s.order.id)}
      />
    );
    return (
      <section
        data-testid="queue-screen"
        aria-label="Hàng đợi"
        onClick={onDeselect}
        className="my-3 ml-3 flex min-h-0 w-[268px] flex-col overflow-hidden rounded-2xl border border-line bg-white"
      >
        <header className="flex shrink-0 flex-col gap-1.5 border-b border-line px-3 pb-2.5 pt-3">
          <h2 className="text-base font-bold leading-5 text-[#111]">Bàn & đơn</h2>
          <span className="flex flex-wrap gap-x-2.5 gap-y-1 text-[11px] leading-[14px] text-[#6d6d6d]">
            {LEGEND.map((l) => (
              <span key={l.label} className="flex items-center gap-1">
                <span aria-hidden className={`h-2 w-2 rounded-full ${l.dot}`} />
                {l.label}
              </span>
            ))}
          </span>
        </header>
        <div ref={rootRef} data-testid="queue-cards" className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto px-2.5 pb-3 pt-2.5">
          {QUEUE_SECTIONS.map((kind) => {
            const items = filterQueue(slots, kind);
            const live = items.filter((s) => !s.leaving);
            const isOpen = !collapsed.has(kind);
            let body: ReactNode;
            if (kind === 'dinein') {
              const { cells, extra } = tableCells(catalog?.tables ?? [], live);
              // Đơn đang rời đi: vẽ tại ô bàn cũ nếu ô đó đang trống, còn lại xếp sau lưới bàn.
              const goneSlots = items.filter((s) => s.leaving);
              const rest = [...extra];
              const placed = cells.map(({ table, card }) => {
                if (card) return { table, slot: card };
                const i = goneSlots.findIndex((s) => s.order.table_no?.trim() === table.name);
                return { table, slot: i >= 0 ? goneSlots.splice(i, 1)[0] : null };
              });
              rest.push(...goneSlots);
              body = (
                <>
                  {placed.map(({ table, slot }) =>
                    slot ? (
                      <Cell
                        key={slot.order.id}
                        slot={slot}
                        {...motion(slot)}
                        table={table}
                        title={table.name}
                        selected={!slot.leaving && slot.order.id === selectedId}
                        onClick={(e) => pick(e, slot.order.id)}
                      />
                    ) : (
                      <Cell
                        key={`t-${table.id}`}
                        table={table}
                        title={table.name}
                        selected={!selectedId && selectedTable === table.name}
                        onClick={(e) => {
                          stop(e);
                          if (!selectedId && selectedTable === table.name) onDeselect();
                          else onTable(table.name);
                        }}
                      />
                    ),
                  )}
                  {rest.map(orderCell)}
                </>
              );
              if (placed.length === 0 && rest.length === 0) body = null;
            } else {
              body = items.length > 0 ? items.map(orderCell) : null;
            }
            return (
              <QueueSection
                key={kind}
                kind={kind}
                count={counts[kind]}
                summary={sectionSummary(live)}
                open={isOpen}
                onToggle={(e) => {
                  stop(e);
                  toggle(kind);
                }}
              >
                {body}
              </QueueSection>
            );
          })}
        </div>
      </section>
    );
  }

  const strip = filterQueue(slots, filter);
  return (
    <section data-testid="queue-screen" aria-label="Hàng đợi" onClick={onDeselect} className="flex min-w-0 shrink-0 flex-col gap-2.5 py-3 pl-4">
      <div className="flex overflow-x-auto pr-4">
        <Segmented
          label="Lọc đơn"
          options={CHIPS.map((c) => ({ key: c.id, label: c.label, count: counts[c.id], testId: `queue-filter-${c.id}`, countTestId: `queue-count-${c.id}` }))}
          value={filter}
          onChange={(key, e) => {
            stop(e);
            setFilter(key);
          }}
          small
          track="bg-[#ececec]"
          className="shrink-0"
        />
      </div>

      {strip.length === 0 ? (
        <div
          data-testid="queue-empty"
          className="mr-4 flex h-[60px] items-center justify-center gap-2.5 rounded-[14px] border border-dashed border-[#cfcfcf] bg-white text-sm leading-[18px] text-[#888]"
        >
          <Inbox aria-hidden className="h-[18px] w-[18px]" />
          Chưa có đơn đang mở
        </div>
      ) : (
        <div ref={rootRef} className="flex items-start gap-2 overflow-x-auto pb-0.5 pr-4" data-testid="queue-cards">
          {strip.map((s) => (
            <Card key={s.order.id} slot={s} {...motion(s)} selected={!s.leaving && s.order.id === selectedId} onClick={(e) => pick(e, s.order.id)} />
          ))}
        </div>
      )}
    </section>
  );
}

/** Một mục của cột đơn: tiêu đề "Mang về (N)" bấm để thu gọn; thu gọn ⇒ thanh xám kèm tóm tắt. */
function QueueSection({
  kind,
  count,
  summary,
  open,
  onToggle,
  children,
}: {
  kind: DineType;
  count: number;
  summary: string;
  open: boolean;
  onToggle: (e: MouseEvent) => void;
  children: ReactNode;
}) {
  const title = (
    <span className="truncate">
      {SECTION_TITLE[kind]}{' '}
      <span className="num font-normal text-[#888]">
        (<span data-testid={`queue-count-${kind}`}>{count}</span>)
      </span>
    </span>
  );
  return (
    <div data-testid={`queue-section-${kind}`} data-open={open} className="flex flex-col gap-2">
      <button
        type="button"
        onClick={onToggle}
        aria-expanded={open}
        data-testid={`queue-section-toggle-${kind}`}
        className={`flex min-h-[32px] w-full items-center gap-2 text-left text-sm font-bold leading-[18px] text-[#111] ${open ? 'px-0.5' : 'rounded-[10px] bg-[#f6f6f6] px-2.5 py-2'}`}
      >
        <ChevronDown aria-hidden className={`h-4 w-4 shrink-0 text-[#6d6d6d] transition-transform duration-fast ${open ? '' : '-rotate-90'}`} />
        {title}
        <span className="flex-1" />
        {!open && (
          <span className="num shrink-0 text-xs font-normal leading-[15px] text-[#6d6d6d]" data-testid={`queue-summary-${kind}`}>
            {summary}
          </span>
        )}
      </button>
      {open &&
        (children ? (
          <div className="grid grid-cols-4 gap-2">{children}</div>
        ) : (
          <p className="px-0.5 text-[13px] leading-4 text-[#aaa]" data-testid={`queue-section-empty-${kind}`}>
            Chưa có đơn
          </p>
        ))}
    </div>
  );
}

/** Ô 56×52 của cột đơn (tablet): ô bàn (có / không đơn) hoặc ô đơn Mang về / Ship. */
function Cell({
  slot,
  table,
  title,
  leaving,
  entering,
  selected,
  onClick,
}: {
  slot?: Slot;
  table?: DiningTable;
  title: string;
  leaving?: ExitKind;
  entering?: boolean;
  selected: boolean;
  onClick: (e: MouseEvent) => void;
}) {
  const ref = useRef<HTMLButtonElement>(null);
  const overlayRef = useRef<HTMLSpanElement>(null);
  useLayoutEffect(() => {
    if (leaving && ref.current) playExit(ref.current, overlayRef.current, leaving);
  }, [leaving]);
  useLayoutEffect(() => {
    if (entering && ref.current) playEnter(ref.current);
  }, [entering]);
  const o = slot?.order;
  const id = o?.id;
  const tid = (k: string) => (leaving || !id ? undefined : `queue-${k}-${id}`);
  const look = CELL_LOOK[selected ? 'selected' : slot ? slot.group : 'empty'];
  // Ô bàn: testid theo tên bàn; ô đơn Mang về / Ship: testid thẻ đơn như cũ.
  const testId = leaving ? undefined : table ? `table-cell-${table.name}` : tid('card');
  const label = o ? orderTag(o) : null;
  return (
    <button
      ref={ref}
      type="button"
      onClick={onClick}
      disabled={!!leaving}
      data-testid={testId}
      data-order-id={leaving ? undefined : id}
      data-group={slot?.group ?? 'empty'}
      data-color={slot?.color}
      data-wait={slot?.waitMinutes}
      data-selected={selected || undefined}
      // Ô bàn đứng yên trong lưới: chỉ ô đơn Mang về / Ship trượt khi đổi chỗ.
      data-flip-id={leaving || table || !id ? undefined : id}
      data-flip-group={slot?.group}
      aria-hidden={leaving ? true : undefined}
      aria-pressed={leaving ? undefined : selected}
      aria-label={table ? `Bàn ${table.name}${o ? `, đơn ${o.code}` : ', trống'}` : `Đơn ${o?.code ?? ''}${label ? `, ${label}` : ''}`}
      className={`relative flex h-[52px] w-[56px] flex-col items-center justify-center gap-0.5 overflow-hidden rounded-[10px] px-1 text-center transition-colors duration-fast ${look.box} ${leaving ? 'pointer-events-none' : ''}`}
    >
      {leaving === 'paid' && (
        <span ref={overlayRef} style={{ opacity: 0 }} className="absolute inset-0 z-10 flex items-center justify-center rounded-[inherit] bg-success-soft">
          <span className="icon-tile h-7 w-7 rounded-full bg-success text-white">
            <Check className="h-4 w-4" strokeWidth={3} />
          </span>
        </span>
      )}
      <span className={`w-full truncate text-sm font-bold leading-[18px] ${look.title}`} data-testid={table ? undefined : tid('code')}>
        {title}
      </span>
      <span className={`num w-full truncate text-[11px] leading-[14px] ${look.sub}`}>
        {o ? (
          <>
            <span data-testid={tid('qty')}>{o.items.reduce((n, it) => n + it.qty, 0)}</span>
            {' · '}
            <span data-testid={tid('total')}>{formatK(o.total)}</span>
          </>
        ) : (
          'trống'
        )}
      </span>
      {/* Mã đơn ở ô bàn và nhãn không hiện trên ô (chỉ đọc màn hình) — mở đơn để xem. */}
      {table && o && (
        <span className="sr-only" data-testid={tid('code')}>
          {o.code}
        </span>
      )}
      {o?.label && (
        <span className="sr-only" data-testid={tid('label')}>
          {o.label}
        </span>
      )}
    </button>
  );
}

/** Thẻ đơn trên dải ngang của điện thoại: chấm nhóm + mã + nhãn ("Bàn 3 · nhãn"); đồng hồ chờ + xe ship; tổng. */
function Card({
  slot,
  leaving,
  entering,
  selected,
  onClick,
}: {
  slot: Slot;
  /** Thẻ đang rời hàng đợi: chỉ để hiện hiệu ứng, không bấm được, không có testid. */
  leaving?: ExitKind;
  /** Đơn vừa vào hàng đợi: chạy hiệu ứng xuất hiện (một lần). */
  entering?: boolean;
  selected: boolean;
  onClick: (e: MouseEvent) => void;
}) {
  const o = slot.order;
  const id = o.id;
  const tid = (k: string) => (leaving ? undefined : `queue-${k}-${id}`);
  const ref = useRef<HTMLButtonElement>(null);
  const overlayRef = useRef<HTMLSpanElement>(null);
  useLayoutEffect(() => {
    if (leaving && ref.current) playExit(ref.current, overlayRef.current, leaving);
  }, [leaving]);
  useLayoutEffect(() => {
    if (entering && ref.current) playEnter(ref.current);
  }, [entering]);
  const tag = orderTag(o);
  const hasTag = !!o.label?.trim() || (o.dine_type === 'dinein' && !!o.table_no?.trim());
  return (
    <button
      ref={ref}
      type="button"
      onClick={onClick}
      disabled={!!leaving}
      data-testid={tid('card')}
      data-order-id={leaving ? undefined : id}
      data-group={slot.group}
      data-color={slot.color}
      data-selected={selected || undefined}
      data-flip-id={leaving ? undefined : id}
      data-flip-group={slot.group}
      aria-hidden={leaving ? true : undefined}
      aria-pressed={leaving ? undefined : selected}
      aria-label={`Đơn ${o.code}`}
      className={`relative flex w-[150px] shrink-0 flex-col gap-[7px] rounded-xl bg-white px-2.5 py-[9px] text-left ${
        selected ? 'border-2 border-brand px-[9px] py-2' : 'border border-line'
      } ${leaving ? 'pointer-events-none' : ''}`}
    >
      {leaving === 'paid' && (
        <span ref={overlayRef} style={{ opacity: 0 }} className="absolute inset-0 z-10 flex items-center justify-center gap-2 rounded-[inherit] bg-success-soft text-success-strong">
          <span className="icon-tile h-8 w-8 rounded-full bg-success text-white">
            <Check className="h-5 w-5" strokeWidth={3} />
          </span>
        </span>
      )}
      <span className="flex w-full min-w-0 items-center gap-1.5">
        <span aria-hidden className={`h-[7px] w-[7px] shrink-0 rounded-full ${GROUP_DOT[slot.group]}`} />
        <span className="flex min-w-0 flex-1 items-baseline gap-1.5 whitespace-nowrap">
          <span className="shrink-0 text-sm font-bold leading-[18px] text-[#111]" data-testid={tid('code')}>
            {o.code}
          </span>
          <span className="truncate text-[13px] leading-4 text-[#6d6d6d]">
            · <span data-testid={hasTag ? tid('label') : tid('dine')}>{tag}</span>
          </span>
        </span>
      </span>
      <span className="flex w-full items-center gap-1">
        <Badge tone={WAIT_TONE[slot.color]} small className="num">
          <span data-testid={tid('wait')}>{slot.waitMinutes}′</span>
        </Badge>
        {(o.ship_mode === 'external' || o.ship_fee > 0) && (
          <Bike aria-hidden className={`h-3.5 w-3.5 shrink-0 ${o.ship_mode === 'external' ? 'text-[#b91c1c]' : 'text-[#a16207]'}`} />
        )}
        <span className="flex-1" />
        <b className="num text-sm font-bold leading-[18px] text-[#111]" data-testid={tid('total')}>
          {formatK(o.total)}
        </b>
      </span>
    </button>
  );
}
