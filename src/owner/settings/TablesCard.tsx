import { useState, type KeyboardEvent } from 'react';
import { Armchair, CircleAlert, EyeOff, Minus, Pencil, Plus } from 'lucide-react';
import type { SupabaseClient } from '@supabase/supabase-js';
import { ErrorText, errorMessage } from '@/app/ui';
import { sortCatalog } from '@/domain/catalog';
import { TABLE_NAME_MAX, canHideTable, cleanTableName, nextTableNames, nextTableSort, tableNameProblem } from '@/domain/tables';
import type { DiningTable } from '@/domain/types';
import { FormInput, IconTile, Note, Section, btn } from '../ui';
import { insertTables, saveSetting } from './api';

/** Số bàn tối đa một lần "Thêm nhanh". */
export const QUICK_MAX = 30;

type Mode = { kind: 'idle' } | { kind: 'edit'; id: string; name: string } | { kind: 'new'; name: string } | { kind: 'quick'; n: number };

/**
 * Card "Bàn" ở Sửa quầy (ADR 0010, Figma CDO1–CDO3 / CDOP1): chip tên bàn theo thứ tự, thêm bàn, thêm nhanh n bàn,
 * bấm chip để đổi tên / ẩn, bấm chip đã ẩn để hiện lại. Khác các ô còn lại của form: mỗi thao tác **ghi ngay**
 * (không chờ Lưu quầy). Không xóa bàn; quầy luôn còn ít nhất 1 bàn đang dùng.
 */
