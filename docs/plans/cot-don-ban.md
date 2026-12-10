# Plan: Cột đơn + bàn bên trái — kiểu ZaPOS

Màn Bán hàng trên tablet đổi theo phần "Bàn & đơn" của đề xuất ZaPOS (Figma ZP1–ZP6):

- Dải thẻ **hàng đợi** nằm ngang ở đầu màn ⇒ **cột bên trái**, chia 3 mục **Mang về / Tại chỗ / Đơn ship**. Mục Tại chỗ là **lưới bàn**.
- Sidebar ⇒ **thanh tab trên cùng**, để lấy lại chiều ngang.
- Thêm danh sách **bàn theo quầy**. Đơn Tại chỗ bắt buộc có bàn.

Làm xong mục nào thì đánh dấu `[x]`. Đổi thiết kế thì sửa SPEC trước, rồi mới sửa plan.

## Mục tiêu

- Nhân viên nhìn một cột là biết bàn nào đang có khách, bàn nào chờ ra món hay chờ thanh toán, và đơn mang về / ship nào đang chờ.
- Thực đơn và giỏ được thêm chiều cao, vì bỏ dải ngang.

## Quyết định (đã grill 09/12)

### Phạm vi

- [x] Chỉ màn Bán hàng của laodai. ZaPOS chỉ là mẫu bố cục, không đụng bản clone cho khách mới.

### Tablet (≥ 768px)

- [x] **Bỏ sidebar 240px. Thêm thanh tab trên cùng**, gồm:
  - tên quầy, nhân viên, ca đang mở;
  - các tab Bán hàng / Thu nợ / Chi tiền / Đóng ca;
  - Chế độ chủ, máy in, trạng thái kết nối.

  Màn thanh toán vẫn chiếm trọn màn hình như cũ.
- [x] **Cột đơn bên trái** (giao diện y như ZP1–ZP6, chủ chốt 10/12):
  - thẻ trắng "Bàn & đơn" rộng 268px, cách mép 12px trên nền xám, cuộn dọc riêng, đứng trước cột nhóm món;
  - đầu thẻ: tiêu đề "Bàn & đơn" + chú thích màu Trống / Chờ ra món / Chờ thanh toán;
  - bỏ dải ngang "Đơn đang mở" và bộ lọc Tất cả / Chờ ra món / Chờ thanh toán;
  - thực đơn hẹp lại cho vừa (giỏ giữ nguyên 380px).
- [x] **Ba mục xếp chồng**, mỗi mục có tiêu đề kèm số **đơn**: **Mang về (N)**, **Tại chỗ (N)**, **Đơn ship (N)**.
  - Bấm tiêu đề để thu gọn / mở ra. Mục nào đang thu gọn thì máy nhớ (localStorage).
  - Mục thu gọn là thanh xám (như "Tầng 2" của ZP): tên mục bên trái, tóm tắt bên phải ("3 đơn · 2 chờ ra món").
  - Mục rỗng vẫn hiện tiêu đề "(0)" kèm một dòng xám "Chưa có đơn". Tại chỗ thì luôn hiện lưới bàn.
  - Trong mỗi mục: đơn chờ ra món trước, đơn chờ thanh toán sau, đơn cũ nhất lên trước (giống `buildQueue` hiện giờ).
- [x] **Ô** (một kiểu cho cả 3 mục): lưới 4 cột, ô 56×52, góc bo 10.
  - Dòng trên: tên bàn (Tại chỗ) hoặc mã đơn không có `#` (Mang về, Ship: `S05`, `M2T`). Dòng dưới: "số món · tổng rút gọn" (`2 · 59k`); ô trống ghi "trống".

  | Trạng thái | Nền | Chữ |
  |---|---|---|
  | Trống | xám `#f6f6f6` | tên đen, "trống" xám nhạt |
  | Chờ ra món | cam nhạt `#ffeee7` | cam đậm `#c2380a` |
  | Chờ thanh toán | xanh nhạt `#e8efff` | xanh `#1d4ed8` |
  | Đang chọn | cam đặc `#fe4e10` | trắng |

  - **Không** có đồng hồ chờ, nhãn, badge ship trên ô. Không có nút lọc / nút "+" như ZP.
  - Hiệu ứng vào / ra / "Đã thanh toán" của thẻ cũ áp cho ô.
