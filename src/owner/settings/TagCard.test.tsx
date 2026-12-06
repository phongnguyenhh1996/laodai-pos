// @vitest-environment jsdom
// Thẻ "Tag" ở form món / combo (docs/plans/tag-mon.md): chọn tag đã lưu, gõ tag mới + chọn màu, bỏ tag, ẩn tag.
import { useState } from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import { PRODUCTS } from '@/domain/fixtures';
import type { Tag } from '@/domain/types';
import type { OwnerCatalog } from './api';
import { TagCard, initialTagValue, type TagFormValue } from './TagCard';

const HOT: Tag = { id: 't-hot', name: 'Bán chạy', text_color: '#ffffff', bg_color: '#fe4e10', active: true };
const OLD: Tag = { id: 't-old', name: 'Cũ', text_color: '#111111', bg_color: '#ffffff', active: false };
const cat: OwnerCatalog = {
  menus: [], points: [], toppings: [], staff: [], staffDetails: [], profiles: [],
  products: PRODUCTS.map((p, i) => ({ ...p, tag_id: i < 2 ? HOT.id : null })),
  combos: [],
  tags: [HOT, OLD],
};

let last: TagFormValue;
function Harness({ tagId = null }: { tagId?: string | null }) {
  const [v, setV] = useState(() => initialTagValue(tagId, cat));
  return (
    <TagCard
      cat={cat}
      value={v}
      onChange={(x) => {
        last = x;
        setV(x);
      }}
      disabled={false}
    />
  );
}

describe('TagCard', () => {
  it('món chưa có tag: "Không có tag", chỉ gợi ý tag đang dùng (bỏ tag đã ẩn)', () => {
    render(<Harness />);
    expect(screen.getByTestId('tag-preview-none')).toHaveTextContent('Không có tag');
    expect(screen.getByTestId('tag-saved-t-hot')).toHaveTextContent('Bán chạy');
    expect(screen.queryByTestId('tag-saved-t-old')).toBeNull();
    expect(screen.queryByTestId('tag-text')).toBeNull();
  });

  it('bấm tag đã lưu ⇒ gắn tag đó với màu của nó; bấm lại ⇒ bỏ', () => {
    render(<Harness />);
    fireEvent.click(screen.getByTestId('tag-saved-t-hot'));
    expect(last).toEqual({ name: 'Bán chạy', text_color: '#ffffff', bg_color: '#fe4e10', hide: false });
    expect(screen.getByTestId('tag-preview')).toHaveTextContent('Bán chạy');
    expect(screen.getByTestId('tag-saved-t-hot')).toHaveAttribute('aria-pressed', 'true');
    fireEvent.click(screen.getByTestId('tag-saved-t-hot'));
    expect(last.name).toBe('');
  });

  it('gõ tên mới + chọn màu chữ / màu nền ⇒ xem trước, báo sẽ lưu tag mới', () => {
    render(<Harness />);
    fireEvent.change(screen.getByTestId('field-tag_name'), { target: { value: 'Cay' } });
    fireEvent.click(screen.getByTestId('tag-text-111111'));
    fireEvent.click(screen.getByTestId('tag-bg-fee2e2'));
    expect(last).toEqual({ name: 'Cay', text_color: '#111111', bg_color: '#fee2e2', hide: false });
    expect(screen.getByTestId('tag-preview')).toHaveStyle({ color: 'rgb(17, 17, 17)', backgroundColor: 'rgb(254, 226, 226)' });
    expect(screen.getByTestId('tag-note')).toHaveTextContent('Tag mới sẽ được lưu lại');
    expect(screen.getByTestId('field-tag_name')).toHaveAttribute('maxLength', '16');
  });

  it('đổi màu tag đã lưu ⇒ báo đổi cho mọi món đang gắn', () => {
    render(<Harness tagId="t-hot" />);
    expect(screen.getByTestId('tag-preview')).toHaveTextContent('Bán chạy');
    fireEvent.click(screen.getByTestId('tag-bg-16a34a'));
    expect(screen.getByTestId('tag-note')).toHaveTextContent('Đổi tag này sẽ đổi cho cả 2 món / combo đang gắn');
  });

  it('"Bỏ tag" xoá tên', () => {
    render(<Harness tagId="t-hot" />);
    fireEvent.click(screen.getByTestId('tag-clear'));
    expect(last.name).toBe('');
    expect(screen.getByTestId('tag-preview-none')).toBeInTheDocument();
  });

  it('ẩn tag: hỏi xác nhận (kèm số món đang gắn), đồng ý ⇒ đánh dấu ẩn đến khi bấm Lưu', () => {
    const confirm = vi.spyOn(window, 'confirm').mockReturnValueOnce(false).mockReturnValueOnce(true);
    render(<Harness tagId="t-hot" />);
    fireEvent.click(screen.getByTestId('tag-hide'));
    expect(confirm).toHaveBeenLastCalledWith(expect.stringContaining('2 món / combo'));
    expect(screen.queryByTestId('tag-note')).toBeNull();
    fireEvent.click(screen.getByTestId('tag-hide'));
    expect(last.hide).toBe(true);
    expect(screen.getByTestId('tag-note')).toHaveTextContent('Bấm Lưu để ẩn tag “Bán chạy”');
    expect(screen.getByTestId('tag-preview-none')).toBeInTheDocument();
    confirm.mockRestore();
  });

  it('gõ lại tên tag đã ẩn ⇒ báo sẽ dùng lại', () => {
    render(<Harness />);
    fireEvent.change(screen.getByTestId('field-tag_name'), { target: { value: 'cũ' } });
    expect(screen.getByTestId('tag-note')).toHaveTextContent('Tag này đã ẩn');
  });
});
