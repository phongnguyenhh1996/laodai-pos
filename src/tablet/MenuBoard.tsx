import { Fragment, useState } from 'react';
import { Ban, Check, CircleAlert, LayoutGrid, Minus, Plus, Soup } from 'lucide-react';
import { AreaTitle } from '@/app/kit';
import { useIsTablet } from '@/app/useMediaQuery';
import { isImageLoaded, markImageLoaded } from '@/app/loadedImages';
import { menuBoard, salesRank, tabletPoints, type SoldOutSet } from '@/domain/catalog';
import { filterMenu, menuGroups, priceChipLabel, type MenuFilter } from '@/domain/menuFilter';
import { formatVnd } from '@/domain/money';
import type { Money, Product, Topping } from '@/domain/types';
import type { Catalog } from '@/pos';
import { productImageSrc } from '@/lib/supabase';

/**
 * Thực đơn dạng dòng (docs/plans/menu-dang-dong.md, Figma MD1–MD7 / MDP1–MDP6) của điểm bán đầu tiên của quầy
 * (không còn tab điểm bán, không hiện combo). Cột nhóm = tag món (tablet: cột dọc; điện thoại: hàng chip cuộn ngang),
 * hàng chip giá tự sinh từ giá các món trong nhóm. Bấm món ⇒ thêm thẳng vào giỏ (không chọn topping).
 *
 * Hết món (mục 4.8): món đang hết bị làm mờ, không bấm được. Nút "Báo hết món" bật chế độ đánh dấu:
 * bấm món / topping (dòng topping ở nhóm "Tất cả") để báo hết hoặc bán lại (theo điểm bán, chỉ trong hôm nay).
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
  onProduct,
  soldOut = NOTHING_SOLD_OUT,
  marking,
  cartQty = () => 0,
  onStepProduct,
}: {
  catalog: Catalog;
  pointId: string;
  onProduct: (p: Product) => void;
  soldOut?: SoldOutSet;
  marking?: SoldOutMarking;
  /** Số phần của món đang có trong giỏ (dòng món hiện − số +). */
  cartQty?: (productId: string) => number;
  /** −/+ trên dòng món đã có trong giỏ. Không có ⇒ không hiện cụm − số +. */
  onStepProduct?: (p: Product, delta: 1 | -1) => void;
}) {
  const isPhone = !useIsTablet();
  const [filter, setFilter] = useState<MenuFilter>({ groupId: null, price: null });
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
  const products = board?.products ?? [];
  const groups = menuGroups(products, catalog.tags, salesRank(catalog.sales, 'product'));
  const shown = filterMenu(products, groups, filter);
  const groupName = shown.groupId === null ? 'Tất cả' : (groups.find((g) => g.tag.id === shown.groupId)?.tag.name ?? 'Tất cả');
  const showToppings = !!marking?.active && !!board && board.toppings.length > 0 && shown.groupId === null && shown.price === null;

  /** Nút "Báo hết món" (Figma MD1: viền xám cao 40); đang đánh dấu ⇒ nút cam "Xong". */
  const markingToggle = marking && board && (
    <button
      type="button"
      onClick={marking.onToggleActive}
      aria-pressed={marking.active}
      data-testid="soldout-toggle"
      className={`inline-flex h-10 shrink-0 items-center gap-2 rounded-xl px-3.5 text-sm font-semibold leading-[18px] transition-colors duration-fast ${
        marking.active ? 'bg-brand text-white hover:bg-brand-strong' : 'border border-line bg-white text-[#111] hover:bg-[#f8f8f8]'
      }`}
    >
      {marking.active ? <Check aria-hidden className="h-4 w-4" /> : <Ban aria-hidden className="h-4 w-4" />}
      {marking.active ? 'Xong' : 'Báo hết món'}
    </button>
  );

  const selectGroup = (groupId: string | null) => setFilter({ groupId, price: null });
  const groupButtons = groups.length > 0 && (
    <>
      <GroupButton name="Tất cả" count={products.length} on={shown.groupId === null} phone={isPhone} testId="menu-group-all" onClick={() => selectGroup(null)} />
      {groups.map((g) => (
        <GroupButton key={g.tag.id} name={g.tag.name} count={g.count} on={shown.groupId === g.tag.id} phone={isPhone} testId={`menu-group-${g.tag.id}`} onClick={() => selectGroup(g.tag.id)} />
      ))}
    </>
  );

  const priceChips = shown.prices.length > 0 && (
    <div data-testid="menu-prices" className="flex flex-wrap gap-2">
      {shown.prices.map((pr) => (
        <PriceChip key={pr} price={pr} on={shown.price === pr} phone={isPhone} onClick={() => setFilter({ groupId: shown.groupId, price: shown.price === pr ? null : pr })} />
      ))}
    </div>
  );

  const list = board && point && (
    <div role="tabpanel" data-testid="menu-panel" data-point={point.id} className="overflow-hidden rounded-2xl border border-line bg-white">
      <ListHeader testId="menu-list-title" title={shown.price === null ? groupName : `${groupName} · ${priceChipLabel(shown.price)}`} count={`${shown.products.length} món`} />
      {shown.products.map((p, i) => (
        <Fragment key={p.id}>
          {i > 0 && <Divider />}
          <Row
            testId={`menu-product-${p.id}`}
            name={p.name}
            price={p.price}
            image={productImageSrc(p.image_path)}
            phone={isPhone}
            qty={marking?.active ? 0 : cartQty(p.id)}
            soldOut={soldOut.product(p.id)}
            marking={marking?.active}
            pending={marking?.pending === `product:${p.id}`}
            onClick={() => (marking?.active ? marking.onToggle('product', p.id, !soldOut.product(p.id)) : onProduct(p))}
            onStep={onStepProduct && ((delta) => onStepProduct(p, delta))}
          />
        </Fragment>
      ))}
      {showToppings && marking && board && (
        <>
          <ListHeader title="Topping" count={board.toppings.length} tinted />
          {board.toppings.map((t: Topping, i) => (
            <Fragment key={t.id}>
              {i > 0 && <Divider />}
              <Row
                testId={`menu-topping-${t.id}`}
                name={t.name}
                price={t.price}
                phone={isPhone}
                soldOut={soldOut.topping(t.id)}
                marking
                pending={marking.pending === `topping:${t.id}`}
                onClick={() => marking.onToggle('topping', t.id, !soldOut.topping(t.id))}
              />
            </Fragment>
          ))}
        </>
      )}
    </div>
  );

  return (
    <section data-testid="menu-board" className="flex flex-col gap-3">
      <AreaTitle title="Thực đơn" count={`${products.length} món`} right={markingToggle} />

      {board && point && marking?.active && (
        <p data-testid="soldout-banner" role="status" className="flex items-center gap-2 rounded-xl border border-warning-line bg-warning-soft px-3.5 py-3 text-sm font-medium leading-[18px] text-warning-strong">
          <Ban aria-hidden className="h-[18px] w-[18px] shrink-0" />
          <span>
            Bấm món / topping để báo <b>hết</b> hoặc <b>bán lại</b> (hôm nay)
          </span>
        </p>
      )}

      {isPhone ? (
        <>
          {groupButtons && (
            <div data-testid="menu-groups" className="-mx-4 flex gap-2 overflow-x-auto px-4">
              {groupButtons}
            </div>
          )}
          {priceChips}
          {list}
        </>
      ) : (
        <div className="flex items-start gap-3">
          {groupButtons && (
            <div data-testid="menu-groups" className="sticky top-0 flex w-[150px] shrink-0 flex-col gap-2">
              {groupButtons}
            </div>
          )}
          <div className="flex min-w-0 flex-1 flex-col gap-3">
            {priceChips}
            {list}
          </div>
        </div>
      )}
    </section>
  );
}

