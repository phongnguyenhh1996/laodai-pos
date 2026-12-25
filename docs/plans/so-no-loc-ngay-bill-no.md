# Plan: Sổ nợ lọc theo ngày, thu nợ theo đơn, bill nợ gửi khách

SPEC: mục 3 (`debt_payment_orders`), 4.5, 4.7, 5, 6, 7 (tablet, màn chủ số 4, 5, 8).
ADR: [0012](../adr/0012-thu-no-theo-don.md).
Thuật ngữ: **thu nợ theo đơn**, **đơn nợ đã trả**, **bill nợ**, **mẫu tin bill nợ** (`docs/glossary.md`).
File này là danh sách việc. Làm xong mục nào thì đánh dấu `[x]`. Đổi thiết kế thì sửa SPEC trước, rồi mới sửa plan.

## Mục tiêu

- Chủ xem được trong một ngày có bao nhiêu đơn ghi nợ, của những khách nào.
- Khách trả nợ cho **đúng đơn họ chọn** (kể cả trả đơn mới khi đơn cũ chưa trả), thay vì chỉ nhập một số tiền.
- Chủ gửi được bill nợ (ảnh có QR chuyển khoản) cho khách qua Zalo / Messenger.

## Quyết định (đã grill 25/12)

### Lọc theo ngày
- [x] Chỉ chủ. Ô chọn **một ngày** + nút nhanh Hôm nay / Hôm qua, dùng chung với Tất cả / Đang nợ / Đã ẩn. Mặc định không lọc ngày.
- [x] Lọc ngày ⇒ chỉ còn khách **có đơn ghi nợ trong ngày đó**; mỗi dòng hiện số đơn và tiền nợ của ngày đó cạnh dư nợ hiện tại.
      Thẻ tổng đổi thành "Tổng dư nợ ngày 24/12" = tổng đơn ghi nợ ngày đó còn chưa trả (330.000),
      kèm "Ghi nợ trong ngày 7 đơn · 420.000" và "Đã trả 1 đơn · 90.000" (chủ sửa 25/12).
- [x] Ngày của đơn = ngày **lúc ghi nợ** (`paid_at`, giờ VN). Chủ sửa đơn hay chuyển nợ thì đơn giữ ngày gốc (đơn đã chuyển hiện ở khách nhận).
- [x] Không có dòng "thu nợ trong ngày" (ở Sổ nợ lẫn báo cáo ngày); các lần thu xem trong Lịch sử nợ của khách.

### Thu nợ theo đơn (cửa một chiều)
- [x] **Chỉ chủ thu nợ.** Gỡ màn Thu nợ và nút / tab vào màn đó trên tablet, không gỡ gì khác (ghi nợ, gợi ý khách giữ nguyên).
      Đường thu nợ của tablet ở server (`op_debt_payment`) **để nguyên**, không sửa.
- [x] Màn thu nợ của chủ: danh sách đơn chưa trả có ô tick + nút **"Trả hết"** (tick mọi đơn). Số tiền = tổng các đơn đã tick, **không sửa được**.
      Mỗi lần thu trả trọn ít nhất 1 đơn; **không trả một phần đơn**. Chọn TM / CK như cũ.
- [x] Bảng mới `debt_payment_orders (payment_id, order_id, amount)`, mỗi đơn chỉ được trả một lần.
- [x] Migration gán các lần thu nợ cũ vào đơn theo **cũ nhất trước** (như `openDebtOrders`). Gán ra đơn trả dở ⇒ migration **dừng, báo lỗi**, xử lý tay.
      Thực tế không có đơn trả dở nên không làm giao diện cho đơn trả dở.
- [x] `orders.payment_method` của đơn nợ **giữ `debt`**. Báo cáo tính đơn nợ đã trả vào cột TM / CK (theo hình thức khách trả) **ở ca và ngày đã ghi nợ**;
      cột Nợ chỉ còn nợ chưa thu. Doanh thu không đổi.
- [x] Tiền mặt kỳ vọng:
      lần thu của chủ (`shift_id` null) bằng TM cộng vào két **ca đã ghi nợ từng đơn** (`paid_shift_id` của đơn), kể cả ca đã đóng; trả nhiều đơn ở nhiều ca thì chia theo tiền từng đơn.
      Lần thu cũ của nhân viên (`shift_id` có) vẫn tính vào ca thu như cũ, **không cộng lần hai** vào ca ghi nợ.
