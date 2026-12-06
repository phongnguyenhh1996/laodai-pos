import { useState, type ReactNode } from 'react';
import { Ban, Check, Minus, Plus, Store } from 'lucide-react';
import { AreaTitle, Badge, ItemThumb } from '@/app/kit';
import { useIsTablet } from '@/app/useMediaQuery';
import { isImageLoaded, markImageLoaded } from '@/app/loadedImages';
import { menuBoard, tabletPoints, type SoldOutSet } from '@/domain/catalog';
import { formatVnd } from '@/domain/money';
import { visibleTag } from '@/domain/tags';
import type { Combo, Point, Product, Tag, Topping } from '@/domain/types';
import type { Catalog } from '@/pos';
import { productImageSrc } from '@/lib/supabase';

/**
 * Tab điểm bán + lưới combo / món của điểm đang chọn, dựng từ danh mục đã đồng bộ về máy (mục 4.2).
 * Chỉ có điểm bán thuộc hồ sơ tablet. Topping chọn qua bảng chọn sau khi bấm món.
 *
 * Hết món (mục 4.8): món / combo đang hết bị làm mờ, không bấm được. Nút "Báo hết món" bật chế độ đánh dấu:
 * bấm món / topping để báo hết hoặc bán lại (theo điểm bán đang chọn, chỉ trong hôm nay).
 */
const NOTHING_SOLD_OUT: SoldOutSet = { product: () => false, topping: () => false, combo: () => false };

/** Đánh dấu hết món: có ⇒ hiện nút "Báo hết món". */
export interface SoldOutMarking {
  active: boolean;
  onToggleActive: () => void;
  /** Bấm món / topping trong chế độ đánh dấu: `sold_out` là trạng thái MỚI muốn đặt. */
  onToggle: (kind: 'product' | 'topping', id: string, sold_out: boolean) => void;
  /** Khóa `kind:id` đang gửi lên server. */
  pending: string | null;
}