/** Chữ cái đầu của tối đa hai từ đầu ("Chiên mắm" ⇒ "CM"). */
const initials = (name: string) =>
  name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => [...w][0])
    .join('')
    .toLocaleUpperCase('vi');

/** Nút nhóm kiểu nút danh mục Makaryo: vòng icon (Tất cả = lưới, tag = chữ cái đầu) + tên + "(N món)". Chọn = viền + chữ cam. */
function GroupButton({ name, count, on, phone, testId, onClick }: { name: string; count: number; on: boolean; phone: boolean; testId: string; onClick: () => void }) {
  const ini = initials(name);
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={on}
      data-testid={testId}
      className={`flex shrink-0 items-center gap-2.5 rounded-[14px] border bg-white pl-2.5 pr-4 text-left transition-colors duration-fast ${phone ? 'h-12' : 'h-[60px] w-full'} ${
        on ? 'border-brand' : 'border-line hover:border-line-strong'
      }`}
    >
      <span aria-hidden className={`flex shrink-0 items-center justify-center rounded-full font-bold ${phone ? 'h-7 w-7' : 'h-9 w-9'} ${on ? 'bg-brand text-white' : 'bg-[#f5f5f5] text-[#6d6d6d]'}`}>
        {testId === 'menu-group-all' ? (
          <LayoutGrid className={phone ? 'h-3.5 w-3.5' : 'h-[18px] w-[18px]'} />
        ) : (
          <span className={phone ? (ini.length > 1 ? 'text-[10px]' : 'text-xs') : ini.length > 1 ? 'text-[13px]' : 'text-[15px]'}>{ini}</span>
        )}
      </span>
      <span className="flex min-w-0 flex-col gap-0.5">
        <span className={`truncate font-semibold ${phone ? 'text-[13px] leading-4' : 'text-sm leading-[18px]'} ${on ? 'text-brand' : 'text-[#111]'}`}>{name}</span>
        <span className={`num ${phone ? 'text-[11px] leading-[14px]' : 'text-xs leading-[15px]'} ${on ? 'text-brand' : 'text-[#888]'}`}>({count} món)</span>
      </span>
    </button>
  );
}

