import { useEffect, useMemo, useRef, useState } from 'react';
import { Check, Plus } from 'lucide-react';
import { useIsTablet } from '@/app/useMediaQuery';
import { ErrorText, Splash, errorMessage } from '@/app/ui';
import { DEBT_BILL_FIELDS, buildDebtBill, fillDebtBillMessage } from '@/domain/debtBill';
import { layoutDebtBill } from '@/print/debtBill';
import type { PrintTemplate } from '@/print/types';
import { useOwner } from '../OwnerContext';
import { OwnerLayout } from '../OwnerLayout';
import { loadPrintTemplate } from '../print/RemotePrint';
import { Section, btn } from '../ui';
import { BillImage } from './DebtBillSheet';
import { loadDebtBillMessage, saveDebtBillMessage } from './api';

/** Cài đặt → Mẫu tin bill nợ (Figma BN13/BN14): một mẫu chung, ô `{khach}` `{du_no}` `{quan}`; xem thử như tin Zalo. */

const FIELD_LABEL: Record<(typeof DEBT_BILL_FIELDS)[number], string> = { khach: 'Tên khách', du_no: 'Dư nợ', quan: 'Tên quán' };
const MAX = 500;

/** Khách mẫu cho phần xem thử. */
const SAMPLE = {
  customer: { name: 'Anh Tuấn', description: 'Garage Hòa Bình' },
  unpaid: [
    { id: 'a', code: 'A12', paid_at: '2026-12-24T04:20:00Z', total: 45_000, items: [{ name: 'Cơm gà xối mỡ', qty: 1, toppings: ['trứng'] }] },
    { id: 'b', code: 'B03', paid_at: '2026-12-24T11:40:00Z', total: 45_000, items: [{ name: 'Cơm gà chiên mắm', qty: 1, toppings: [] }, { name: 'Trà đá', qty: 1, toppings: [] }] },
  ],
};

