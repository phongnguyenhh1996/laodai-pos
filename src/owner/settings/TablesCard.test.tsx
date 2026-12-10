// @vitest-environment jsdom
// Card "Bàn" ở Sửa quầy (ADR 0010, Figma CDO1–CDO3): đổi tên, ẩn (chặn bàn cuối), hiện lại, thêm bàn, thêm nhanh n bàn.
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import type { SupabaseClient } from '@supabase/supabase-js';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { DiningTable } from '@/domain/types';
import { insertTables, saveSetting } from './api';
import { TablesCard } from './TablesCard';

vi.mock('./api', () => ({ saveSetting: vi.fn(), insertTables: vi.fn() }));
const save = vi.mocked(saveSetting);
const insert = vi.mocked(insertTables);

const t = (name: string, sort: number, active = true, profile = 'tab-a'): DiningTable => ({ id: `t-${name}`, tablet_profile_id: profile, name, sort, active });
const client = {} as SupabaseClient;
const tid = (id: string) => screen.getByTestId(id);

function renderCard(tables: DiningTable[]) {
  // Có thẻ form bao ngoài: Enter / bấm nút trong card không được Lưu cả quầy.
  const submit = vi.fn((e: Event) => e.preventDefault());
  render(
    <form onSubmit={(e) => submit(e.nativeEvent)}>
      <TablesCard client={client} profileId="tab-a" initial={tables} isTablet />
    </form>,
  );
  return submit;
}

beforeEach(() => {
  save.mockReset().mockImplementation(async (_c, _t, id) => id ?? 'new');
  insert.mockReset().mockImplementation(async (_c, rows) => rows.map((r) => ({ ...r, id: `t-${r.name}`, active: true })));
});

describe('card Bàn', () => {
  it('chip bàn đang dùng của quầy này theo thứ tự; bàn quầy khác không hiện; bàn đã ẩn ở dòng riêng', () => {
    renderCard([t('2', 2), t('1', 1), t('9', 9, true, 'tab-b'), t('Sân', 3, false)]);
    expect([...tid('tables-chips').querySelectorAll('button')].map((b) => b.textContent)).toEqual(['1', '2']);
    expect(tid('settings-card-tables')).toHaveTextContent('2 bàn · bấm để đổi tên / ẩn · tự gán theo thứ tự này');
    expect(tid('tables-hidden')).toHaveTextContent('Đã ẩn (1) · bấm để hiện lại');
  });

  it('bấm chip ⇒ đổi tên (Enter = Lưu bàn, không lưu quầy); tên trùng bị chặn trước khi ghi', async () => {
    const submit = renderCard([t('1', 1), t('2', 2)]);
    fireEvent.click(tid('table-chip-1'));
    expect(tid('table-chip-1')).toHaveAttribute('aria-pressed', 'true');
    expect(tid('tables-panel')).toHaveTextContent('Sửa bàn “1”');

    fireEvent.change(tid('table-name'), { target: { value: '2' } });
    fireEvent.click(tid('table-save'));
    expect(tid('tables-error')).toHaveTextContent('Đã có bàn “2”');
    expect(save).not.toHaveBeenCalled();

    fireEvent.change(tid('table-name'), { target: { value: '  VIP  1 ' } });
    fireEvent.keyDown(tid('table-name'), { key: 'Enter' });
    await waitFor(() => expect(tid('table-chip-VIP 1')).toBeInTheDocument());
    expect(save).toHaveBeenCalledWith(client, 'tables', 't-1', { name: 'VIP 1' });
    expect(submit).not.toHaveBeenCalled();
    expect(screen.queryByTestId('tables-panel')).not.toBeInTheDocument();
  });

  it('ẩn bàn ⇒ xuống dòng "Đã ẩn"; bàn cuối cùng thì nút Ẩn bị khóa + "Quầy cần ít nhất 1 bàn"; bấm bàn đã ẩn để hiện lại', async () => {
    renderCard([t('1', 1), t('2', 2)]);
    fireEvent.click(tid('table-chip-2'));
    fireEvent.click(tid('table-hide'));
    await waitFor(() => expect(tid('tables-hidden')).toHaveTextContent('Đã ẩn (1)'));
    expect(save).toHaveBeenCalledWith(client, 'tables', 't-2', { active: false });

    fireEvent.click(tid('table-chip-1'));
    expect(tid('table-hide')).toBeDisabled();
    expect(tid('table-last')).toHaveTextContent('Quầy cần ít nhất 1 bàn');

    fireEvent.click(tid('table-hidden-t-2'));
    await waitFor(() => expect(tid('table-chip-2')).toBeInTheDocument());
    expect(save).toHaveBeenLastCalledWith(client, 'tables', 't-2', { active: true });
  });

  it('hiện lại bàn đã ẩn mà tên đang có bàn dùng ⇒ báo lỗi, không ghi', () => {
    renderCard([t('1', 1), { ...t('1', 5, false), id: 't-old' }]);
    fireEvent.click(tid('table-hidden-t-old'));
    expect(tid('tables-error')).toHaveTextContent('Không hiện lại được: đã có bàn “1”');
    expect(save).not.toHaveBeenCalled();
  });

  it('Thêm bàn: tên gợi ý số kế tiếp, thứ tự sau mọi bàn (kể cả đã ẩn)', async () => {
    renderCard([t('1', 1), t('2', 2), t('X', 7, false)]);
    fireEvent.click(tid('tables-add'));
    expect(tid('table-name')).toHaveValue('3');
    fireEvent.click(tid('table-save'));
    await waitFor(() => expect(tid('table-chip-3')).toBeInTheDocument());
    expect(insert).toHaveBeenCalledWith(client, [{ tablet_profile_id: 'tab-a', name: '3', sort: 8 }]);
  });

  it('Thêm nhanh: chọn số bàn, xem trước tên nối tiếp, thêm một lần; Hủy thì không ghi', async () => {
    renderCard(Array.from({ length: 12 }, (_, i) => t(String(i + 1), i + 1)));
    fireEvent.click(tid('tables-quick'));
    expect(tid('tables-quick-preview')).toHaveTextContent('bàn · sẽ thêm 13, 14, 15');
    fireEvent.click(tid('tables-quick-cancel'));
    expect(insert).not.toHaveBeenCalled();

    fireEvent.click(tid('tables-quick'));
    fireEvent.click(tid('tables-quick-plus'));
    fireEvent.click(tid('tables-quick-plus'));
    expect(tid('tables-quick-preview')).toHaveTextContent('sẽ thêm 13, 14 … 17');
    fireEvent.click(tid('tables-quick-save'));
    await waitFor(() => expect(tid('table-chip-17')).toBeInTheDocument());
    expect(insert.mock.calls[0][1].map((r) => `${r.name}@${r.sort}`)).toEqual(['13@13', '14@14', '15@15', '16@16', '17@17']);
    expect(tid('settings-card-tables')).toHaveTextContent('17 bàn');
  });

  it('server từ chối (vd. ẩn bàn cuối từ máy khác) ⇒ hiện lỗi, giữ nguyên', async () => {
    save.mockRejectedValueOnce(new Error('Quầy cần ít nhất 1 bàn'));
    renderCard([t('1', 1), t('2', 2)]);
    fireEvent.click(tid('table-chip-1'));
    fireEvent.click(tid('table-hide'));
    await waitFor(() => expect(tid('tables-error')).toHaveTextContent('Quầy cần ít nhất 1 bàn'));
    expect(tid('table-chip-1')).toBeInTheDocument();
  });
});