- [x] **Bấm ô bàn**:
  - ô có đơn ⇒ mở đơn đó trong giỏ;
  - ô trống ⇒ giỏ thành đơn mới, Tại chỗ, gán sẵn bàn đó;
  - bấm lại ô đang chọn, hoặc ✕ trong giỏ ⇒ bỏ chọn.
- [x] Giữ nguyên các hành vi còn lại của hàng đợi: chọn / bỏ chọn đơn, cuộn để đơn đang chọn luôn nằm trong tầm nhìn, ẩn thẻ của đơn đang thu tiền ngay.

### Điện thoại

- [x] Giữ dải thẻ cuộn ngang. Chip lọc đổi thành **Tất cả / Mang về / Tại chỗ / Ship**, kèm số đếm. Không có lưới bàn.

### Bàn

- [x] Thêm bảng `tables` (thuộc quầy `tablet_profile_id`) với tên, thứ tự, `active`. Các máy dùng chung một quầy thấy cùng một lưới bàn.
- [x] **Mọi quầy luôn có bàn**:
  - migration tạo 12 bàn tên "1"–"12" cho mọi quầy đang có;
  - quầy mới tạo cũng tự có 12 bàn;
  - chặn ẩn bàn cuối cùng ("Quầy cần ít nhất 1 bàn").
- [x] Đơn lưu **tên** bàn vào cột `orders.table_no` có sẵn, không thêm khóa ngoại. Ô bàn "có khách" khi có đơn đang mở trùng tên bàn.
- [x] Thẻ đơn điện thoại và phiếu in hiện "Bàn 3 · nhãn". Ô **nhãn** (`label`) giữ riêng cho mọi loại đơn.

### Giỏ (tablet + điện thoại)

- [x] Bỏ ô gõ bàn tự do, thay bằng nút **"Bàn X"**. Nút mở bảng chọn dạng lưới 4 cột (cùng kiểu ô ở trên; bàn đang chọn cam đặc). Bàn đang có đơn vẫn chọn được, dòng dưới ghi "có đơn". Không có "Không bàn".
- [x] **Tự gán bàn**:
  - Khi đơn thành Tại chỗ (mặc định của quầy, hoặc bấm nút Tại chỗ) ⇒ gán **bàn trống đầu tiên** theo thứ tự chủ đặt. "Trống" là không có đơn đang mở nào mà máy này thấy.
  - Đơn tạo từ ô bàn ⇒ dùng bàn đó.
- [x] Hết bàn trống ⇒ nút bàn đỏ "Chọn bàn". **Tạo đơn / Thanh toán bị chặn** cho tới khi chọn bàn.
- [x] Đổi sang Mang về hoặc Ship ⇒ xóa bàn.
- [x] Chuyển bàn = mở đơn rồi chọn bàn khác (sửa đơn bình thường, có nhật ký).
- [x] Luật "Tại chỗ phải có bàn" **chỉ kiểm ở giỏ**. Hợp đồng ghi đơn và `sync_push` không đổi, để đơn offline không bị từ chối khi đồng bộ.

### Màn chủ

- [x] **Sửa quầy** thêm card **Bàn**:
  - chip tên bàn theo thứ tự;
  - "Thêm bàn", và "Thêm nhanh n bàn" (đặt tên tiếp theo số);
  - bấm chip để đổi tên / ẩn. Bàn đã có thì chỉ ẩn, không xóa.
