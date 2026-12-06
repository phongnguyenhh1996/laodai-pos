// @vitest-environment jsdom
import { useState } from 'react';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import { IMAGE_MAX_INPUT_BYTES, IMAGE_UNREADABLE, ImageError } from '@/domain/imageCrop';
import { ProductImageCard } from './ProductImageCard';
import type { ImageDraft } from './productImage';

// Canvas / giải mã ảnh không có trong jsdom: thay phần đụng trình duyệt.
const loadImage = vi.fn();
const renderCrop = vi.fn();
vi.mock('./imageFile', () => ({
  loadImage: (f: Blob) => loadImage(f),
  renderCrop: (...a: unknown[]) => renderCrop(...a),
}));

// jsdom không có PointerEvent ⇒ fireEvent.pointer* mất clientX / clientY.
class FakePointerEvent extends MouseEvent {
  pointerId: number;
  constructor(type: string, init: PointerEventInit = {}) {
    super(type, init);
    this.pointerId = init.pointerId ?? 0;
  }
}
window.PointerEvent ??= FakePointerEvent as unknown as typeof PointerEvent;

const loaded = { img: {}, url: 'blob:goc', width: 1000, height: 1000, release: vi.fn() };
const cropped = new Blob(['webp'], { type: 'image/webp' });

beforeEach(() => {
  loadImage.mockReset().mockResolvedValue(loaded);
  renderCrop.mockReset().mockResolvedValue(cropped);
  URL.createObjectURL = vi.fn(() => 'blob:moi');
  URL.revokeObjectURL = vi.fn();
});

function Harness({ current = null, uploading = false, uploadFailed = false, onDraft }: { current?: string | null; uploading?: boolean; uploadFailed?: boolean; onDraft?: (d: ImageDraft) => void }) {
  const [draft, setDraft] = useState<ImageDraft>({ kind: 'keep' });
  return (
    <ProductImageCard
      currentUrl={current}
      draft={draft}
      onDraft={(d) => {
        setDraft(d);
        onDraft?.(d);
      }}
      uploading={uploading}
      uploadFailed={uploadFailed}
      disabled={false}
    />
  );
}

const pick = (file: File) => act(async () => void fireEvent.change(screen.getByTestId('image-file'), { target: { files: [file] } }));
const photo = () => new File(['jpg'], 'mon.jpg', { type: 'image/jpeg' });

