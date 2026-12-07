import { useState, type ReactNode } from 'react';
import { Bike, ChevronRight, MapPin } from 'lucide-react';
import { draftShip, setCustomer, setShipMode, toggleShipFee, toggleShipPayout, type CartDraft } from '@/domain/cart';
import { customerLabel } from '@/domain/debt';
import { shipProblem } from '@/domain/orderWrite';
import { SHIP_FEES, SHIP_PAYOUTS, shipFeeLabel } from '@/domain/pricing';
import { SHIP_MODE_LABELS, type ShipMode } from '@/domain/types';
import type { DebtBook } from '@/pos';
import { FIELD, FIELD_ICON, IconTile, Segmented, staffBtn } from '@/app/kit';
import { Sheet } from './parts';
import { autoNewCustomer, ShipCustomerPicker } from './ShipCustomer';

const SHIP_MODES: readonly ShipMode[] = ['shop', 'external'];

/** Shipper ngoài chưa chọn tiền trả shipper (cùng luật server). */
const payoutMissing = (d: CartDraft) => shipProblem(d) === 'bad_ship_payout';

const chip = (on: boolean) =>
  `flex h-9 min-w-0 flex-1 items-center justify-center rounded-xl px-2 text-sm font-semibold leading-[18px] transition-colors duration-fast ${
    on ? 'border-[1.5px] border-brand bg-[#ffeee7] text-[#c2380a]' : 'border border-line bg-white text-[#111] hover:border-[#cfcfcf]'
  }`;

/** Hàng có nhãn 84 bên trái (Figma GB4 / GB5): Kiểu ship, Phí ship / Phụ thu, Trả shipper. */
function LabeledRow({ title, titleTestId, children, extra }: { title: string; titleTestId?: string; children: ReactNode; extra?: ReactNode }) {
  return (
    <div className="flex shrink-0 flex-col gap-1">
      <div className="flex items-center gap-2">
        <span className="w-[84px] shrink-0 text-[13px] font-semibold leading-[17px] text-[#6d6d6d]" data-testid={titleTestId}>
          {title}
        </span>
        <div className="flex min-w-0 flex-1 gap-2" role="group" aria-label={title}>
          {children}
        </div>
      </div>
      {extra}
    </div>
  );
}

/**
 * Dòng tóm tắt ship trong giỏ (Figma GB1–GB3 / GBP1–GBP3), thay mọi hàng ship: bấm để mở Bảng giao hàng.
 * Hàng 1 `📍 địa chỉ · khách` (thiếu địa chỉ ⇒ đỏ); hàng 2 kiểu ship + phí / phụ thu + trả ship (shipper ngoài chưa chọn ⇒ đỏ).
 */
export function ShipSummary({ draft: d, onOpen }: { draft: CartDraft; onOpen: () => void }) {
  const { ship_fee: fee, ship_mode: mode, ship_payout: payout } = draftShip(d);
  const address = d.address.trim();
  const missing = !address;
  const external = mode === 'external';
  const parts = [SHIP_MODE_LABELS[mode]];
  if (fee > 0) parts.push(`${external ? 'phụ thu' : 'phí'} ${shipFeeLabel(fee).replace('+', '')}`);
  if (external && payout > 0) parts.push(`trả ship ${shipFeeLabel(payout).replace('+', '')}`);
  return (
    <button
      type="button"
      className={`flex shrink-0 items-center gap-2.5 rounded-xl border py-2.5 pl-2.5 pr-3 text-left ${missing ? 'border-[#fca5a5] bg-[#fef2f2]' : 'border-line bg-white'}`}
      onClick={onOpen}
      data-testid="order-ship-details"
    >
      <IconTile icon={MapPin} className="h-9 w-9 rounded-[10px]" iconClass="h-[18px] w-[18px]" tone={missing ? 'bg-[#fee2e2] text-[#b91c1c]' : 'bg-[#ffeee7] text-brand'} />
      <span className="flex min-w-0 flex-1 flex-col gap-0.5">
        {missing ? (
          <span className="truncate text-sm font-semibold leading-[18px] text-[#b91c1c]" data-testid="order-address-missing">
            Chưa có địa chỉ — bấm để nhập
          </span>
        ) : (
          <span className="truncate text-sm font-semibold leading-[18px] text-[#111]" data-testid="order-ship-summary">
            {address}
            {d.customer && ` · ${customerLabel(d.customer)}`}
          </span>
        )}
        {/* Phần đỏ không bị cắt: thiếu chỗ thì cắt phần xám trước. */}
        <span className="flex min-w-0 text-[13px] font-medium leading-4 text-[#6d6d6d]" data-testid="order-ship-summary-mode">
          <span className="truncate">{parts.join(' · ')}</span>
          {payoutMissing(d) && (
            <span className="shrink-0 whitespace-pre font-semibold text-[#b91c1c]" data-testid="ship-summary-payout-missing">
              {' · chưa chọn trả ship'}
            </span>
          )}
        </span>
      </span>
      <ChevronRight aria-hidden className="h-5 w-5 shrink-0 text-[#888]" />
    </button>
  );
}