- ~~**Sửa đơn**: ô chọn bàn~~ — bỏ (chủ chốt 10/12): Sửa đơn của chủ chưa từng có ô bàn, RPC `owner_edit_order` không nhận `table_no`, và chỉ sửa đơn đã thanh toán ⇒ đổi bàn ít giá trị, không đáng sửa RPC (cửa một chiều).

## Không làm

- Khu / tầng, gộp / tách bàn, sơ đồ bàn kéo thả, tạm tính.
- Một bàn có nhiều đơn, hai máy offline gán trùng bàn: không xử lý gì thêm (ô bàn lấy đơn cũ nhất).
- Đơn Tại chỗ cũ không có bàn: không xử lý (hiện đã đóng hết đơn).
- Khóa ngoại `orders.table_id`, sửa `sync_push`.
- Lưới bàn trên điện thoại.
- Đổi bàn ở màn Sửa đơn của chủ (xem mục Màn chủ).
- Thực đơn (cột nhóm, danh sách dòng), bảng giao hàng, thanh toán: không đổi.

## Rủi ro chấp nhận

- Chủ đổi tên bàn khi đang có đơn mở ⇒ đơn đó không còn khớp ô nào cho tới khi đóng đơn.
- Tự gán bàn chỉ dựa trên đơn mà máy này thấy ⇒ hai máy offline có thể gán trùng.

## Ticket 1 — Figma (chặn mọi ticket khác)

Vẽ trên trang Tablet của file laodai, qua trình duyệt (`figma` global). Clone MD1 / MDP1 / frame Sửa quầy, Sửa đơn hiện có. Bố cục và màu cột trái lấy từ ZP1–ZP6.
Dùng dữ liệu laodai thật: 12 bàn, món cơm gà / xôi.

Đã vẽ (trang Tablet, từ y=77000): CD1–CD8 tablet, CDP1–CDP3 điện thoại, CDO1–CDO4 + CDOP1–CDOP2 màn chủ. Chủ duyệt 10/12.

- [x] Tablet 1280×800:
  1. Bình thường: thanh tab trên, cột có đủ 3 mục, bàn ở nhiều trạng thái, không chọn đơn.
  2. Chọn một bàn đang có đơn (giỏ có đơn, ô viền cam).
  3. Bấm bàn trống ⇒ đơn mới Tại chỗ + bàn.
  4. Chọn thẻ Mang về / Ship.
  5. Giỏ: bảng chọn bàn đang mở.
  6. Hết bàn trống: nút "Chọn bàn" đỏ, nút Tạo đơn bị khóa.
  7. Một mục đang thu gọn + một mục rỗng.
- [x] Điện thoại 390×844:
  - dải ngang với chip loại đơn;
  - giỏ có nút bàn;
  - bảng chọn bàn.
- [x] Màn chủ (tablet + điện thoại):
  - Sửa quầy: card Bàn (thường, đang thêm nhanh, chặn ẩn bàn cuối);
  - Sửa đơn: ô chọn bàn.
- [x] Chủ duyệt.

## Ticket 2 — Dữ liệu + tài liệu — cửa một chiều (migration, RLS)

Thứ tự deploy: **migration trước, frontend sau**. Frontend cũ không đọc `tables` nên migration không phá máy chưa cập nhật.

- [x] Migration bảng `tables`:
  - cột `id`, `tablet_profile_id`, `name` (≤ 10 ký tự như `table_no`), `sort`, `active`;
  - tên không trùng trong một quầy (chỉ xét bàn đang `active`);
  - seed 12 bàn cho mọi quầy đang có.
- [x] Quầy mới tự có 12 bàn: tạo cùng lúc với quầy (trigger hoặc trong RPC tạo quầy).
- [x] RLS:
  - tablet chỉ đọc bàn của quầy mình;
  - chỉ `owner` được thêm / sửa;
  - `audit_log` + `live_pulse` giống các bảng cài đặt khác.