- [x] Chi tiết ca của chủ có dòng "Thu nợ TM sau khi đóng ca: +X đ (A12, B03)" để chủ hiểu vì sao đối soát khác lúc đóng. Không gửi lại Telegram đóng ca / tổng kết ngày.
- [x] Đơn nợ đã trả: chủ **không đổi được** tiền, hình thức thanh toán, khách ("Đơn đã được trả, không sửa được phần này").
      Sửa món không đổi tổng, ghi chú vẫn được. Chuyển nợ chỉ với đơn chưa trả.
- [x] Lịch sử nợ: đơn có nhãn **Chưa trả** / **Đã trả**; mỗi lần thu ghi "trả cho A12, B03". Telegram thu nợ kèm mã các đơn.

### Bill nợ
- [x] Chỉ chủ, nút "Gửi bill nợ" ở trang khách. Dư nợ = 0 ⇒ nút mờ, ghi "Khách đã trả hết".
- [x] **Ảnh** khổ dọc như bill 80mm: tên quán, tên khách, ngày lập; các **đơn chưa trả** (ngày, mã đơn, món kèm số lượng, tiền); **dư nợ** in đậm;
      **QR chuyển khoản** (VietQR của quán, số tiền = dư nợ, nội dung kiểu "Tra no Dung"). Không có danh sách các lần đã trả.
- [x] Luôn là toàn bộ dư nợ, không theo bộ lọc ngày.
- [x] Kèm dòng chữ từ **mẫu chung trong Cài đặt** (ô `{khach}`, `{du_no}`, `{quan}`); không sửa riêng từng lần gửi.
- [x] Chia sẻ qua bảng chia sẻ của hệ thống (Web Share API, ảnh + chữ) ⇒ chủ chọn Zalo / Messenger. Máy không hỗ trợ ⇒ nút "Tải ảnh".
      Không thêm plugin native.
- [x] Không ghi nhật ký, không Telegram khi gửi bill. Bill bán hàng giữ nguyên luật cũ (không in nợ, không in tên khách).

## Không làm

- Trả một phần đơn; giao diện cho đơn trả dở.
- Hủy lần thu nợ.
- Chọn khoảng ngày.
- Link web công khai cho bill; gửi thẳng Zalo / Messenger không qua bảng chia sẻ; plugin chia sẻ native.
- Sửa / từ chối `op_debt_payment` của tablet ở server.

## Ticket 1 — Figma (chặn mọi ticket khác)

Mỗi màn vẽ cả điện thoại và tablet.

- [x] Danh sách Sổ nợ có lọc ngày: chưa lọc, đang lọc (thẻ "Tổng dư nợ ngày 24/12", dòng khách có số đơn / tiền của ngày), ngày không có đơn nợ.
- [x] Thu nợ theo đơn: danh sách đơn có tick, "Trả hết", số tiền tự tính, chưa tick đơn nào, lỗi lưu.
- [x] Lịch sử nợ: nhãn Chưa trả / Đã trả, lần thu "trả cho …".
- [x] Bill nợ: ảnh bill (ít đơn, nhiều đơn), bảng xem trước + "Gửi" / "Tải ảnh", khách đã trả hết.
- [x] Cài đặt: mẫu tin bill nợ.
- [x] Chi tiết ca: dòng "Thu nợ TM sau khi đóng ca".
- [x] Chủ sửa đơn nợ đã trả: thông báo chặn.
- [x] Tablet: thanh tab không còn Thu nợ.
- [x] Chủ duyệt (25/12). Figma trang "Makaryo – Tablet", tiêu đề `BN-title` (y=96400): tablet BN1–BN18, điện thoại BNP1–BNP16.

## Ticket 2 — Dữ liệu + server — cửa một chiều (migration, đối soát)

Thứ tự deploy: **migration trước, frontend sau**.

- [x] Migration: bảng `debt_payment_orders` (khóa `order_id` duy nhất), RLS chỉ chủ đọc; gán lần thu cũ theo cũ nhất trước, gặp đơn trả dở thì `raise`.
- [x] Cột / setting mẫu tin bill nợ.
- [x] RPC `owner_record_debt_payment` nhận danh sách đơn thay cho số tiền: chỉ chủ; mọi đơn phải là đơn nợ của đúng khách, chưa trả, chưa xóa;
      số tiền tính ở server; idempotent; nhật ký + Telegram kèm mã đơn.
