// @vitest-environment jsdom
// Thẻ "Tag" ở form món (SPEC 4.11, Figma MDO1–MDO3): chọn nhiều tag đã lưu, gõ tag mới rồi Thêm, bỏ từng tag, ẩn tag.
import { useState } from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import { PRODUCTS } from '@/domain/fixtures';
import type { TagsDraft } from '@/domain/tags';
import type { Tag } from '@/domain/types';
import type { OwnerCatalog } from './api';
import { TagCard, initialTagValue } from './TagCard';

const tag = (id: string, name: string, active = true): Tag => ({ id, name, text_color: '#ffffff', bg_color: '#fe4e10', active });
const CM = tag('t-cm', 'Chiên mắm');
const XOI = tag('t-xoi', 'Xôi');
const OLD = tag('t-old', 'Cũ', false);
const cat: OwnerCatalog = {
  menus: [], toppings: [], staff: [], staffDetails: [], profiles: [], tables: [],
  products: PRODUCTS.map((p, i) => ({ ...p, tag_ids: i < 2 ? [CM.id] : [] })),
  combos: [],
  tags: [XOI, CM, OLD],
};

let last: TagsDraft;
function Harness({ tagIds = [] }: { tagIds?: string[] }) {
  const [v, setV] = useState(() => initialTagValue(tagIds, cat));
  return (
    <form onSubmit={() => (last = { ...last, names: ['SUBMITTED'] })}>
      <TagCard
        cat={cat}
        value={v}
        onChange={(x) => {
          last = x;
          setV(x);
        }}
        disabled={false}
      />
    </form>
  );
}

const pressed = (id: string) => screen.getByTestId(id).getAttribute('aria-pressed');

describe('TagCard', () => {
  it('chỉ gợi ý tag đang dùng (bỏ tag ẩn), xếp theo tên; món đang gắn tag nào thì chip đó được chọn; không còn bảng màu', () => {
    render(<Harness tagIds={[XOI.id, OLD.id]} />);
    expect(screen.getByTestId('tag-saved').textContent).toBe('Chiên mắmXôi');
    expect(screen.queryByTestId('tag-saved-t-old')).toBeNull();
    expect(pressed('tag-saved-t-xoi')).toBe('true');
    expect(pressed('tag-saved-t-cm')).toBe('false');
    expect(screen.queryByTestId('tag-text')).toBeNull();
    expect(screen.queryByTestId('tag-bg')).toBeNull();
  });

  it('bấm chip ⇒ chọn thêm (nhiều tag); bấm lại ⇒ bỏ', () => {
    render(<Harness tagIds={[XOI.id]} />);
    fireEvent.click(screen.getByTestId('tag-saved-t-cm'));
    expect(last.names).toEqual(['Xôi', 'Chiên mắm']);
    fireEvent.click(screen.getByTestId('tag-saved-t-xoi'));
    expect(last.names).toEqual(['Chiên mắm']);
    expect(pressed('tag-saved-t-xoi')).toBe('false');
  });

  it('gõ tên mới + Enter ⇒ thành chip "mới" đã chọn, không gửi form; báo sẽ lưu tag mới', () => {
    render(<Harness />);
    const input = screen.getByTestId('field-tag_name');
    expect(input).toHaveAttribute('maxLength', '16');
    expect(screen.getByTestId('tag-add')).toBeDisabled();
    fireEvent.change(input, { target: { value: '  Món   thêm ' } });
    expect(screen.getByTestId('tag-note')).toHaveTextContent('Bấm Thêm (hoặc Enter)');
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(last).toEqual({ names: ['Món thêm'], input: '', hideIds: [] });
    expect(screen.getByTestId('tag-new-Món thêm')).toHaveTextContent('Món thêmmới');
    expect(screen.getByTestId('tag-note')).toHaveTextContent('Tag mới được lưu lại');
    fireEvent.click(screen.getByTestId('tag-new-Món thêm'));
    expect(last.names).toEqual([]);
    expect(screen.queryByTestId('tag-new-Món thêm')).toBeNull();
  });

  it('gõ trùng tên tag đã lưu (khác hoa thường) rồi bấm Thêm ⇒ chọn chip đó, không thêm chip mới', () => {
    render(<Harness />);
    fireEvent.change(screen.getByTestId('field-tag_name'), { target: { value: 'chiên MẮM' } });
    fireEvent.click(screen.getByTestId('tag-add'));
    expect(last.names).toEqual(['Chiên mắm']);
    expect(pressed('tag-saved-t-cm')).toBe('true');
  });

  it('gõ lại tên tag đã ẩn ⇒ chip được chọn, báo sẽ hiện lại khi Lưu', () => {
    render(<Harness />);
    fireEvent.change(screen.getByTestId('field-tag_name'), { target: { value: 'cũ' } });
    fireEvent.click(screen.getByTestId('tag-add'));
    expect(screen.getByTestId('tag-new-Cũ')).not.toHaveTextContent('mới');
    expect(screen.getByTestId('tag-note')).toHaveTextContent('Tag đã ẩn sẽ hiện lại');
  });

  it('ẩn tag: chế độ ẩn, bấm chip ⇒ hỏi xác nhận (kèm số món đang gắn), đồng ý ⇒ chip biến mất, ghi khi Lưu; Xong ⇒ về chọn tag', () => {
    const confirm = vi.spyOn(window, 'confirm').mockReturnValueOnce(false).mockReturnValueOnce(true);
    render(<Harness tagIds={[CM.id]} />);
    fireEvent.click(screen.getByTestId('tag-hide'));
    expect(screen.getByTestId('tag-hide-hint')).toBeInTheDocument();
    expect(screen.queryByTestId('field-tag_name')).toBeNull();
    fireEvent.click(screen.getByTestId('tag-saved-t-cm'));
    expect(confirm).toHaveBeenLastCalledWith(expect.stringContaining('2 món đang gắn'));
    expect(screen.getByTestId('tag-saved-t-cm')).toBeInTheDocument();
    fireEvent.click(screen.getByTestId('tag-saved-t-cm'));
    expect(last).toEqual({ names: [], input: '', hideIds: [CM.id] });
    expect(screen.queryByTestId('tag-saved-t-cm')).toBeNull();
    fireEvent.click(screen.getByTestId('tag-hide-done'));
    expect(screen.getByTestId('tag-hide-note')).toHaveTextContent('Bấm Lưu để ẩn: “Chiên mắm”');
    confirm.mockRestore();
  });

  it('gõ lại tên tag vừa đánh dấu ẩn ⇒ bỏ ẩn', () => {
    vi.spyOn(window, 'confirm').mockReturnValueOnce(true);
    render(<Harness />);
    fireEvent.click(screen.getByTestId('tag-hide'));
    fireEvent.click(screen.getByTestId('tag-saved-t-xoi'));
    fireEvent.click(screen.getByTestId('tag-hide-done'));
    fireEvent.change(screen.getByTestId('field-tag_name'), { target: { value: 'xôi' } });
    fireEvent.click(screen.getByTestId('tag-add'));
    expect(last).toEqual({ names: ['Xôi'], input: '', hideIds: [] });
    expect(pressed('tag-saved-t-xoi')).toBe('true');
  });
});
