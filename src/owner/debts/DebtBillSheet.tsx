import { useEffect, useMemo, useState } from 'react';
import { Download, MessageSquareText, Send } from 'lucide-react';
import { staffBtn } from '@/app/kit';
import { ErrorText, errorMessage } from '@/app/ui';
import { buildDebtBill, fillDebtBillMessage, type DebtBill } from '@/domain/debtBill';
import { formatVnd } from '@/domain/money';
import { foldVietnamese } from '@/domain/text';
import { layoutDebtBill } from '@/print/debtBill';
import type { Line, PrintTemplate } from '@/print/types';
import { Sheet } from '@/tablet/parts';
import { useOwner } from '../OwnerContext';
import { loadPrintTemplate } from '../print/RemotePrint';
import { Note } from '../ui';
import { loadDebtBillMessage, type CustomerDebt } from './api';
import { copyText, isShareCanceled, shareImage, shareMode } from '@/lib/shareImage';

/**
 * Bill nợ (SPEC màn chủ số 5, Figma BN9/BN10): ảnh khổ 80mm các đơn chưa trả + dư nợ + QR, kèm tin từ mẫu trong Cài đặt.
 * Gửi qua bảng chia sẻ của máy (`shareImage`: plugin Share trong app Android, Web Share API trên Chrome); máy không hỗ trợ ⇒ "Tải ảnh" và chép sẵn tin.
 * App Android chỉ có "Gửi": WebView không tải được ảnh `blob:`. Không nhật ký, không Telegram.
 */

/** Chữ của các dòng (xem trước khi không vẽ được, và để test đọc). */
export const linesText = (lines: Line[]) => lines.map((l) => ('text' in l ? l.text : 'left' in l ? `${l.left} ${l.right}` : '')).filter(Boolean).join('\n');

/** Ảnh bill nợ (PNG) từ các dòng, vẽ bằng bộ vẽ bill. */
export async function renderBillImage(lines: Line[]): Promise<{ url: string; blob: Blob }> {
  const { renderTicket } = await import('@/print/render');
  const { canvas } = await renderTicket(lines);
  const blob = await new Promise<Blob | null>((ok) => canvas.toBlob(ok, 'image/png'));
  if (!blob) throw new Error('Không vẽ được ảnh bill');
  return { url: URL.createObjectURL(blob), blob };
}

