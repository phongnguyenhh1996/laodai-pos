// @vitest-environment jsdom
// Ảnh món trên thẻ món thực đơn (ADR 0007, plan anh-mon ticket 4): ảnh thay ô icon khi đã tải xong,
// đang tải / lỗi / chưa có ảnh ⇒ ô icon; combo dùng ảnh món gốc; hết món ⇒ ảnh xám.
import { fireEvent, render, screen } from '@testing-library/react';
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
function renderBoard(props: { soldOut?: SoldOutSet; qty?: number } = {}) {
  render(
    <MenuBoard
      catalog={catalog}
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
    expect(tile(`menu-combo-${COMBO_XOI_FULL.id}`)).toHaveTextContent('Combo');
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

  it('món đang trong giỏ: ảnh vẫn hiện dưới cụm − số +', () => {
    renderBoard({ qty: 2 });
    expect(img(`menu-product-${XOI_GA.id}`)).toHaveAttribute('src', GA_URL);
    expect(screen.getByTestId(`menu-product-${XOI_GA.id}-plus`)).toBeInTheDocument();
    expect(screen.getByTestId(`menu-product-${XOI_GA.id}-qty`)).toHaveTextContent('2');
  });
});
