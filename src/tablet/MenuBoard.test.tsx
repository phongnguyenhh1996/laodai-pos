// @vitest-environment jsdom
// Ảnh món trên thẻ món thực đơn (ADR 0007, plan anh-mon ticket 4): ảnh thay ô icon khi đã tải xong,
// đang tải / lỗi / chưa có ảnh ⇒ ô icon; combo dùng ảnh món gốc; hết món ⇒ ảnh xám.
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import { COMBO_PATE, COMBO_XOI_FULL, XOI_GA, XOI_XEO } from '@/domain/fixtures';
import type { SoldOutSet } from '@/domain/catalog';
import { productImageSrc } from '@/lib/supabase';
import { CATALOG } from '@/test-utils/tablet';
import { MenuBoard } from './MenuBoard';

const GA_PATH = `products/${XOI_GA.id}/0a1b2c3d-0000-4000-8000-000000000001.webp`;
const GA_URL = productImageSrc(GA_PATH)!;
const catalog = { ...CATALOG, products: CATALOG.products.map((p) => (p.id === XOI_GA.id ? { ...p, image_path: GA_PATH } : p)) };

const noop = () => {};
function renderBoard(props: { soldOut?: SoldOutSet; qty?: number; catalog?: typeof catalog } = {}) {
  render(
    <MenuBoard
      catalog={props.catalog ?? catalog}
      pointId="xoi-a"
      onSelectPoint={noop}
      onCombo={noop}
      onProduct={noop}
      soldOut={props.soldOut}
      cartQty={(id) => (id === XOI_GA.id ? (props.qty ?? 0) : 0)}
      onStepProduct={noop}
    />,
  );
}
const img = (testId: string) => screen.queryByTestId(`${testId}-image`) as HTMLImageElement | null;
const tile = (testId: string) => screen.getByTestId(testId);

describe('thẻ món có ảnh', () => {
  it('món có ảnh: ẩn khi đang tải, hiện khi tải xong; URL ảnh công khai, cho phép CORS để service worker cache', () => {
    renderBoard();
    const ga = img(`menu-product-${XOI_GA.id}`)!;
    expect(ga).toHaveAttribute('src', GA_URL);
    expect(ga).toHaveAttribute('crossorigin', 'anonymous');
    expect(ga).toHaveAttribute('data-state', 'loading');
    expect(ga).toHaveClass('opacity-0');
    fireEvent.load(ga);
    expect(ga).toHaveAttribute('data-state', 'loaded');
    expect(ga).toHaveClass('opacity-100', 'object-cover');
    expect(ga).not.toHaveClass('grayscale');
  });

  it('ảnh phủ cả thẻ 4:3: chữ đen khi chưa tải xong, chữ trắng trên nền mờ tối khi ảnh đã hiện', () => {
    renderBoard();
    const id = `menu-product-${XOI_GA.id}`;
    const price = screen.getByTestId(`${id}-price`);
    expect(tile(id)).toHaveClass('aspect-[4/3]');
    expect(price).toHaveClass('text-[#111]');
    fireEvent.load(img(id)!);
    expect(price).toHaveClass('text-white');
    expect(tile(id).querySelector('.bg-gradient-to-b')).toBeInTheDocument();
    // món chưa có ảnh: chữ đen, không có nền mờ
    expect(screen.getByTestId(`menu-product-${XOI_XEO.id}-price`)).toHaveClass('text-[#111]');
    expect(tile(`menu-product-${XOI_XEO.id}`).querySelector('.bg-gradient-to-b')).toBeNull();
  });

  it('món chưa có ảnh: chỉ ô icon', () => {
    renderBoard();
    expect(img(`menu-product-${XOI_XEO.id}`)).toBeNull();
    expect(tile(`menu-product-${XOI_XEO.id}`).querySelector('svg')).toBeInTheDocument();
  });

  it('ảnh tải lỗi: bỏ ảnh, còn ô icon', () => {
    renderBoard();
    fireEvent.error(img(`menu-product-${XOI_GA.id}`)!);
    expect(img(`menu-product-${XOI_GA.id}`)).toBeNull();
    expect(tile(`menu-product-${XOI_GA.id}`).querySelector('svg')).toBeInTheDocument();
  });

  it('combo dùng ảnh món gốc; combo có món gốc không ảnh thì không có ảnh', () => {
    renderBoard();
    expect(COMBO_XOI_FULL.product_id).toBe(XOI_GA.id);
    expect(img(`menu-combo-${COMBO_XOI_FULL.id}`)).toHaveAttribute('src', GA_URL);
    expect(COMBO_PATE.product_id).toBe(XOI_XEO.id);
    expect(img(`menu-combo-${COMBO_PATE.id}`)).toBeNull();
  });

  it('hết món: ảnh xám, thẻ mờ, không bấm được', () => {
    renderBoard({ soldOut: { product: (id) => id === XOI_GA.id, topping: () => false, combo: (c) => c.product_id === XOI_GA.id } });
    const ga = img(`menu-product-${XOI_GA.id}`)!;
    expect(ga).toHaveClass('grayscale');
    expect(tile(`menu-product-${XOI_GA.id}`)).toHaveClass('opacity-60');
    expect(tile(`menu-product-${XOI_GA.id}`)).toBeDisabled();
    expect(img(`menu-combo-${COMBO_XOI_FULL.id}`)).toHaveClass('grayscale');
  });

  it('ảnh đã tải một lần: thẻ dựng lại (vd. đổi đơn) hiện ảnh ngay, không qua ô icon / mờ dần', () => {
    renderBoard();
    const id = `menu-product-${XOI_GA.id}`;
    fireEvent.load(img(id)!);
    cleanup();
    renderBoard();
    expect(img(id)).toHaveAttribute('data-state', 'loaded');
    expect(img(id)).toHaveClass('opacity-100');
    expect(screen.getByTestId(`${id}-price`)).toHaveClass('text-white');
    // combo dùng cùng ảnh món gốc ⇒ cũng có ngay
    expect(img(`menu-combo-${COMBO_XOI_FULL.id}`)).toHaveAttribute('data-state', 'loaded');
  });

  it('thêm món vào giỏ lần đầu / bớt về 0: thẻ và ảnh giữ nguyên, không dựng lại', () => {
    const props = (qty: number) => (
      <MenuBoard catalog={catalog} pointId="xoi-a" onSelectPoint={noop} onCombo={noop} onProduct={noop} cartQty={(id) => (id === XOI_GA.id ? qty : 0)} onStepProduct={noop} />
    );
    const { rerender } = render(props(0));
    const id = `menu-product-${XOI_GA.id}`;
    const card = tile(id);
    const photo = img(id)!;
    fireEvent.load(photo);
    rerender(props(1));
    expect(screen.getByTestId(`${id}-plus`)).toBeInTheDocument();
    expect(tile(id)).toBe(card);
    expect(img(id)).toBe(photo);
    rerender(props(0));
    expect(screen.queryByTestId(`${id}-plus`)).toBeNull();
    expect(tile(id)).toBe(card);
    expect(img(id)).toBe(photo);
  });

  it('món đang trong giỏ: ảnh vẫn hiện dưới cụm − số +', () => {
    renderBoard({ qty: 2 });
    expect(img(`menu-product-${XOI_GA.id}`)).toHaveAttribute('src', GA_URL);
    expect(screen.getByTestId(`menu-product-${XOI_GA.id}-plus`)).toBeInTheDocument();
    expect(screen.getByTestId(`menu-product-${XOI_GA.id}-qty`)).toHaveTextContent('2');
  });
});

