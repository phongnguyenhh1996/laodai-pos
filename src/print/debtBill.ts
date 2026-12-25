import type { DebtBill } from '@/domain/debtBill';
import { formatVnd } from '@/domain/money';
import { TZ } from '@/domain/time';
import { dateTime } from './layout';
import type { FontSize, Line, PrintTemplate } from './types';
import { vietQrWithAmount } from './vietqr';

/**
 * Bill nợ → danh sách dòng, vẽ bằng `renderTicket` như bill bán hàng (khổ 80mm) nhưng là ảnh gửi khách, không in.
 * Dùng tên quán / SĐT / địa chỉ và QR chuyển khoản của Mẫu in; không theo các công tắc của bill bán hàng.
 * Chưa có QR trong Mẫu in ⇒ không có QR.
 */
export function layoutDebtBill({ bill, template, tz = TZ }: { bill: DebtBill; template: PrintTemplate; tz?: string }): Line[] {
  const c = (text: string, size: FontSize, bold = false): Line => ({ type: 'text', text, size, align: 'center', bold });
  const out: Line[] = [];
  if (template.shop_name.trim()) out.push(c(template.shop_name.trim(), 'large', true));
  if (template.phone.trim()) out.push(c(`ĐT: ${template.phone.trim()}`, 'normal'));
  if (template.address.trim()) out.push(c(template.address.trim(), 'small'));
  if (out.length) out.push({ type: 'rule' });
  out.push(c('BILL NỢ', 'large', true), c(bill.customer, 'normal', true), c(`Ngày lập: ${dateTime(bill.created_at, tz)}`, 'small'));
  out.push({ type: 'rule', dashed: true });
  for (const o of bill.orders) {
    out.push({ type: 'row', left: `${o.date} · #${o.code}`, right: formatVnd(o.total), size: 'normal', bold: true });
    for (const l of o.lines) out.push({ type: 'text', text: `   ${l}`, size: 'small', align: 'left' });
  }
  out.push({ type: 'rule' });
  out.push({ type: 'row', left: `DƯ NỢ (${bill.orders.length} đơn)`, right: formatVnd(bill.balance), size: 'large', bold: true });
  out.push({ type: 'rule' });
  if (template.pay_qr && bill.balance > 0) {
    out.push({ type: 'qr', data: vietQrWithAmount(template.pay_qr, bill.balance, bill.transfer_note), px: 330 });
    out.push(c('Quét mã để chuyển khoản', 'small'));
    out.push(c(`Nội dung: ${bill.transfer_note}`, 'small'));
    out.push({ type: 'gap', px: 8 });
  }
  out.push(c('Cảm ơn quý khách!', 'normal'));
  return out;
}