export function DebtMessagePage() {
  const { client } = useOwner();
  const isTablet = useIsTablet();
  const [text, setText] = useState<string | null>(null);
  const [saved, setSaved] = useState<string | null>(null);
  const [template, setTemplate] = useState<PrintTemplate | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [flash, setFlash] = useState(false);
  const area = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    let alive = true;
    Promise.all([loadDebtBillMessage(client), loadPrintTemplate(client)])
      .then(([m, t]) => {
        if (!alive) return;
        setText(m);
        setSaved(m);
        setTemplate(t);
      })
      .catch((e: unknown) => alive && setError(errorMessage(e)));
    return () => {
      alive = false;
    };
  }, [client]);

  const problem = text !== null && !text.trim() ? 'Nhập mẫu tin (tối đa 500 ký tự).' : null;
  const dirty = text !== null && text.trim() !== saved?.trim();
  const bill = useMemo(() => buildDebtBill({ ...SAMPLE, now: new Date('2026-12-25T03:30:00Z') }), []);
  const lines = useMemo(() => template && layoutDebtBill({ bill, template }), [bill, template]);

  function insert(field: string) {
    if (text === null) return;
    const el = area.current;
    const at = el ? el.selectionStart : text.length;
    const end = el ? el.selectionEnd : text.length;
    const token = `{${field}}`;
    setText(text.slice(0, at) + token + text.slice(end));
    setFlash(false);
    requestAnimationFrame(() => {
      el?.focus();
      el?.setSelectionRange(at + token.length, at + token.length);
    });
  }

  async function save() {
    if (text === null || problem) return;
    setBusy(true);
    setError(null);
    try {
      await saveDebtBillMessage(client, text);
      setSaved(text.trim());
      setText(text.trim());
      setFlash(true);
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  const saveBtn = (
    <button type="button" className={btn('brand', isTablet ? '' : 'min-h-[47px] w-full')} disabled={busy || !dirty || !!problem} onClick={() => void save()} data-testid="debt-message-save">
      <Check aria-hidden className="h-4 w-4" />
      {busy ? 'Đang lưu…' : 'Lưu'}
    </button>
  );

  const editor = text !== null && (
    <Section title="Mẫu tin" subtitle="Một mẫu chung cho mọi khách. Gửi bill nợ thì app điền sẵn, không sửa riêng từng lần.">
      <textarea
        ref={area}
        value={text}
        rows={5}
        maxLength={MAX}
        aria-label="Mẫu tin bill nợ"
        aria-invalid={!!problem}
        onChange={(e) => {
          setText(e.target.value);
          setFlash(false);
        }}
        className={`w-full resize-none rounded-xl border bg-white px-3.5 py-3 text-[15px] leading-[22px] outline-none focus:border-brand ${problem ? 'border-[#b91c1c]' : 'border-line'}`}
        data-testid="debt-message-text"
      />
      {problem && (
        <span className="-mt-2 text-[13px] leading-4 text-[#b91c1c]" data-testid="debt-message-error">
          {problem}
        </span>
      )}
      <div className="flex flex-col gap-2">
        <span className="text-[13px] font-medium leading-4 text-[#6d6d6d]">Bấm để chèn ô tự điền</span>
        <div className="flex flex-wrap gap-2">
          {DEBT_BILL_FIELDS.map((k) => (
            <button
              key={k}
              type="button"
              onClick={() => insert(k)}
              className="inline-flex h-[34px] items-center gap-1.5 rounded-full border border-line bg-white px-3 text-[13px] font-semibold leading-4 hover:bg-[#f8f8f8]"
              data-testid={`debt-message-insert-${k}`}
            >
              <Plus aria-hidden className="h-3.5 w-3.5 text-brand" />
              <span className="font-mono text-[#c2380a]">{`{${k}}`}</span>
              <span className="font-medium text-[#888]">{FIELD_LABEL[k]}</span>
            </button>
          ))}
        </div>
      </div>
    </Section>
  );

  const preview = text !== null && template && (
    <Section title="Xem thử" subtitle="Ví dụ với khách Anh Tuấn, dư nợ 90.000.">
      <div className="flex flex-col gap-2 rounded-xl bg-[#eef2f7] p-3.5">
        <div className="ml-auto w-[78%] overflow-hidden rounded-2xl rounded-br-md bg-white shadow-sm">
          {lines && <BillImage lines={lines} className="block max-h-[150px] w-full object-cover object-top" />}
        </div>
        <p className="ml-auto w-[78%] whitespace-pre-wrap rounded-2xl rounded-br-md bg-[#d7ebff] px-3.5 py-2.5 text-sm leading-5 text-[#111]" data-testid="debt-message-preview">
          {fillDebtBillMessage(text, { khach: SAMPLE.customer.name, du_no: bill.balance, quan: template.shop_name })}
        </p>
      </div>
      <p className="text-xs leading-[17px] text-[#888]">Tên quán lấy từ Mẫu in.</p>
    </Section>
  );

  return (
    <OwnerLayout
      title="Mẫu tin bill nợ"
      subtitle={isTablet ? 'Dòng chữ gửi kèm ảnh bill nợ' : undefined}
      actions={isTablet && text !== null ? saveBtn : undefined}
      bottomBar={!isTablet && text !== null ? saveBtn : undefined}
      back="/owner/settings"
      wide
      testId="debt-message"
    >
      <ErrorText testId="debt-message-fail">{error}</ErrorText>
      {text === null && !error && <Splash />}
      {flash && !dirty && (
        <p role="status" className="flex items-center gap-2 rounded-xl bg-[#e8f7ee] px-3.5 py-3 text-[13px] font-medium leading-4 text-[#15803d]" data-testid="debt-message-saved">
          <Check aria-hidden className="h-4 w-4 shrink-0" />
          Đã lưu mẫu tin
        </p>
      )}
      {text !== null &&
        (isTablet ? (
          <div className="grid grid-cols-2 items-start gap-5">
            {editor}
            {preview}
          </div>
        ) : (
          <div className="flex flex-col gap-3.5">
            {editor}
            {preview}
          </div>
        ))}
    </OwnerLayout>
  );
}