export function MenuBoard({
  catalog,
  pointId,
  onSelectPoint,
  canSelectPoint = () => true,
  onCombo,
  onProduct,
  soldOut = NOTHING_SOLD_OUT,
  marking,
  cartQty = () => 0,
  onStepProduct,
}: {
  catalog: Catalog;
  pointId: string;
  onSelectPoint: (p: Point) => void;
  canSelectPoint?: (p: Point) => boolean;
  onCombo: (c: Combo) => void;
  onProduct: (p: Product) => void;
  soldOut?: SoldOutSet;
  marking?: SoldOutMarking;
  /** Số phần của món đang có trong giỏ (thẻ món hiện − số +). */
  cartQty?: (productId: string) => number;
  /** −/+ trên thẻ món đã có trong giỏ (Figma SL1 / SLP1). Không có ⇒ chỉ hiện chấm số lượng. */
  onStepProduct?: (p: Product, delta: 1 | -1) => void;
}) {
  const isPhone = !useIsTablet();
  const points = tabletPoints(catalog.profile, catalog.points);
  const point = points.find((p) => p.id === pointId);

  if (points.length === 0) {
    return (
      <p data-testid="menu-no-points" className="text-ink-subtle">
        Quầy này chưa có điểm bán nào. Nhờ chủ chọn điểm bán trong Cài đặt.
      </p>
    );
  }

  const board = point ? menuBoard(point.menu_id, catalog.products, catalog.toppings, catalog.combos, catalog.sales) : null;
  /** Số món + combo của mỗi điểm bán (dòng phụ trên thẻ điểm bán). */
  const count = (p: Point) => {
    const b = menuBoard(p.menu_id, catalog.products, catalog.toppings, catalog.combos);
    return b.products.length + b.combos.length;
  };

  /** Nút "Báo hết món" (Figma BH1: chip trắng viền xám cao 34); đang đánh dấu ⇒ nút cam "Xong". */
  const markingToggle = marking && (
    <button
      type="button"
      onClick={marking.onToggleActive}
      aria-pressed={marking.active}
      data-testid="soldout-toggle"
      className={`inline-flex h-[34px] shrink-0 items-center gap-1.5 rounded-xl px-[13px] text-[13px] font-semibold leading-4 transition-colors duration-fast ${
        marking.active ? 'bg-brand text-white hover:bg-brand-strong' : 'border border-line bg-white text-[#111] hover:bg-[#f8f8f8]'
      }`}
    >
      {marking.active ? <Check aria-hidden className="h-4 w-4" /> : <Ban aria-hidden className="h-4 w-4" />}
      {marking.active ? 'Xong' : 'Báo hết món'}
    </button>
  );
  /** Điện thoại: nút nằm ở tiêu đề nhóm đầu tiên (Combo, hoặc Món khi không có combo / đang đánh dấu). */
  const showCombos = !!board && board.combos.length > 0 && !marking?.active;
  const phoneAction = (first: boolean) => (isPhone && first ? markingToggle : null);
  /** Combo dùng ảnh món gốc (ADR 0007). */
  const tagOf = (tagId: string | null | undefined) => visibleTag(tagId, catalog.tags);
  const imageOf = (productId: string) => productImageSrc(catalog.products.find((p) => p.id === productId)?.image_path);

  return (
    <section data-testid="menu-board" className="flex flex-col gap-3">
      {!isPhone && <AreaTitle title="Thực đơn" count={`${point ? count(point) : 0} món`} right={board && point ? markingToggle : null} />}

      <div role="tablist" className="flex gap-2.5 overflow-x-auto">
        {points.map((p) => {
          const on = p.id === pointId;
          return (
            <button
              key={p.id}
              type="button"
              role="tab"
              aria-selected={on}
              disabled={!on && !canSelectPoint(p)}
              onClick={() => onSelectPoint(p)}
              data-testid={`point-tab-${p.id}`}
              className="flex min-w-0 shrink-0 items-center gap-2.5 rounded-xl border border-line bg-white py-2 pl-2 pr-4 text-left transition-colors duration-fast hover:border-line-strong disabled:cursor-not-allowed disabled:opacity-40 aria-selected:border-brand aria-selected:bg-[#ffeee7]"
            >
              <span aria-hidden className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-full ${on ? 'bg-brand text-white' : 'bg-[#f1f1f1] text-[#6d6d6d]'}`}>
                <Store className="h-[18px] w-[18px]" />
              </span>
              <span className="flex min-w-0 flex-col gap-px">
                <span className={`truncate text-sm font-semibold leading-[18px] ${on ? 'text-[#c2380a]' : 'text-[#111]'}`}>{p.name}</span>
                <span className={`num text-xs leading-[15px] ${on ? 'text-[#c2380a]' : 'text-[#888]'}`}>{count(p)} món</span>
              </span>
            </button>
          );
        })}
      </div>

      {board && point && marking?.active && (
        <p data-testid="soldout-banner" role="status" className="flex items-center gap-2 rounded-xl border border-warning-line bg-warning-soft px-3 py-2.5 text-sm font-medium text-warning-strong">
          <Ban aria-hidden className="h-[18px] w-[18px] shrink-0" />
          <span>
            Bấm món / topping để báo <b>hết</b> hoặc <b>bán lại</b> ở {point.name} (hôm nay)
          </span>
        </p>
      )}

      {board && point && (
        <div role="tabpanel" data-testid="menu-panel" data-point={point.id} className="flex flex-col gap-3">
          {showCombos && (
            <Grid title="Combo" count={board.combos.length} action={phoneAction(true)}>
              {board.combos.map(({ combo, price }) => (
                <Tile
                  key={combo.id}
                  testId={`menu-combo-${combo.id}`}
                  name={combo.name}
                  tag={tagOf(combo.tag_id)}
                  price={price}
                  image={imageOf(combo.product_id)}
                  onClick={() => onCombo(combo)}
                  combo
                  soldOut={soldOut.combo(combo)}
                />
              ))}
            </Grid>
          )}
          <Grid title="Món" count={board.products.length} action={phoneAction(!showCombos)}>
            {board.products.map((p) => (
              <Tile
                key={p.id}
                testId={`menu-product-${p.id}`}
                name={p.name}
                tag={tagOf(p.tag_id)}
                price={p.price}
                image={productImageSrc(p.image_path)}
                qty={marking?.active ? 0 : cartQty(p.id)}
                soldOut={soldOut.product(p.id)}
                marking={marking?.active}
                pending={marking?.pending === `product:${p.id}`}
                onClick={() => (marking?.active ? marking.onToggle('product', p.id, !soldOut.product(p.id)) : onProduct(p))}
                onStep={onStepProduct && ((delta) => onStepProduct(p, delta))}
              />
            ))}
          </Grid>
          {marking?.active && board.toppings.length > 0 && (
            <Grid title="Topping" count={board.toppings.length}>
              {board.toppings.map((t: Topping) => (
                <Tile
                  key={t.id}
                  testId={`menu-topping-${t.id}`}
                  name={t.name}
                  price={t.price}
                  soldOut={soldOut.topping(t.id)}
                  marking
                  pending={marking.pending === `topping:${t.id}`}
                  onClick={() => marking.onToggle('topping', t.id, !soldOut.topping(t.id))}
                />
              ))}
            </Grid>
          )}
        </div>
      )}
    </section>
  );
}

/** Nhóm món: tiêu đề "Combo (2)" (+ nút bên phải), lưới 2 cột (điện thoại, khe 10 × 12) / 3 cột (tablet lg, khe 12). */
function Grid({ title, count, action, children }: { title: string; count: number; action?: ReactNode; children: ReactNode }) {
  return (
    <div className="flex flex-col gap-3">
      <AreaTitle small title={title} count={count} right={action} />
      <div className="grid grid-cols-2 gap-x-2.5 gap-y-3 md:gap-3 lg:grid-cols-3">{children}</div>
    </div>
  );
}

/** Nút −/+ trên thẻ món: 32, bo 10 (cùng kiểu −/+ dòng giỏ, nhỏ hơn); + nền cam. */
const TILE_STEP_BTN = 'inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-[10px] transition-colors duration-fast';

/**
 * Thẻ món kiểu Makaryo (Figma BH1 / BHP1): thẻ trắng bo 14, ô ảnh 64 (combo nền cam nhạt), tên 14, badge tag món (nếu có) + giá.
 * Tag món (docs/plans/tag-mon.md): chữ + màu chủ đặt; không tag ⇒ không badge. Đang hết ⇒ cả thẻ mờ, badge "Hết" đỏ thay tag, giá xám gạch; ngoài chế độ đánh dấu thì không bấm được.
 * Món đã trong giỏ + có `onStep` (Figma SL1 / SLP1): viền cam, ô ảnh nền cam nhạt, giữa ô ảnh là cụm − số +.
 * Có ảnh món (Figma AM1 / AMP1): ảnh phủ kín ô 64 thay icon (cả khi đang −/+); hết món ⇒ ảnh xám.
 * Cụm nút nằm cạnh (không lồng trong) nút thẻ; bấm phần còn lại của thẻ vẫn mở bảng topping.
 */
function Tile({
  testId,
  name,
  tag = null,
  price,
  onClick,
  combo,
  qty = 0,
  soldOut = false,
  marking = false,
  pending = false,
  image = null,
  onStep,
}: {
  testId: string;
  name: string;
  /** Tag món (món / combo); null ⇒ không badge. Topping không có tag. */
  tag?: Tag | null;
  price: number;
  onClick: () => void;
  combo?: boolean;
  /** Số phần đang có trong giỏ (0 ⇒ không hiện). */
  qty?: number;
  soldOut?: boolean;
  marking?: boolean;
  pending?: boolean;
  /** URL ảnh món (combo: ảnh món gốc). null ⇒ ô icon. */
  image?: string | null;
  onStep?: (delta: 1 | -1) => void;
}) {
  const disabled = pending || (soldOut && !marking);
  const stepping = !!onStep && qty > 0 && !soldOut;
  // Ảnh đã tải xong ⇒ chữ trắng trên nền mờ tối; chưa có / đang tải / lỗi ⇒ ô icon, chữ đen. Đã tải trong phiên này ⇒ có ngay.
  const [loadedSrc, setLoadedSrc] = useState<string | null>(() => (isImageLoaded(image) ? image : null));
  const photo = !!image && loadedSrc === image;
  const ink = photo ? 'text-white' : 'text-[#111]';
  const card = (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      data-testid={testId}
      data-sold-out={soldOut || undefined}
      aria-label={soldOut ? `${name} (hết)` : qty > 0 ? `${name} (${qty} trong giỏ)` : undefined}
      className={`relative block aspect-[4/3] w-full min-w-0 overflow-hidden rounded-[14px] border bg-white ${stepping ? 'border-brand' : 'border-line'} text-left transition-colors duration-fast disabled:cursor-not-allowed ${
        soldOut ? `opacity-60 ${marking ? 'hover:border-brand' : ''}` : 'hover:border-line-strong active:brightness-95'
      } ${pending ? 'opacity-60' : ''}`}
    >
      <TileImage key={image ?? ''} src={image} combo={combo} soldOut={soldOut} testId={testId} onLoaded={() => setLoadedSrc(image)} />
      {photo && <span aria-hidden className="absolute inset-x-0 bottom-0 h-2/3 bg-gradient-to-b from-black/0 to-black/[.78]" />}
      {!stepping && (soldOut || tag) && (
        <span className="absolute left-2 top-2 flex max-w-[calc(100%-48px)]">
          {soldOut ? (
            <Badge tone="red" testId={`${testId}-soldout`}>
              Hết
            </Badge>
          ) : (
            tag && (
              <Badge tone="gray" className="min-w-0 truncate" style={{ color: tag.text_color, backgroundColor: tag.bg_color }} testId={`${testId}-tag`}>
                {tag.name}
              </Badge>
            )
          )}
        </span>
      )}
      {qty > 0 && !soldOut && !stepping && (
        <span
          aria-hidden
          className="num absolute right-2 top-2 z-[1] flex h-6 min-w-6 items-center justify-center rounded-full bg-brand px-1.5 text-xs font-bold text-white"
          data-testid={`${testId}-qty`}
        >
          {qty}
        </span>
      )}
      <span className="absolute inset-x-0 bottom-0 flex flex-col gap-1 px-3 pb-2.5">
        <span className={`line-clamp-2 text-sm font-semibold leading-[18px] ${ink}`}>{name}</span>
        <span className={`num text-[15px] font-bold leading-[19px] ${soldOut ? `line-through ${photo ? 'text-white' : 'text-[#888]'}` : ink}`} data-testid={`${testId}-price`}>
          {formatVnd(price)}
        </span>
      </span>
    </button>
  );
  // Luôn bọc cùng một khung: đổi giữa có / không có cụm −/+ không làm React dựng lại nút thẻ (ảnh nháy).
  return (
    <div className="relative min-w-0">
      {card}
      {stepping && onStep && (
        <span className="absolute left-1/2 top-5 z-[1] flex -translate-x-1/2 md:top-[34px] items-center gap-1 rounded-xl bg-white p-1 shadow-[0_1px_3px_rgba(0,0,0,0.08)]">
          <button type="button" className={`${TILE_STEP_BTN} bg-[#f3f3f3] text-[#111] hover:bg-[#e9e9e9]`} onClick={() => onStep(-1)} aria-label={`Bớt ${name}`} data-testid={`${testId}-minus`}>
            <Minus aria-hidden className="h-4 w-4" strokeWidth={2.2} />
          </button>
          <span className="num w-[26px] text-center text-[15px] font-bold leading-[19px] text-[#111]" data-testid={`${testId}-qty`}>
            {qty}
          </span>
          <button type="button" className={`${TILE_STEP_BTN} bg-brand text-white hover:bg-brand-strong`} onClick={() => onStep(1)} aria-label={`Thêm ${name}`} data-testid={`${testId}-plus`}>
            <Plus aria-hidden className="h-4 w-4" strokeWidth={2.2} />
          </button>
        </span>
      )}
    </div>
  );
}

/**
 * Ảnh phủ cả thẻ món (khung 4:3, Figma TMB1 / TMBP1). Ảnh đè lên ô icon và chỉ hiện khi đã tải xong; đang tải / lỗi ⇒ vẫn
 * thấy ô icon. `key` theo URL nên đổi ảnh thì trạng thái tải bắt đầu lại. Ảnh đã tải trong phiên này ⇒ hiện ngay, không mờ dần.
 */
function TileImage({ src, combo, soldOut, testId, onLoaded }: { src: string | null; combo?: boolean; soldOut: boolean; testId: string; onLoaded: () => void }) {
  const [state, setState] = useState<'loading' | 'loaded' | 'error'>(() => (isImageLoaded(src) ? 'loaded' : 'loading'));
  return (
    <span aria-hidden className="absolute inset-0 block">
      <ItemThumb combo={combo} tint className="h-full w-full rounded-none pb-10" iconClass="h-8 w-8" />
      {src && state !== 'error' && (
        <img
          src={src}
          alt=""
          loading="lazy"
          decoding="async"
          crossOrigin="anonymous"
          draggable={false}
          onLoad={() => {
            markImageLoaded(src);
            setState('loaded');
            onLoaded();
          }}
          onError={() => setState('error')}
          data-testid={`${testId}-image`}
          data-state={state}
          className={`absolute inset-0 h-full w-full object-cover transition-opacity duration-fast ${state === 'loaded' ? 'opacity-100' : 'opacity-0'} ${soldOut ? 'grayscale' : ''}`}
        />
      )}
    </span>
  );
}