/** Chip giá: thẻ trắng viền xám; chọn = viền + chữ cam. */
function PriceChip({ price, on, phone, onClick }: { price: Money; on: boolean; phone: boolean; onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={on}
      data-testid={`menu-price-${price}`}
      className={`num rounded-[10px] border bg-white px-3.5 text-sm transition-colors duration-fast ${phone ? 'h-8' : 'h-9'} ${
        on ? 'border-brand font-semibold text-brand' : 'border-line font-medium text-[#6d6d6d] hover:border-line-strong'
      }`}
    >
      {priceChipLabel(price)}
    </button>
  );
}

/** Đầu nhóm trong thẻ danh sách: "Chiên mắm · 35k (2 món)"; `tinted` = đầu nhóm Topping (nền xám nhạt). */
function ListHeader({ title, count, tinted, testId }: { title: string; count: number | string; tinted?: boolean; testId?: string }) {
  return (
    <div className={`flex h-12 items-center gap-2.5 border-b border-line px-4 ${tinted ? 'border-t bg-[#f8f8f8]' : ''}`}>
      <h3 className="truncate text-base font-bold leading-5 text-[#111]" data-testid={testId}>
        {title}
      </h3>
      <span className="num shrink-0 text-[13px] leading-4 text-[#888]">({count})</span>
    </div>
  );
}

const Divider = () => <div aria-hidden className="mx-4 h-px bg-[#f0f0f0]" />;

/** Nút −/+ của dòng món: ô 28 xám, bo 8. */
const STEP_BTN = 'inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-line text-[#111] transition-colors duration-fast hover:bg-line-strong';

/**
 * Dòng món / topping (Figma MD / MDP): cao 64, ảnh 44 (chưa ảnh ⇒ icon), tên một dòng, giá bên phải (điện thoại: dưới tên).
 * Đang hết ⇒ nhãn "Hết", chữ xám, giá gạch, ảnh xám; ngoài chế độ đánh dấu thì không bấm được.
 * Món đã trong giỏ + có `onStep` ⇒ cụm − số + bên phải. Cụm nút nằm cạnh (không lồng trong) nút dòng.
 */