- [x] Đọc `tables` trong catalog tablet ([catalog.ts](../../src/pos/catalog.ts)) và màn chủ ([api.ts](../../src/owner/settings/api.ts)). Cập nhật types, seed.
- [x] ADR: bàn theo quầy, lưu tên vào `table_no` thay vì khóa ngoại, luật bắt buộc bàn chỉ ở UI.
- [x] Glossary:
  - thêm "Bàn", "Ô bàn", "Cột đơn";
  - sửa "Hàng đợi" (cột trái trên tablet, 3 mục theo loại đơn);
  - sửa các dòng còn nói "điểm bán" (Đơn, Hết món, Bán chạy, Tag món) theo code đã gộp vào quầy.
- [x] SPEC: mục 4.3 hàng đợi, mục giỏ (Tại chỗ / bàn), mô hình dữ liệu. Gạch "Sơ đồ bàn" ở mục để sau.
- [x] `tests/db/`:
  - tablet chỉ đọc được bàn của quầy mình;
  - tablet / anon không ghi được;
  - seed 12 bàn đúng;
  - quầy mới có 12 bàn;
  - có nhật ký.

## Ticket 3 — Thanh tab trên cùng thay sidebar (tablet) — cửa hai chiều

- [x] [TabletHome.tsx](../../src/tablet/TabletHome.tsx): sidebar ⇒ thanh trên cùng. Giữ `data-testid` của các mục menu.
- [x] Các màn Thu nợ / Chi tiền / Đóng ca chạy đúng dưới thanh mới. Màn thanh toán vẫn toàn màn hình.
- [x] Sửa test và Cypress đang dựa vào sidebar.

## Ticket 4 — Cột đơn + bàn bên trái, chip điện thoại — cửa hai chiều

- [x] Phần domain thuần (`src/domain/queue.ts`):
  - chia đơn theo loại (Mang về / Tại chỗ / Ship), giữ thứ tự cũ;
  - ghép đơn vào ô bàn theo tên (`table_no` ↔ `tables.name`);
  - chip lọc loại đơn cho điện thoại.

  Có unit test.
- [x] [QueueStrip.tsx](../../src/tablet/QueueStrip.tsx) / [SalesScreen.tsx](../../src/tablet/SalesScreen.tsx):
  - tablet: thẻ "Bàn & đơn" 268px, 3 mục thu gọn được (localStorage), ô 56×52 cho cả bàn và đơn Mang về / Ship;
  - điện thoại: chip mới.
- [x] Bấm ô bàn trống ⇒ mở giỏ đơn mới với bàn đó.
- [x] Giữ `data-testid` `queue-*` cũ khi còn nghĩa. Thêm id cho mục (`queue-section-*`) và ô bàn (`table-cell-*`).
- [x] Sửa `TabletFlow.test.tsx`, Cypress `c-sales` và các spec dùng `queue-filter-*`.

Ghi chú khi làm (10/12):

- Đơn Tại chỗ không khớp ô bàn nào (không bàn, bàn đã đổi tên / ẩn, đơn thứ hai cùng bàn) hiện thành ô đơn (mã đơn) sau lưới bàn, để vẫn mở được.
- Giỏ chỉ **hiện** "Bàn X" (chưa đổi được); nút chọn bàn, tự gán bàn, chặn khi thiếu bàn là ticket 5.
- Ô không có đồng hồ chờ: phút chờ nằm ở `data-wait` cho test. Mã đơn ở ô bàn và nhãn chỉ có cho trình đọc màn hình.
- Thẻ điện thoại bỏ huy hiệu ship ẩn (`queue-ship-*`), chỉ còn icon xe như trước.

## Ticket 5 — Bàn trong giỏ — cửa hai chiều

- [x] Phần domain thuần ([tables.ts](../../src/domain/tables.ts), [cart.ts](../../src/domain/cart.ts)):
  - chọn bàn trống đầu tiên;
  - Tại chỗ mà thiếu bàn ⇒ chặn Tạo đơn / Thanh toán.

  Có unit test.