/**
 * Bảng giao hàng (Figma GB4–GB6 / GBP4–GBP6): kiểu ship → phí ship / phụ thu → trả shipper (chỉ shipper ngoài) → khách → địa chỉ.
 * Tablet là hộp thoại giữa màn, điện thoại là sheet từ đáy (cùng `Sheet`). Thay đổi áp ngay vào đơn, không có "Hủy";
 * Xong / ✕ đóng bảng kể cả khi thiếu địa chỉ (giỏ vẫn chặn lưu / thanh toán như cũ).
 * Xong (hoặc Enter ở ô địa chỉ) khi ô tìm khách còn tên không khớp ai ⇒ tự thêm khách mới theo tên đó.
 * Né bàn phím (GB6 / GBP6): "Xong" là chân cố định, thân cuộn tới ô đang gõ.
 */
export function ShipSheet({
  draft: d,
  book,
  subtitle,
  onEdit,
  onTypingAddress,
  onClose,
}: {
  draft: CartDraft;
  book: DebtBook | null;
  /** "Đơn mới · tổng 81.000". */
  subtitle: string;
  onEdit: (fn: (d: CartDraft) => CartDraft) => void;
  /** Đang gõ ô địa chỉ (tạm dừng tự lưu: mỗi lần đổi địa chỉ đơn ship là một tin Telegram). */
  onTypingAddress: (typing: boolean) => void;
  onClose: () => void;
}) {
  const { ship_mode: mode, ship_payout: payout } = draftShip(d);
  const external = mode === 'external';
  const missing = !d.address.trim();
  const [query, setQuery] = useState('');
  const done = () => {
    const c = d.customer ? null : autoNewCustomer(book, query);
    if (c) onEdit((x) => setCustomer(x, c));
    onClose();
  };
  return (
    <Sheet
      testId="ship-sheet"
      title="Giao hàng"
      icon={<IconTile icon={Bike} className="h-11 w-11 rounded-xl" iconClass="h-[22px] w-[22px]" tone="bg-[#ffeee7] text-brand" />}
      subtitle={<span data-testid="ship-sheet-summary">{subtitle}</span>}
      onClose={onClose}
      avoidKeyboard
      footer={
        <button type="button" className={staffBtn('primary', 'lg', 'w-full shrink-0 max-md:min-h-12')} onClick={done} data-testid="ship-sheet-done">
          Xong
        </button>
      }
    >
      <LabeledRow title="Kiểu ship">
        <Segmented
          stretch
          small
          className="min-w-0 flex-1"
          label="Kiểu ship"
          value={d.ship_mode}
          onChange={(m) => onEdit((x) => setShipMode(x, m))}
          options={SHIP_MODES.map((m) => ({ key: m, label: SHIP_MODE_LABELS[m], testId: `order-ship-mode-${m}` }))}
        />
      </LabeledRow>
      {/* Bấm lại mức đang chọn ⇒ bỏ phí. */}
      <LabeledRow title={external ? 'Phụ thu' : 'Phí ship'} titleTestId="order-ship-fee-title">
        {SHIP_FEES.map((fee) => (
          <button
            key={fee}
            type="button"
            aria-pressed={d.ship_fee === fee}
            onClick={() => onEdit((x) => toggleShipFee(x, fee))}
            className={chip(d.ship_fee === fee)}
            data-testid={`order-ship-fee-${fee}`}
          >
            {shipFeeLabel(fee)}
          </button>
        ))}
      </LabeledRow>
      {/* Bắt buộc chọn: bấm lại mức đang chọn không bỏ được. Không cộng vào tổng đơn. */}
      {external && (
        <LabeledRow
          title="Trả shipper (tiền két)"
          extra={
            payoutMissing(d) && (
              <span className="pl-[92px] text-[13px] font-medium text-[#b91c1c]" data-testid="order-payout-missing">
                Chưa chọn tiền trả shipper
              </span>
            )
          }
        >
          {SHIP_PAYOUTS.map((v) => (
            <button key={v} type="button" aria-pressed={payout === v} onClick={() => onEdit((x) => toggleShipPayout(x, v))} className={chip(payout === v)} data-testid={`order-ship-payout-${v}`}>
              {shipFeeLabel(v)}
            </button>
          ))}
        </LabeledRow>
      )}
      <span aria-hidden className="h-px shrink-0 bg-line" />
      <div className="flex shrink-0 flex-col gap-1.5">
        <span className="text-[13px] font-semibold leading-[17px] text-[#6d6d6d]">Khách (tuỳ chọn)</span>
        <ShipCustomerPicker
          book={book}
          customer={d.customer}
          query={query}
          onQueryChange={setQuery}
          autoFocus={missing && !d.customer} onChange={(c) => onEdit((x) => setCustomer(x, c))} />
      </div>
      <label className="flex shrink-0 flex-col gap-1.5">
        <span className="text-[13px] font-semibold leading-[17px] text-[#6d6d6d]">Địa chỉ giao</span>
        <span className="relative">
          <MapPin aria-hidden className={FIELD_ICON} />
          <input
            className={`${FIELD} pl-[39px]`}
            aria-label="Địa chỉ giao"
            aria-invalid={missing}
            placeholder={d.customer?.phone ? 'Địa chỉ giao (bắt buộc)' : 'Địa chỉ giao, SĐT (bắt buộc)'}
            maxLength={200}
            value={d.address}
            onChange={(e) => onEdit((x) => ({ ...x, address: e.target.value }))}
            onFocus={() => onTypingAddress(true)}
            onBlur={() => onTypingAddress(false)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !missing) done();
            }}
            data-testid="order-address"
          />
        </span>
        {missing && (
          <span className="text-[13px] font-medium text-[#b91c1c]" data-testid="ship-sheet-address-missing">
            Nhập địa chỉ giao để lưu đơn ship
          </span>
        )}
      </label>
    </Sheet>
  );
}