describe('ProductImageCard', () => {
  it('chưa có ảnh: ô trống + một nút "Chụp / chọn ảnh", không có "Gỡ ảnh"', () => {
    render(<Harness />);
    expect(screen.getByTestId('image-empty')).toHaveTextContent('Chưa có ảnh');
    expect(screen.getByTestId('image-choose')).toHaveTextContent('Chụp / chọn ảnh');
    expect(screen.queryByTestId('image-remove')).toBeNull();
    expect(screen.getByTestId('image-file')).toHaveAttribute('accept', 'image/*');
  });

  it('đã có ảnh: xem trước + "Đổi ảnh" / "Gỡ ảnh"', () => {
    render(<Harness current="https://x/a.webp" />);
    expect(screen.getByTestId('image-preview')).toHaveAttribute('src', 'https://x/a.webp');
    expect(screen.getByTestId('image-choose')).toHaveTextContent('Đổi ảnh');
    expect(screen.getByTestId('image-remove')).toBeInTheDocument();
    expect(screen.queryByTestId('image-pending')).toBeNull();
  });

  it('chọn ảnh → bước căn 2:1 → Xong ⇒ ảnh mới chưa lưu, xem trước bằng ảnh đã cắt', async () => {
    const drafts: ImageDraft[] = [];
    render(<Harness onDraft={(d) => drafts.push(d)} />);
    await pick(photo());
    expect(screen.getByTestId('image-crop')).toHaveTextContent('Căn ảnh món');
    await act(async () => void fireEvent.click(screen.getByTestId('image-crop-done')));
    expect(renderCrop).toHaveBeenCalledWith(loaded, 0.5, 0.5);
    expect(screen.queryByTestId('image-crop')).toBeNull();
    expect(drafts).toEqual([{ kind: 'new', blob: cropped, url: 'blob:moi' }]);
    expect(screen.getByTestId('image-preview')).toHaveAttribute('src', 'blob:moi');
    expect(screen.getByTestId('image-pending')).toHaveTextContent('Chưa lưu');
  });

  it('kéo ảnh trong khung ⇒ cắt đúng chỗ đã căn', async () => {
    loadImage.mockResolvedValue({ ...loaded, width: 1000, height: 2000 }); // ảnh dọc: dư chiều cao
    render(<Harness />);
    await pick(photo());
    const stage = screen.getByTestId('image-crop').querySelector('.touch-none')!;
    const frame = stage.firstElementChild as HTMLElement;
    frame.getBoundingClientRect = () => ({ width: 400 }) as DOMRect;
    // khung 400×200, ảnh 400×800 ⇒ thừa 600px dọc; kéo lên 150px ⇒ nhìn xuống 0.25
    fireEvent.pointerDown(stage, { clientX: 100, clientY: 300, pointerId: 1 });
    fireEvent.pointerMove(stage, { clientX: 100, clientY: 150, pointerId: 1 });
    fireEvent.pointerUp(stage, { pointerId: 1 });
    await act(async () => void fireEvent.click(screen.getByTestId('image-crop-done')));
    expect(renderCrop).toHaveBeenCalledWith(expect.anything(), 0.5, 0.75);
  });

  it('Hủy ở bước căn ⇒ không đổi gì', async () => {
    const onDraft = vi.fn();
    render(<Harness onDraft={onDraft} />);
    await pick(photo());
    fireEvent.click(screen.getByTestId('image-crop-cancel'));
    expect(screen.queryByTestId('image-crop')).toBeNull();
    expect(onDraft).not.toHaveBeenCalled();
    expect(screen.getByTestId('image-empty')).toBeInTheDocument();
  });

  it('ảnh > 15 MB ⇒ báo lỗi, không mở bước căn', async () => {
    render(<Harness />);
    const big = new File(['x'], 'to.jpg', { type: 'image/jpeg' });
    Object.defineProperty(big, 'size', { value: IMAGE_MAX_INPUT_BYTES + 1 });
    await pick(big);
    expect(screen.getByTestId('image-pick-error')).toHaveTextContent(IMAGE_UNREADABLE);
    expect(loadImage).not.toHaveBeenCalled();
    expect(screen.queryByTestId('image-crop')).toBeNull();
  });

  it('máy không đọc được ảnh ⇒ báo lỗi', async () => {
    loadImage.mockRejectedValue(new ImageError(IMAGE_UNREADABLE));
    render(<Harness />);
    await pick(photo());
    expect(screen.getByTestId('image-pick-error')).toHaveTextContent('không đọc được');
    expect(screen.queryByTestId('image-crop')).toBeNull();
  });

  it('nén không đủ nhỏ ⇒ báo ngay ở bước căn, chọn lại được', async () => {
    renderCrop.mockRejectedValue(new ImageError('Ảnh vẫn quá nặng sau khi nén. Chọn ảnh khác.'));
    render(<Harness />);
    await pick(photo());
    await act(async () => void fireEvent.click(screen.getByTestId('image-crop-done')));
    expect(screen.getByTestId('image-crop-error')).toHaveTextContent('quá nặng');
    expect(screen.getByTestId('image-crop-done')).toBeEnabled();
  });

  it('gỡ ảnh đang có ⇒ ô trống, "Chưa lưu"', () => {
    const onDraft = vi.fn();
    render(<Harness current="https://x/a.webp" onDraft={onDraft} />);
    fireEvent.click(screen.getByTestId('image-remove'));
    expect(onDraft).toHaveBeenCalledWith({ kind: 'remove' });
    expect(screen.getByTestId('image-empty')).toBeInTheDocument();
    expect(screen.getByTestId('image-pending')).toBeInTheDocument();
  });

  it('gỡ ảnh vừa chọn (món chưa có ảnh) ⇒ về như cũ, không phải "gỡ"', async () => {
    const drafts: ImageDraft[] = [];
    render(<Harness onDraft={(d) => drafts.push(d)} />);
    await pick(photo());
    await act(async () => void fireEvent.click(screen.getByTestId('image-crop-done')));
    fireEvent.click(screen.getByTestId('image-remove'));
    expect(drafts[1]).toEqual({ kind: 'keep' });
    expect(screen.queryByTestId('image-pending')).toBeNull();
  });

  it('đang tải lên ⇒ lớp phủ, khóa nút; tải lỗi ⇒ "Không tải được ảnh, thử lại"', () => {
    const { rerender } = render(<Harness current="https://x/a.webp" uploading />);
    expect(screen.getByTestId('image-uploading')).toHaveTextContent('Đang tải ảnh lên');
    expect(screen.getByTestId('image-choose')).toBeDisabled();
    expect(screen.getByTestId('image-remove')).toBeDisabled();
    rerender(<Harness current="https://x/a.webp" uploadFailed />);
    expect(screen.getByTestId('image-upload-error')).toHaveTextContent('Không tải được ảnh, thử lại');
  });

  it('ảnh đang lưu tải lỗi ⇒ hiện ô trống thay ảnh vỡ', async () => {
    render(<Harness current="https://x/hong.webp" />);
    fireEvent.error(screen.getByTestId('image-preview'));
    await waitFor(() => expect(screen.getByTestId('image-empty')).toBeInTheDocument());
    expect(screen.getByTestId('image-remove')).toBeInTheDocument(); // vẫn gỡ được đường dẫn hỏng
  });
});
