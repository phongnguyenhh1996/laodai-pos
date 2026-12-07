// @vitest-environment jsdom
// Thực đơn dạng dòng (docs/plans/menu-dang-dong.md): dòng món có ảnh 44 / icon, nhóm = tag món, chip giá tự sinh;
// không còn tab điểm bán, combo, badge tag.
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import { COMBO_XOI_FULL, TRUNG, XOI_GA, XOI_XEO, product } from '@/domain/fixtures';
import type { SoldOutSet } from '@/domain/catalog';
import type { Tag } from '@/domain/types';
import { productImageSrc } from '@/lib/supabase';
import { CATALOG } from '@/test-utils/tablet';
import { MenuBoard, type SoldOutMarking } from './MenuBoard';

const GA_PATH = `products/${XOI_GA.id}/0a1b2c3d-0000-4000-8000-000000000001.webp`;
const GA_URL = productImageSrc(GA_PATH)!;
const catalog = { ...CATALOG, products: CATALOG.products.map((p) => (p.id === XOI_GA.id ? { ...p, image_path: GA_PATH } : p)) };

const noop = () => {};
function renderBoard(props: { soldOut?: SoldOutSet; qty?: number; catalog?: typeof catalog; marking?: SoldOutMarking; onProduct?: (id: string) => void } = {}) {
  render(
    <MenuBoard
      catalog={props.catalog ?? catalog}
      pointId="xoi-a"
      onProduct={(p) => props.onProduct?.(p.id)}
      soldOut={props.soldOut}
      marking={props.marking}
      cartQty={(id) => (id === XOI_GA.id ? (props.qty ?? 0) : 0)}
      onStepProduct={noop}
    />,
  );
}
const tid = (id: string) => screen.getByTestId(id);
const img = (testId: string) => screen.queryByTestId(`${testId}-image`) as HTMLImageElement | null;
const shownProducts = () => screen.queryAllByTestId(/^menu-product-/).filter((e) => e.tagName === 'BUTTON' && !/-(minus|plus)$/.test(e.dataset.testid!)).map((e) => e.dataset.testid!.replace('menu-product-', ''));

describe('dòng món', () => {
  it('không còn tab điểm bán, combo; tiêu đề "Thực đơn (N món)"', () => {
    renderBoard();
    expect(screen.queryByRole('tab')).toBeNull();
    expect(screen.queryByTestId(`menu-combo-${COMBO_XOI_FULL.id}`)).toBeNull();
    expect(tid('menu-board')).toHaveTextContent('Thực đơn(2 món)');
    expect(tid('menu-panel')).toHaveAttribute('data-point', 'xoi-a');
  });

  it('ảnh món: ẩn khi đang tải, hiện khi tải xong; URL công khai, cho phép CORS để service worker cache', () => {
    renderBoard();
    const ga = img(`menu-product-${XOI_GA.id}`)!;
    expect(ga).toHaveAttribute('src', GA_URL);
    expect(ga).toHaveAttribute('crossorigin', 'anonymous');
    expect(ga).toHaveAttribute('data-state', 'loading');
    expect(ga).toHaveClass('opacity-0');
    fireEvent.load(ga);
    expect(ga).toHaveAttribute('data-state', 'loaded');
    expect(ga).toHaveClass('opacity-100', 'object-cover');
  });

  it('món chưa có ảnh / ảnh lỗi: ô icon', () => {
    renderBoard();
    expect(img(`menu-product-${XOI_XEO.id}`)).toBeNull();
    expect(tid(`menu-product-${XOI_XEO.id}`).querySelector('svg')).toBeInTheDocument();
    fireEvent.error(img(`menu-product-${XOI_GA.id}`)!);
    expect(img(`menu-product-${XOI_GA.id}`)).toBeNull();
  });

  it('ảnh đã tải một lần: dòng dựng lại (vd. đổi đơn) hiện ảnh ngay', () => {
    renderBoard();
    fireEvent.load(img(`menu-product-${XOI_GA.id}`)!);
    cleanup();
    renderBoard();
    expect(img(`menu-product-${XOI_GA.id}`)).toHaveAttribute('data-state', 'loaded');
  });

  it('hết món: nhãn "Hết", giá gạch, ảnh xám, không bấm được', () => {
    renderBoard({ soldOut: { product: (id) => id === XOI_GA.id, topping: () => false, combo: () => false } });
    const id = `menu-product-${XOI_GA.id}`;
    expect(tid(`${id}-soldout`)).toHaveTextContent('Hết');
    expect(tid(`${id}-price`)).toHaveClass('line-through');
    expect(img(id)).toHaveClass('grayscale');
    expect(tid(id)).toBeDisabled();
    expect(tid(id)).toHaveAccessibleName('Xôi gà (hết)');
  });

  it('món trong giỏ: − số + bên phải; thêm lần đầu / bớt về 0 không dựng lại dòng và ảnh', () => {
    const board = (qty: number) => <MenuBoard catalog={catalog} pointId="xoi-a" onProduct={noop} cartQty={(id) => (id === XOI_GA.id ? qty : 0)} onStepProduct={noop} />;
    const { rerender } = render(board(0));
    const id = `menu-product-${XOI_GA.id}`;
    const row = tid(id);
    const photo = img(id)!;
    expect(screen.queryByTestId(`${id}-plus`)).toBeNull();
    rerender(board(2));
    expect(tid(`${id}-qty`)).toHaveTextContent('2');
    expect(tid(`${id}-minus`)).toBeInTheDocument();
    expect(tid(id)).toBe(row);
    expect(img(id)).toBe(photo);
    rerender(board(0));
    expect(screen.queryByTestId(`${id}-plus`)).toBeNull();
    expect(tid(id)).toBe(row);
  });

  it('bấm dòng ⇒ onProduct', () => {
    const picked: string[] = [];
    renderBoard({ onProduct: (id) => picked.push(id) });
    fireEvent.click(tid(`menu-product-${XOI_XEO.id}`));
    expect(picked).toEqual([XOI_XEO.id]);
  });
});