export function TablesCard({ client, profileId, initial, isTablet }: { client: SupabaseClient; profileId: string; initial: readonly DiningTable[]; isTablet: boolean }) {
  const [tables, setTables] = useState<DiningTable[]>(() => sortCatalog(initial.filter((t) => t.tablet_profile_id === profileId)));
  const [mode, setMode] = useState<Mode>({ kind: 'idle' });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const active = tables.filter((t) => t.active);
  const hidden = tables.filter((t) => !t.active);

  const open = (m: Mode) => {
    setMode(m);
    setError(null);
  };

  async function run(fn: () => Promise<void>) {
    setBusy(true);
    setError(null);
    try {
      await fn();
      setMode({ kind: 'idle' });
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  const patch = (id: string, values: Partial<DiningTable>) => setTables((ts) => ts.map((t) => (t.id === id ? { ...t, ...values } : t)));

  function rename(id: string, raw: string) {
    const name = cleanTableName(raw);
    const problem = tableNameProblem(name, tables, id);
    if (problem) return setError(problem);
    void run(async () => {
      await saveSetting(client, 'tables', id, { name });
      patch(id, { name });
    });
  }

  function hide(id: string) {
    if (!canHideTable(tables, id)) return setError('Quầy cần ít nhất 1 bàn');
    void run(async () => {
      await saveSetting(client, 'tables', id, { active: false });
      patch(id, { active: false });
    });
  }

  function show(t: DiningTable) {
    const problem = tableNameProblem(t.name, tables, t.id);
    if (problem) return setError(`Không hiện lại được: ${problem.toLocaleLowerCase('vi')}. Đổi tên bàn đang dùng trước.`);
    void run(async () => {
      await saveSetting(client, 'tables', t.id, { active: true });
      patch(t.id, { active: true });
    });
  }

  function add(names: string[]) {
    for (const name of names) {
      const problem = tableNameProblem(name, tables, null);
      if (problem) return setError(problem);
    }
    const sort = nextTableSort(tables);
    void run(async () => {
      const created = await insertTables(
        client,
        names.map((name, i) => ({ tablet_profile_id: profileId, name, sort: sort + i })),
      );
      setTables((ts) => sortCatalog([...ts, ...created]));
    });
  }

  const subtitle = `${active.length} bàn · bấm để đổi tên / ẩn${isTablet ? ' · tự gán theo thứ tự này' : ''}`;

  return (
    <Section title="Bàn" subtitle={subtitle} right={<IconTile icon={Armchair} />} testId="settings-card-tables">
      <div className="grid grid-cols-5 gap-2 md:grid-cols-6" data-testid="tables-chips">
        {active.map((t) => {
          const on = mode.kind === 'edit' && mode.id === t.id;
          return (
            <button
              key={t.id}
              type="button"
              aria-pressed={on}
              disabled={busy}
              onClick={() => open(on ? { kind: 'idle' } : { kind: 'edit', id: t.id, name: t.name })}
              className={`h-10 truncate rounded-[10px] bg-white px-1 text-[15px] font-semibold leading-[19px] text-[#111] transition-colors duration-fast hover:bg-[#f8f8f8] disabled:opacity-40 ${
                on ? 'border-2 border-brand' : 'border border-line'
              }`}
              data-testid={`table-chip-${t.name}`}
            >
              {t.name}
            </button>
          );
        })}
      </div>

      {(mode.kind === 'edit' || mode.kind === 'new') && (
        <NamePanel
          mode={mode}
          tables={tables}
          busy={busy}
          onName={(name) => setMode({ ...mode, name })}
          onSubmit={() => (mode.kind === 'edit' ? rename(mode.id, mode.name) : add([cleanTableName(mode.name)]))}
          onHide={mode.kind === 'edit' ? () => hide(mode.id) : undefined}
          onCancel={() => open({ kind: 'idle' })}
        />
      )}

      {mode.kind === 'quick' && (
        <QuickPanel
          n={mode.n}
          names={nextTableNames(tables, mode.n)}
          busy={busy}
          onN={(n) => setMode({ kind: 'quick', n })}
          onSubmit={() => add(nextTableNames(tables, mode.n))}
          onCancel={() => open({ kind: 'idle' })}
        />
      )}

      <ErrorText testId="tables-error">{error}</ErrorText>

      {mode.kind === 'idle' && (
        <div className="flex gap-2">
          <button type="button" className={btn('outline', 'min-h-10 px-3.5')} disabled={busy} onClick={() => open({ kind: 'new', name: nextTableNames(tables, 1)[0] })} data-testid="tables-add">
            <Plus aria-hidden className="h-4 w-4" />
            Thêm bàn
          </button>
          <button type="button" className={btn('outline', 'min-h-10 px-3.5')} disabled={busy} onClick={() => open({ kind: 'quick', n: 3 })} data-testid="tables-quick">
            <Plus aria-hidden className="h-4 w-4" />
            {isTablet ? 'Thêm nhanh nhiều bàn' : 'Thêm nhanh'}
          </button>
        </div>
      )}

      {hidden.length > 0 && (
        <div className="flex flex-col gap-2.5" data-testid="tables-hidden">
          <p className="text-[13px] font-medium leading-[17px] text-[#6d6d6d]">Đã ẩn ({hidden.length}) · bấm để hiện lại</p>
          <div className="flex flex-wrap gap-2">
            {hidden.map((t) => (
              <button
                key={t.id}
                type="button"
                disabled={busy}
                onClick={() => show(t)}
                className="h-10 min-w-[52px] rounded-[10px] border border-dashed border-[#cfcfcf] px-2 text-[15px] font-semibold leading-[19px] text-[#888] hover:bg-[#f8f8f8] disabled:opacity-40"
                data-testid={`table-hidden-${t.id}`}
              >
                {t.name}
              </button>
            ))}
          </div>
        </div>
      )}
    </Section>
  );
}

/** Ô đổi tên bàn đang chọn (Ẩn bàn / Lưu) hoặc nhập tên bàn mới (Hủy / Thêm). Enter = Lưu / Thêm, không lưu cả quầy. */
function NamePanel({
  mode,
  tables,
  busy,
  onName,
  onSubmit,
  onHide,
  onCancel,
}: {
  mode: Extract<Mode, { kind: 'edit' | 'new' }>;
  tables: readonly DiningTable[];
  busy: boolean;
  onName: (name: string) => void;
  onSubmit: () => void;
  onHide?: () => void;
  onCancel: () => void;
}) {
  const editing = mode.kind === 'edit';
  const old = editing ? tables.find((t) => t.id === mode.id) : undefined;
  const last = editing && !canHideTable(tables, mode.id);
  const onKey = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key !== 'Enter') return;
    e.preventDefault();
    onSubmit();
  };
  return (
    <div className="flex flex-col gap-2.5 rounded-xl bg-[#f8f8f8] p-3" data-testid="tables-panel">
      <p className="text-sm font-semibold leading-[18px]">{editing ? `Sửa bàn “${old?.name ?? ''}”` : 'Thêm bàn'}</p>
      <div className="flex items-end gap-2">
        <FormInput
          className="flex-1"
          label="Tên bàn"
          srLabel
          icon={Pencil}
          value={mode.name}
          maxLength={TABLE_NAME_MAX}
          disabled={busy}
          autoFocus
          onChange={(e) => onName(e.target.value)}
          onKeyDown={onKey}
          data-testid="table-name"
        />
        {editing ? (
          <button type="button" className={btn('outline', 'min-h-[45px] shrink-0 px-3')} disabled={busy || last} onClick={onHide} data-testid="table-hide">
            <EyeOff aria-hidden className="h-4 w-4" />
            Ẩn bàn
          </button>
        ) : (
          <button type="button" className={btn('outline', 'min-h-[45px] shrink-0 px-3')} disabled={busy} onClick={onCancel} data-testid="table-cancel">
            Hủy
          </button>
        )}
        <button type="button" className={btn('brand', 'min-h-[45px] shrink-0 px-4')} disabled={busy || !cleanTableName(mode.name)} onClick={onSubmit} data-testid="table-save">
          {editing ? 'Lưu' : 'Thêm'}
        </button>
      </div>
      {last && (
        <p className="flex items-center gap-1.5 text-[13px] font-medium leading-[17px] text-[#b91c1c]" data-testid="table-last">
          <CircleAlert aria-hidden className="h-3.5 w-3.5 shrink-0" />
          Quầy cần ít nhất 1 bàn
        </p>
      )}
    </div>
  );
}