- [x] [OrderEditor.tsx](../../src/tablet/OrderEditor.tsx) / giỏ:
  - nút "Bàn X" + bảng chọn bàn (tablet và điện thoại);
  - tự gán bàn khi đơn thành Tại chỗ, xóa bàn khi đổi sang Mang về / Ship;
  - nút "Chọn bàn" đỏ khi hết bàn trống.
- [x] Bỏ ô gõ bàn tự do. Ô nhãn giữ nguyên.
- [x] Phiếu bếp / bill in "Bàn X". Kiểm `src/print/layout.ts`.
- [x] Test: unit, `TabletFlow.test.tsx`, Cypress tạo đơn Tại chỗ / chuyển bàn.

Ghi chú khi làm (10/12):

- Phiếu in đã có "Bàn X · nhãn" từ trước (`labelText` trong `layout.ts`, có test): không phải sửa.
- Tablet: bảng chọn bàn là khung ngay dưới nút bàn trong giỏ (CD6). Điện thoại: sheet (CDP3).
- Bảng chọn bàn tô màu theo đơn đang mở (chờ ra món cam, chờ thanh toán xanh). Đơn đang sửa không tính là "có đơn" ở bàn của chính nó.
- Danh mục trên máy chưa có bàn nào (bản lưu từ trước migration) ⇒ ẩn nút bàn, không chặn: tránh khóa cứng giỏ.
- Đơn mới mở từ ô bàn, đổi sang bàn khác trong giỏ ⇒ ô đang chọn ở cột đơn đổi theo.
- Sửa đơn đã lưu (chuyển bàn, đổi loại đơn) vẫn tự lưu như cũ; chỉ Tạo đơn / Thanh toán bị chặn khi thiếu bàn.

## Ticket 6 — Màn chủ: card Bàn — cửa hai chiều

- [x] Sửa quầy: card Bàn (chip, thêm bàn, thêm nhanh n bàn, đổi tên, ẩn, chặn ẩn bàn cuối).
- ~~Sửa đơn: ô chọn bàn~~ — bỏ, xem mục Màn chủ.
- [x] Test: unit ([tables.test.ts](../../src/domain/tables.test.ts), [TablesCard.test.tsx](../../src/owner/settings/TablesCard.test.tsx)), Cypress `m-settings`.

Ghi chú khi làm (10/12):

- Card Bàn **ghi ngay** từng thao tác (không chờ Lưu quầy); Enter trong ô tên bàn chỉ lưu bàn.
- Quầy chưa lưu: card chỉ ghi chú "Quầy mới tự có 12 bàn". Bàn đã ẩn mà tên trùng bàn đang dùng thì không hiện lại được (báo lỗi).
- "Thêm bàn" gợi ý tên số kế tiếp, sửa được. Thêm nhanh tối đa 30 bàn một lần.
- Rà plan sau ticket 6: nhật ký sửa đơn thêm dòng "Bàn: 3 → 5" (chuyển bàn), nhật ký cài đặt ghi "Bàn “VIP”" thay cho tên bảng `tables`. Badge DONE trên các frame CD / CDP / CDO; CDO4 / CDOP2 (Sửa đơn) gắn badge "BỎ".

## Tiêu chí xong

- `npm run check` xanh. `npm run test:db` xanh (T2). `npm run test:e2e` xanh.
- Tablet:
  - không còn sidebar;
  - cột trái có 3 mục, lưới 12 bàn đúng trạng thái;
  - bấm bàn trống tạo được đơn Tại chỗ có bàn;
  - hết bàn trống thì bị chặn.
- Điện thoại: chip loại đơn lọc đúng; giỏ chọn được bàn.
- Chủ: thêm / đổi tên / ẩn bàn.
- Mọi frame Ticket 1 có badge DONE.
