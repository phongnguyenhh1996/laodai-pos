# Plan: Sổ nợ quản lý khách (sửa, ẩn, đơn đã mua)

SPEC: mục 3 (`customers`), 7 (màn chủ số 5).
Thuật ngữ: **khách nợ**, **khách ẩn**, **đơn đã mua** (`docs/glossary.md`).
File này là danh sách việc. Làm xong mục nào thì đánh dấu `[x]`. Đổi thiết kế thì sửa SPEC trước, rồi mới sửa plan.

## Mục tiêu

Sổ nợ đã liệt kê mọi khách (cả khách ship) nhưng chủ không sửa được tên / SĐT gõ sai, không xem được khách mua gì, không dọn được khách thừa.
Bổ sung ba việc đó vào Sổ nợ; chủ vẫn vào đúng chỗ đã quen.

## Quyết định (đã grill 15/12)

- [x] **Không tạo trang mới**: giữ tên và vị trí mục "Sổ nợ", thu nợ và chuyển nợ như cũ. Chỉ chủ dùng.
- [x] **Sửa khách**: tên (bắt buộc), mô tả, SĐT, địa chỉ; có nhật ký trước / sau. Đơn cũ và bill in lại hiện tên, SĐT mới;
      địa chỉ giao của đơn cũ giữ nguyên.
- [x] Địa chỉ vẫn là "địa chỉ giao gần nhất": đơn ship sau có địa chỉ mới thì ghi đè cả địa chỉ chủ đã sửa.
- [x] SĐT trùng khách khác ⇒ **cảnh báo, vẫn cho lưu**.
- [x] Danh sách: lọc **Tất cả** (mặc định, không gồm khách ẩn) / **Đang nợ** / **Đã ẩn**; vẫn xếp nợ nhiều nhất trước.
      Khách chưa từng nợ hiện mô tả + SĐT, không ghi "Đã trả hết".
- [x] **Ẩn khách** chỉ khi dư nợ = 0. Khách ẩn không hiện ở gợi ý của nhân viên (ship, ghi nợ, thu nợ), danh sách nhận chuyển nợ,
      chỗ chọn khách khi chủ sửa đơn. Đơn cũ và báo cáo không đổi. Chủ bấm "Hiện lại" lúc nào cũng được.
- [x] Máy chưa kịp cập nhật vẫn lưu đơn cho khách ẩn ⇒ nhận đơn, khách **tự hiện lại**.
- [x] Trang khách: "Lịch sử" đổi thành **"Lịch sử nợ"** (nội dung và chọn để chuyển nợ như cũ), thêm thẻ **"Đơn đã mua"**: số đơn, tổng tiền
      từ trước đến nay (gồm phí ship), lần mua gần nhất; 20 đơn mới nhất + "Xem thêm"; bấm đơn ⇒ chi tiết đơn. Đơn ghi nợ có nhãn "Nợ".
      Ghi rõ "chỉ tính đơn ship và ghi nợ" vì đơn khác không gắn khách.

## Không làm

- Gộp khách trùng: chuyển nợ sang khách đúng rồi ẩn khách thừa.
- Nút thêm khách ở Sổ nợ; xóa khách.
- Nhân viên sửa khách trên tablet.
- Gắn khách vào đơn tại chỗ / mang về trả tiền ngay.

## Ticket 1 — Figma (chặn mọi ticket khác)

Mỗi màn vẽ cả điện thoại và tablet. Đã vẽ 15/12 ở trang "Makaryo – Tablet", y = 87000: tablet SN1–SN15, điện thoại SNP1–SNP15 (cùng số là cùng trạng thái).

- [x] Danh sách (SN1–SN5): 3 nút lọc; dòng khách đang nợ / đã trả hết / chưa từng nợ / đã ẩn; lọc không có khách nào.
- [x] Trang khách (SN6–SN9): nút Sửa, "Lịch sử nợ", "Đơn đã mua" (có đơn, chưa có đơn, "Xem thêm").
- [x] Bảng sửa khách (SN10–SN13): bình thường, thiếu tên, cảnh báo SĐT trùng, lỗi lưu.
- [x] Ẩn khách (SN14–SN15, trang khách đã ẩn SN9): hỏi lại trước khi ẩn; còn nợ thì không ẩn được kèm lý do; trang khách đã ẩn có nút "Hiện lại".
- [x] Chủ duyệt (15/12).