function Row({
  testId,
  name,
  price,
  phone,
  onClick,
  qty = 0,
  soldOut = false,
  marking = false,
  pending = false,
  image = null,
  onStep,
}: {
  testId: string;
  name: string;
  price: number;
  phone: boolean;
  onClick: () => void;
  /** Số phần đang có trong giỏ (0 ⇒ không hiện). */
  qty?: number;
  soldOut?: boolean;
  marking?: boolean;
  pending?: boolean;
  /** URL ảnh món. null ⇒ ô icon. */
  image?: string | null;
  onStep?: (delta: 1 | -1) => void;
}) {
  const disabled = pending || (soldOut && !marking);
  const stepping = !!onStep && qty > 0 && !soldOut;
  const ink = soldOut ? 'text-[#a3a3a3]' : 'text-[#111]';
  const priceEl = (
    <span
      className={`num shrink-0 ${phone ? `text-sm font-medium leading-[18px] ${soldOut ? 'text-[#a3a3a3]' : 'text-[#888]'}` : `text-[15px] font-bold leading-[19px] ${ink}`} ${soldOut ? 'line-through' : ''}`}
      data-testid={`${testId}-price`}
    >
      {formatVnd(price)}
    </span>
  );
  const outPill = soldOut && (
    <span data-testid={`${testId}-soldout`} className="inline-flex h-6 shrink-0 items-center gap-1 rounded-md bg-[#fdecec] px-2 text-xs font-semibold leading-4 text-[#b91c1c]">
      <CircleAlert aria-hidden className="h-3.5 w-3.5" />
      Hết
    </span>
  );
  // Luôn bọc cùng một khung: đổi giữa có / không có cụm −/+ không làm React dựng lại nút dòng (ảnh nháy).
  return (
    <div className="relative">
      <button
        type="button"
        onClick={onClick}
        disabled={disabled}
        data-testid={testId}
        data-sold-out={soldOut || undefined}
        aria-label={soldOut ? `${name} (hết)` : qty > 0 ? `${name} (${qty} trong giỏ)` : undefined}
        className={`flex h-16 w-full min-w-0 items-center text-left transition-colors duration-fast disabled:cursor-not-allowed ${phone ? 'gap-3 px-3' : 'gap-3 px-4'} ${
          stepping ? (phone ? 'pr-[128px]' : 'pr-[134px]') : ''
        } ${soldOut && !marking ? '' : 'hover:bg-[#fafafa] active:bg-[#f5f5f5]'} ${pending ? 'opacity-60' : ''}`}
      >
        <RowThumb key={image ?? ''} src={image} soldOut={soldOut} testId={testId} />
        {phone ? (
          <span className="flex min-w-0 flex-1 flex-col gap-0.5">
            <span className={`truncate text-[15px] font-semibold leading-[19px] ${ink}`}>{name}</span>
            {priceEl}
          </span>
        ) : (
          <span className={`min-w-0 flex-1 truncate text-[15px] font-semibold leading-[19px] ${ink}`}>{name}</span>
        )}
        {outPill}
        {!phone && priceEl}
      </button>
      {stepping && onStep && (
        <span className={`absolute top-3.5 flex h-9 w-[104px] items-center rounded-[10px] bg-[#f8f8f8] p-1 ${phone ? 'right-3' : 'right-4'}`}>
          <button type="button" className={STEP_BTN} onClick={() => onStep(-1)} aria-label={`Bớt ${name}`} data-testid={`${testId}-minus`}>
            <Minus aria-hidden className="h-4 w-4" strokeWidth={2.2} />
          </button>
          <span className="num flex-1 text-center text-[15px] font-bold leading-[19px] text-[#111]" data-testid={`${testId}-qty`}>
            {qty}
          </span>
          <button type="button" className={STEP_BTN} onClick={() => onStep(1)} aria-label={`Thêm ${name}`} data-testid={`${testId}-plus`}>
            <Plus aria-hidden className="h-4 w-4" strokeWidth={2.2} />
          </button>
        </span>
      )}
    </div>
  );
}

/**
 * Ô ảnh 44 của dòng. Ảnh đè lên ô icon và chỉ hiện khi đã tải xong; đang tải / lỗi ⇒ vẫn thấy icon.
 * `key` theo URL nên đổi ảnh thì trạng thái tải bắt đầu lại. Ảnh đã tải trong phiên này ⇒ hiện ngay.
 */
function RowThumb({ src, soldOut, testId }: { src: string | null; soldOut: boolean; testId: string }) {
  const [state, setState] = useState<'loading' | 'loaded' | 'error'>(() => (isImageLoaded(src) ? 'loaded' : 'loading'));
  return (
    <span aria-hidden className={`relative flex h-11 w-11 shrink-0 items-center justify-center overflow-hidden rounded-[10px] bg-[#f1f1f1] ${soldOut ? 'opacity-50' : ''}`}>
      <Soup className="h-5 w-5 text-[#c4c4c4]" />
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