- [x] `owner_transfer_debt`: từ chối đơn đã trả. Chủ sửa / xóa đơn: từ chối đổi tiền, hình thức, khách và xóa đơn nợ đã trả.
- [x] `reconcile_shift`: cộng tiền mặt thu nợ của chủ vào ca ghi nợ của đơn; giữ cách tính lần thu có `shift_id`; trả thêm phần "thu nợ sau khi đóng ca".
- [x] Báo cáo (ca / ngày / nhân viên, tổng kết ngày): đơn nợ đã trả tính vào TM / CK.
- [x] Test SQL: tablet không đọc `debt_payment_orders`; trả đơn đã trả / đơn của khách khác / đơn đã xóa bị từ chối; migration với dữ liệu cũ;
      đối soát ca cũ tăng đúng, không cộng hai lần; báo cáo đổi Nợ → TM / CK; chuyển nợ / sửa / xóa đơn đã trả bị chặn.

Đã làm (migration `20261225000001_thu_no_theo_don.sql`, test `tests/db/thu-no-theo-don.test.ts`, ca `thu-no-theo-don` trong `reconcile-cases.json`):
- Gán lần thu cũ: `private.allocate_legacy_debt_payments()` (theo khách gốc, gồm khách đã gộp); trả dở / trả thừa ⇒ `raise`.
  Khôi phục file sao lưu trước 25/12 thì chạy tay hàm này (README). Không tự chạy trong script khôi phục: bản sao lưu mới
  có thể hợp lệ mà không có dòng nào (lần thu của tablet không gán đơn).
- Mẫu tin: `settings.debt_bill_message` (1–500 ký tự, có mặc định chứa `{khach}` `{du_no}` `{quan}`), chủ ghi thẳng bảng như cài đặt khác.
- RPC mới `owner_record_debt_payment(p_id, p_customer, p_order_ids, p_method)` ⇒ `{id, amount, order_codes, balance}`; bản cũ (số tiền) đã bỏ
  ⇒ **màn thu nợ hiện tại của chủ lỗi cho tới ticket 4**.
- Khóa đơn đã trả bằng trigger `lock_paid_debt_order` trên `orders` (chặn mọi đường sửa): "Đơn đã được trả, không sửa được phần này" / "… không xóa được".
- Đối soát: trường mới `debt_paid_after_close {cash, codes}` (`ReconcileResult`, optional trong `StoredReconcile`). Doanh thu theo hình thức dùng
  `private.revenue_method`; `bank_check` giữ nguyên (tiền CK về theo ngày thu).
- Telegram `debt_paid` có `order_codes` ⇒ dòng "Trả cho A12, B03".

## Ticket 3 — Domain — cửa hai chiều

- [x] Hàm thuần + test: lọc khách theo ngày ghi nợ (giờ VN), số đơn / tiền của ngày; tổng dư nợ của ngày (đơn ngày đó còn chưa trả), số khách còn nợ, số đơn / tiền đã trả của ngày; trạng thái đơn nợ; tổng tiền các đơn tick.
- [x] Bill nợ: dựng nội dung (đơn chưa trả, dư nợ, nội dung QR), điền mẫu tin. Test riêng cho phần thay ô `{…}` và chuỗi VietQR.
- [x] Vẽ ảnh bill nợ bằng bộ vẽ bill sẵn có (`src/print`), không đụng luật của bill bán hàng (test cũ vẫn xanh).
- [x] `fakeServer`: thu nợ theo đơn, chặn sửa đơn đã trả, đối soát mới.

Đã làm:
- `src/domain/debt.ts`: `debtDay` (lọc ngày ⇒ `byCustomer` theo khách gốc + số liệu thẻ tổng), `filterDebtRows(rows, filter, query, day?)`,
  `paidDebtOrderIds` / `debtOrderStatus` / `DEBT_ORDER_STATUS_LABEL`, `unpaidDebtOrders` (cũ nhất trước), `pickedDebtTotal`, `debtPickProblem`,
  `paymentOrderCodes` + `paidForText` ("trả cho A12, B03"). `openDebtOrders` / `debtPaymentProblem` (trừ dần) còn cho màn Thu nợ của tablet, bỏ ở ticket 4.