## Ticket 2 — Dữ liệu + server — cửa một chiều (migration)

Thứ tự deploy: **migration trước, frontend sau** (frontend đọc cột mới `hidden_at`).

- [x] Migration: `customers.hidden_at timestamptz null`.
- [x] RPC `owner_update_customer`: chỉ chủ; tên không trống; cắt khoảng trắng, ô trống = null; giới hạn độ dài như lúc tạo khách. Nhật ký `customer_update`.
- [x] RPC `owner_set_customer_hidden`: chỉ chủ; từ chối ẩn khi dư nợ khác 0, kiểm ở server. Nhật ký `customer_hide` / `customer_unhide`.
- [x] Tự hiện lại bằng trigger trên `orders`, để mọi đường ghi (`sync_push`, chủ sửa đơn, chuyển nợ) đều đúng mà không sửa từng hàm. Chạy khi:
      đơn vừa được gắn khách ẩn; hoặc đơn của khách ẩn vừa thành ghi nợ; hoặc đơn ghi nợ của khách ẩn đổi tổng tiền.
      Sửa thứ khác trong đơn cũ thì khách vẫn ẩn. Có nhật ký `customer_unhide`.
- [x] RPC `owner_customer_stats`: chỉ chủ; số đơn, tổng tiền, lần mua gần nhất của đơn `paid`. Tính ở server để không bị giới hạn số dòng tải về.
- [x] Test SQL: tablet gọi 3 RPC đều bị từ chối; ẩn khi còn nợ bị từ chối; từng trường hợp tự hiện lại; sửa đơn cũ không làm hiện lại;
      nhật ký đủ trước / sau; đơn xóa không tính vào thống kê.

## Ticket 3 — Domain + gợi ý khách — cửa hai chiều

- [x] `Customer.hidden_at`; tải cột này ở `pos/catalog.ts` và `owner/debts/api.ts`, `owner/orders/api.ts` (chỗ chọn khách khi chủ sửa đơn); fixtures và `fakeServer` (gồm luật tự hiện lại).
- [x] Bỏ khách ẩn ở `suggestCustomers`. Sổ nợ của chủ vẫn phải tìm được trong bộ lọc "Đã ẩn".
- [x] `autoNewCustomer`: gõ tên trùng khách ẩn ⇒ tạo khách mới (không tự lấy lại khách ẩn).
- [x] Hàm thuần + test: lọc danh sách, dòng phụ của khách, tìm khách trùng SĐT (so phần chữ số).
- [x] Nhật ký (`domain/audit.ts`, `owner/log/visual.ts`): nhãn và mô tả cho `customer_update`, `customer_hide`, `customer_unhide`,
      và `customer_address` (đã ghi từ trước nhưng chưa có nhãn); thêm vào nhóm "Nợ".

## Ticket 4 — UI Sổ nợ — cửa hai chiều

- [x] Danh sách: 3 nút lọc, dòng phụ đúng, không còn "Đã trả hết" cho khách chưa từng nợ.
- [x] Trang khách: sửa, ẩn / hiện lại, "Lịch sử nợ", "Đơn đã mua" với "Xem thêm".
- [x] Danh sách nhận chuyển nợ bỏ khách ẩn.
- [x] Cypress: sửa SĐT rồi tablet thấy số mới; ẩn khách rồi tablet không gợi ý; hiện lại; mở đơn từ "Đơn đã mua".
- [x] `npm run check`, `npm run test:db`, `npm run test:e2e`.

## Tiêu chí xong

- Chủ sửa tên / SĐT / địa chỉ ở Sổ nợ ⇒ tablet và bill in lại dùng thông tin mới, Nhật ký có trước / sau.
- Khách còn nợ không ẩn được. Khách ẩn biến mất khỏi mọi chỗ chọn khách, tổng dư nợ và báo cáo không đổi.
- Không có lúc nào một khách đang nợ lại bị ẩn.
- Trang khách hiện đúng số đơn, tổng tiền, lần mua gần nhất và mở được từng đơn.
- Thu nợ và chuyển nợ hoạt động như trước.
