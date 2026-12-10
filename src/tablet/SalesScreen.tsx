import { useContext, useEffect, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { OrderEditor, type MenuScroll, type OrderDone } from './OrderEditor';
import { LeaveGuardContext, type LeaveGuard } from './parts';
import { QueueStrip } from './QueueStrip';
import { useToast } from './Toast';

/**
 * Bán hàng (mục 4.2–4.4), màn chính khi có ca. Tablet: cột "Bàn & đơn" bên trái, thực đơn ở giữa, giỏ bên phải.
 * Điện thoại: dải đơn ở trên, thực đơn ở giữa, giỏ ở đáy. Đơn đang chọn nằm trên URL (`/?order=<id>`) để tải lại / realtime vẫn giữ đúng đơn;
 * không chọn ⇒ giỏ là đơn mới trống.
 */
export function SalesScreen() {
  const [params, setParams] = useSearchParams();
  const selectedId = params.get('order');
  const toast = useToast();
  /** Tăng mỗi lần giỏ về đơn mới trống: dựng lại giỏ (bản nháp mới, id đơn mới). */
  const [newSeq, setNewSeq] = useState(0);
  /** Đơn mới đang soạn từ ô bàn trống (null = đơn mới thường). */
  const [newTable, setNewTable] = useState<string | null>(null);
  const [hiddenIds, setHiddenIds] = useState<ReadonlySet<string>>(new Set());
  const paidId = useRef<string | null>(null);
  /** Giỏ dựng lại mỗi lần đổi đơn; thực đơn vẫn cuộn đúng chỗ cũ. */
  const menuScroll = useRef<MenuScroll | null>(null);

  // Luật rời đơn của giỏ đang mở; menu (thanh tab / ☰) cũng gọi qua đây trước khi sang màn khác.
  const leaveRef = useRef<LeaveGuard | null>(null);
  const navGuard = useContext(LeaveGuardContext);
  useEffect(() => {
    if (!navGuard) return;
    navGuard.current = (go) => (leaveRef.current ? leaveRef.current(go) : go());
    return () => {
      navGuard.current = null;
    };
  }, [navGuard]);

  const setSelected = (id: string | null) => {
    setNewTable(null);
    setParams(id ? { order: id } : {}, { replace: true });
  };
  /** Giỏ về đơn mới (trống, hoặc Tại chỗ ở bàn `table`). */
  const startNew = (table: string | null) => {
    setSelected(null);
    setNewTable(table);
    setNewSeq((n) => n + 1);
  };
  const leave = (go: () => void) => (leaveRef.current ? leaveRef.current(go) : go());

  function onDone(r: OrderDone) {
    if (r.paidId) paidId.current = r.paidId;
    if (r.toast) toast(r.toast.text, r.toast.tone);
    setHiddenIds(new Set());
    if (r.selectId) setSelected(r.selectId);
    else startNew(null);
  }

  return (
    <main
      data-testid="sales-screen"
      className="relative grid h-full grid-cols-[minmax(0,1fr)] grid-rows-[auto_minmax(0,1fr)_auto] md:grid-cols-[280px_minmax(0,1fr)_380px] md:grid-rows-[auto_minmax(0,1fr)]"
    >
      <div className="row-start-1 min-w-0 md:col-start-1 md:row-span-2 md:flex md:min-h-0">
        <QueueStrip
          selectedId={selectedId}
          selectedTable={newTable}
          onSelect={(id) => leave(() => setSelected(id))}
          onTable={(name) => leave(() => startNew(name))}
          onDeselect={() => {
            if (selectedId || newTable) leave(() => startNew(null));
          }}
          hiddenIds={hiddenIds}
          paidId={paidId}
        />
      </div>
      <OrderEditor
        key={selectedId ?? `new-${newSeq}`}
        orderId={selectedId}
        newTable={selectedId ? null : newTable}
        onNewTable={setNewTable}
        leaveRef={leaveRef}
        onDone={onDone}
        onClose={() => {
          // Đơn vừa lưu khi mở thanh toán trong giỏ chưa nằm trên URL ⇒ dựng lại giỏ để chắc chắn về đơn mới.
          startNew(null);
        }}
        hideCard={(id) => setHiddenIds(id ? new Set([id]) : new Set())}
        menuScroll={menuScroll}
      />
    </main>
  );
}