- `src/domain/debtBill.ts`: `buildDebtBill` (dư nợ = tổng đơn chưa trả, nội dung QR "Tra no <tên>"), `fillDebtBillMessage`. `bankNote` chuyển từ `print/vietqr` sang `domain/text`.
- `src/print/debtBill.ts`: `layoutDebtBill` theo ảnh BN11/BN12 (tên quán / SĐT / địa chỉ / QR lấy từ Mẫu in, không theo công tắc của bill bán hàng); vẽ bằng `renderTicket`.
- `fakeServer.ownerDebtPayment` + `debtPaymentOrders` (như RPC, cùng chữ lỗi). Không cần thêm "chặn sửa đơn đã trả" / "đối soát":
  `fakeServer` chỉ đóng vai tablet (`sync_push`), tablet không sửa được đơn đã thanh toán và không có đường sửa đơn / đối soát của chủ.

## Ticket 4 — UI — cửa hai chiều

- [x] Sổ nợ: lọc ngày; thu nợ theo đơn; Lịch sử nợ có nhãn; nút Gửi bill nợ (Web Share + Tải ảnh).
- [x] Cài đặt: mẫu tin bill nợ. Chi tiết ca: dòng thu nợ sau khi đóng ca. Sửa đơn: thông báo chặn.
- [x] Tablet: gỡ màn Thu nợ và tab / nút vào.
- [x] Cypress: lọc ngày; trả đơn mới khi đơn cũ chưa trả; "Trả hết"; ca cũ tăng tiền mặt kỳ vọng; bill nợ hiện đúng đơn và dư nợ; tablet không còn Thu nợ.
- [x] `npm run check`, `npm run test:db`, `npm run test:e2e`.

Đã làm:
- `src/owner/debts`: `DebtPages` (chip ngày `debt-day-*`, thẻ `DayCard`, dòng khách có số đơn / tiền của ngày; thẻ Thu nợ `CollectForm` thay ô nhập tiền,
  mã lần thu giữ nguyên khi bấm lại sau lỗi; Lịch sử nợ nhãn Chưa trả / Đã trả, đơn đã trả có ô khóa, lần thu "trả cho …"),
  `DebtBillSheet` (ảnh vẽ bằng `layoutDebtBill`, Web Share có ảnh ⇒ "Gửi" + "Tải ảnh", không có ⇒ chỉ "Tải ảnh" và chép sẵn tin),
  `DebtMessagePage` (Cài đặt → Mẫu tin bill nợ, chip chèn ô, xem thử). `api.ts`: `loadDebtDay`, đơn `paid` / `lines`, lần thu `codes`, RPC mới, mẫu tin.
- Mẫu tin không để trống được (server: 1–500 ký tự), khác Figma BN14 ("để trống ⇒ chỉ gửi ảnh").
- Sửa đơn nợ đã trả: thẻ khóa thay chỗ chọn hình thức / khách; `editProblem` chặn đổi tổng ("Bỏ bớt món / Thêm món cho bằng tổng cũ").
- Chi tiết ca: `rep-cash-debt-after-close`. Tablet: bỏ `DebtScreen`, `DebtDetails`, `loadDebtHistory`; `openDebtOrders` / `debtPaymentProblem` bỏ khỏi domain.
  `pos.recordDebtPayment` (op `debt_payment`) còn trong `src/pos` nhưng không màn nào gọi.
- Cypress: task `db:backdate-paid` để thử lọc hôm qua. Cả bộ e2e xanh trừ A4c (PIN: "Còn 3 lần" thay vì 4), lỗi này có sẵn trên main trước ticket.

## Tiêu chí xong

- Chọn một ngày ⇒ thấy đúng số đơn nợ và khách nợ của ngày đó.
- Khách trả được bất kỳ đơn nào; đơn đã trả không bị trả lại, không chuyển nợ, không đổi tiền / hình thức / khách được.
- Dư nợ mọi khách trước và sau migration bằng nhau.
- Đơn nợ trả bằng TM làm tăng tiền mặt kỳ vọng của ca đã ghi nợ, đúng một lần; báo cáo ca đó đổi Nợ thành TM / CK, doanh thu không đổi.
- Chủ gửi được ảnh bill nợ có QR đúng số dư nợ qua bảng chia sẻ của điện thoại.
- Tablet không còn màn Thu nợ.