/** Ảnh bill vẽ từ `lines`; trình duyệt không có canvas (test) ⇒ hiện chữ. */
export function BillImage({ lines, className = '', testId }: { lines: Line[]; className?: string; testId?: string }) {
  const [img, setImg] = useState<{ url: string; blob: Blob } | null>(null);
  const [fallback, setFallback] = useState(false);
  const key = JSON.stringify(lines);
  useEffect(() => {
    let alive = true;
    let url: string | null = null;
    renderBillImage(lines)
      .then((x) => {
        url = x.url;
        if (alive) setImg(x);
        else URL.revokeObjectURL(x.url);
      })
      .catch(() => alive && setFallback(true));
    return () => {
      alive = false;
      if (url) URL.revokeObjectURL(url);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  return (
    <div data-testid={testId} data-text={linesText(lines)} className="contents">
      {img && <img src={img.url} alt="Bill nợ" className={className} />}
      {fallback && <pre className="whitespace-pre-wrap bg-white p-2 font-mono text-[10px] text-black">{linesText(lines)}</pre>}
    </div>
  );
}

function fileName(bill: DebtBill) {
  return `bill-no-${foldVietnamese(bill.customer).replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'khach'}.png`;
}

function download(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

export function DebtBillSheet({ d, onClose }: { d: CustomerDebt; onClose: () => void }) {
  const { client } = useOwner();
  const [setup, setSetup] = useState<{ template: PrintTemplate; message: string } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    Promise.all([loadPrintTemplate(client), loadDebtBillMessage(client)])
      .then(([template, message]) => alive && setSetup({ template, message }))
      .catch((e: unknown) => alive && setError(errorMessage(e)));
    return () => {
      alive = false;
    };
  }, [client]);

  // Ngày lập = lúc mở bảng (không đổi khi vẽ lại).
  const [now] = useState(() => new Date());
  const bill = useMemo(
    () => buildDebtBill({ customer: d.customer, unpaid: d.orders.filter((o) => !o.paid).map((o) => ({ ...o, items: o.lines })), now }),
    [d, now],
  );
  const lines = useMemo(() => setup && layoutDebtBill({ bill, template: setup.template }), [bill, setup]);
  const message = setup ? fillDebtBillMessage(setup.message, { khach: d.customer.name, du_no: bill.balance, quan: setup.template.shop_name }) : '';
  const mode = useMemo(shareMode, []);
  const canShare = mode !== 'none';

  async function act(kind: 'share' | 'download') {
    if (!lines) return;
    setBusy(true);
    setError(null);
    setDone(null);
    try {
      const { blob, url } = await renderBillImage(lines);
      URL.revokeObjectURL(url);
      const name = fileName(bill);
      if (kind === 'share' && (await shareImage({ blob, name, text: message, title: `Bill nợ · ${d.customer.name}` }))) return;
      download(blob, name);
      await copyText(message);
      setDone('Đã tải ảnh, tin nhắn đã được chép sẵn.');
    } catch (e) {
      // Chủ đóng bảng chia sẻ ⇒ không báo lỗi.
      if (!isShareCanceled(e)) setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  const downloadBtn = (extra = '') => (
    <button type="button" className={staffBtn('secondary', 'md', extra)} disabled={busy || !lines} onClick={() => void act('download')} data-testid="debt-bill-download">
      <Download aria-hidden />
      Tải ảnh
    </button>
  );
  const shareBtn = (extra = '') => (
    <button type="button" className={staffBtn('primary', 'md', extra)} disabled={busy || !lines} onClick={() => void act('share')} data-testid="debt-bill-share">
      <Send aria-hidden />
      Gửi
    </button>
  );
  return (
    <Sheet
      testId="debt-bill"
      title={`Bill nợ · ${d.customer.name}`}
      subtitle={`${bill.orders.length} đơn chưa trả · dư nợ ${formatVnd(bill.balance)}`}
      size="md"
      onClose={onClose}
      footer={
        mode === 'native' ? (
          shareBtn('w-full')
        ) : canShare ? (
          <div className="grid shrink-0 grid-cols-[2fr_3fr] gap-2.5">
            {downloadBtn()}
            {shareBtn()}
          </div>
        ) : (
          downloadBtn('w-full')
        )
      }
    >
      <div className="flex justify-center rounded-xl bg-[#f3f3f3] p-3">
        {lines ? <BillImage lines={lines} className="w-[240px] bg-white shadow-sm" testId="debt-bill-image" /> : <p className="py-10 text-sm text-[#888]">{error ? '' : 'Đang vẽ bill…'}</p>}
      </div>
      {setup && (
        <div className="flex flex-col gap-1.5">
          <span className="flex items-center gap-1.5 text-[13px] font-medium leading-4 text-[#6d6d6d]">
            <MessageSquareText aria-hidden className="h-4 w-4" />
            Tin gửi kèm
          </span>
          <p className="rounded-xl border border-line bg-[#f8f8f8] px-3.5 py-3 text-sm leading-5 text-[#111]" data-testid="debt-bill-message">
            {message}
          </p>
          <span className="text-xs leading-[17px] text-[#888]">Sửa mẫu ở Cài đặt → Mẫu tin bill nợ.</span>
        </div>
      )}
      <ErrorText testId="debt-bill-error">{error}</ErrorText>
      {done && (
        <p role="status" className="text-[13px] font-medium leading-4 text-[#15803d]" data-testid="debt-bill-done">
          {done}
        </p>
      )}
      {canShare ? (
        <Note tone="gray">Bấm “Gửi” rồi chọn Zalo hoặc Messenger, chọn khách để gửi ảnh kèm tin.</Note>
      ) : (
        <Note tone="gray">Máy này không gửi thẳng được. Tải ảnh về, tin nhắn đã được chép sẵn: mở Zalo / Messenger, dán tin và gửi kèm ảnh.</Note>
      )}
    </Sheet>
  );
}