/** "Thêm nhanh": chọn số bàn (1–30), tên nối tiếp số lớn nhất. */
function QuickPanel({ n, names, busy, onN, onSubmit, onCancel }: { n: number; names: string[]; busy: boolean; onN: (n: number) => void; onSubmit: () => void; onCancel: () => void }) {
  const preview = names.length > 4 ? `${names[0]}, ${names[1]} … ${names[names.length - 1]}` : names.join(', ');
  const step = 'flex h-9 w-9 items-center justify-center rounded-[10px] disabled:opacity-40';
  return (
    <div className="flex flex-col gap-3 rounded-xl bg-[#f8f8f8] p-3" data-testid="tables-quick-panel">
      <p className="flex items-baseline gap-2">
        <span className="text-sm font-semibold leading-[18px]">Thêm nhanh</span>
        <span className="text-xs leading-[15px] text-[#888]">Tên nối tiếp số lớn nhất</span>
      </p>
      <div className="flex items-center gap-1">
        <button type="button" aria-label="Bớt" className={`${step} border border-line bg-white text-[#111]`} disabled={busy || n <= 1} onClick={() => onN(n - 1)} data-testid="tables-quick-minus">
          <Minus aria-hidden className="h-4 w-4" />
        </button>
        <b className="num w-10 text-center text-base leading-5" data-testid="tables-quick-n">
          {n}
        </b>
        <button type="button" aria-label="Thêm" className={`${step} bg-brand text-white`} disabled={busy || n >= QUICK_MAX} onClick={() => onN(n + 1)} data-testid="tables-quick-plus">
          <Plus aria-hidden className="h-4 w-4" />
        </button>
        <span className="ml-2 min-w-0 truncate text-sm font-medium leading-[18px] text-[#6d6d6d]" data-testid="tables-quick-preview">
          bàn · sẽ thêm {preview}
        </span>
      </div>
      <div className="flex justify-end gap-2">
        <button type="button" className={btn('outline', 'min-h-10 px-4')} disabled={busy} onClick={onCancel} data-testid="tables-quick-cancel">
          Hủy
        </button>
        <button type="button" className={btn('brand', 'min-h-10 px-4')} disabled={busy} onClick={onSubmit} data-testid="tables-quick-save">
          <Plus aria-hidden className="h-4 w-4" />
          Thêm {n} bàn
        </button>
      </div>
    </div>
  );
}

/** Quầy chưa lưu: chưa có bàn để sửa. */
export function NewProfileTablesNote() {
  return (
    <Section title="Bàn" right={<IconTile icon={Armchair} />} testId="settings-card-tables">
      <Note tone="gray">Quầy mới tự có 12 bàn “1”–“12”. Lưu quầy rồi đổi tên, thêm hoặc ẩn bàn ở đây.</Note>
    </Section>
  );
}