// Nhóm = tag món: "Tất cả" + tag đang hiện còn món, xếp bán chạy; chip giá theo nhóm đang chọn.
describe('nhóm + chip giá', () => {
  const tag = (id: string, name: string, active = true): Tag => ({ id, name, text_color: '#ffffff', bg_color: '#fe4e10', active });
  const XOI = tag('t-xoi', 'Xôi mặn');
  const RE = tag('t-re', 'Rẻ');
  const AN = tag('t-an', 'Đã ẩn', false);
  const RONG = tag('t-rong', 'Không món');
  const XOI_PATE = product({ id: 'xoi-pate', name: 'Xôi pate', price: 15000, sort: 4, tag_ids: ['t-xoi'] });
  const tagged = {
    ...catalog,
    tags: [RE, XOI, AN, RONG],
    products: [
      ...catalog.products.map((p) => (p.id === XOI_GA.id ? { ...p, tag_ids: ['t-xoi', 't-an'] } : p.id === XOI_XEO.id ? { ...p, tag_ids: ['t-xoi', 't-re'] } : p)),
      XOI_PATE,
    ],
    sales: [
      { item_kind: 'product' as const, item_id: XOI_GA.id, qty: 20 },
      { item_kind: 'product' as const, item_id: XOI_XEO.id, qty: 5 },
    ],
  };

  it('chưa có tag nào ⇒ không có cột nhóm', () => {
    renderBoard();
    expect(screen.queryByTestId('menu-groups')).toBeNull();
  });

  it('cột nhóm: Tất cả rồi tag theo bán chạy; không hiện tag ẩn / tag không còn món', () => {
    renderBoard({ catalog: tagged });
    const groups = within(tid('menu-groups')).getAllByRole('button');
    expect(groups.map((b) => b.dataset.testid)).toEqual(['menu-group-all', 'menu-group-t-xoi', 'menu-group-t-re']);
    expect(tid('menu-group-all')).toHaveAttribute('aria-pressed', 'true');
    expect(tid('menu-group-t-xoi')).toHaveTextContent('Xôi mặn(3 món)');
  });

  it('chọn nhóm ⇒ chỉ món gắn tag; chip giá tăng dần, chọn chip lọc tiếp, bấm lại bỏ lọc', () => {
    renderBoard({ catalog: tagged });
    fireEvent.click(tid('menu-group-t-xoi'));
    expect(shownProducts()).toEqual([XOI_GA.id, XOI_XEO.id, XOI_PATE.id]);
    expect(within(tid('menu-prices')).getAllByRole('button').map((b) => b.textContent)).toEqual(['15k', '25k']);
    fireEvent.click(tid('menu-price-15000'));
    expect(tid('menu-price-15000')).toHaveAttribute('aria-pressed', 'true');
    expect(shownProducts()).toEqual([XOI_XEO.id, XOI_PATE.id]);
    expect(tid('menu-list-title')).toHaveTextContent('Xôi mặn · 15k');
    fireEvent.click(tid('menu-price-15000'));
    expect(shownProducts()).toHaveLength(3);
  });

  it('đổi nhóm ⇒ bỏ chọn chip; nhóm chỉ một mức giá ⇒ ẩn hàng chip', () => {
    renderBoard({ catalog: tagged });
    fireEvent.click(tid('menu-price-15000'));
    fireEvent.click(tid('menu-group-t-re'));
    expect(shownProducts()).toEqual([XOI_XEO.id]);
    expect(screen.queryByTestId('menu-prices')).toBeNull();
    fireEvent.click(tid('menu-group-all'));
    expect(tid('menu-price-15000')).toHaveAttribute('aria-pressed', 'false');
    expect(shownProducts()).toHaveLength(3);
  });

  it('báo hết món: dòng topping chỉ ở "Tất cả"', () => {
    const marking: SoldOutMarking = { active: true, onToggleActive: noop, onToggle: noop, pending: null };
    renderBoard({ catalog: tagged, marking });
    expect(tid(`menu-topping-${TRUNG.id}`)).toBeInTheDocument();
    fireEvent.click(tid('menu-group-t-xoi'));
    expect(screen.queryByTestId(`menu-topping-${TRUNG.id}`)).toBeNull();
  });
});