// Tag món (docs/plans/tag-mon.md): thẻ không còn hiện tên điểm bán / "Combo"; món / combo có tag ⇒ badge đúng chữ + màu chủ chọn.
describe('tag món trên thẻ', () => {
  const HOT = { id: 't-hot', name: 'Bán chạy', text_color: '#ffffff', bg_color: '#dc2626', active: true };
  const HIDDEN = { id: 't-old', name: 'Cũ', text_color: '#111111', bg_color: '#ffffff', active: false };
  const tagged = {
    ...catalog,
    tags: [HOT, HIDDEN],
    products: catalog.products.map((p) => (p.id === XOI_GA.id ? { ...p, tag_id: HOT.id } : p.id === XOI_XEO.id ? { ...p, tag_id: HIDDEN.id } : p)),
    combos: catalog.combos.map((c) => (c.id === COMBO_XOI_FULL.id ? { ...c, tag_id: HOT.id } : c)),
  };

  it('món / combo có tag ⇒ badge với màu chữ + màu nền đã chọn', () => {
    renderBoard({ catalog: tagged });
    for (const id of [`menu-product-${XOI_GA.id}`, `menu-combo-${COMBO_XOI_FULL.id}`]) {
      const badge = screen.getByTestId(`${id}-tag`);
      expect(badge).toHaveTextContent('Bán chạy');
      expect(badge).toHaveStyle({ color: 'rgb(255, 255, 255)', backgroundColor: 'rgb(220, 38, 38)' });
    }
  });

  it('không tag hoặc tag đã ẩn ⇒ không badge; không còn tên điểm bán hay chữ "Combo"', () => {
    renderBoard({ catalog: tagged });
    expect(screen.queryByTestId(`menu-product-${XOI_XEO.id}-tag`)).toBeNull();
    expect(within(screen.getByTestId('menu-panel')).queryByText('Xôi A')).toBeNull();
  });

  it('combo không tag ⇒ không badge (bỏ badge "Combo" cố định)', () => {
    renderBoard();
    expect(screen.queryByTestId(`menu-combo-${COMBO_XOI_FULL.id}-tag`)).toBeNull();
    expect(within(screen.getByTestId(`menu-combo-${COMBO_XOI_FULL.id}`)).queryByText('Combo')).toBeNull();
  });

  it('hết món ⇒ badge "Hết" thay tag', () => {
    renderBoard({ catalog: tagged, soldOut: { product: (id) => id === XOI_GA.id, topping: () => false, combo: () => false } });
    expect(screen.getByTestId(`menu-product-${XOI_GA.id}-soldout`)).toBeInTheDocument();
    expect(screen.queryByTestId(`menu-product-${XOI_GA.id}-tag`)).toBeNull();
  });
});
