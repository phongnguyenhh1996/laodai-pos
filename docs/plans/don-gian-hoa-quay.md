# Plan: Đơn giản hóa điểm bán / quầy

Quyết định kiến trúc: [ADR 0009](../adr/0009-mot-khai-niem-quay.md). Glossary và SPEC sửa ở ticket 5.
File này là danh sách việc. Làm xong mục nào thì đánh dấu `[x]`. Đổi thiết kế thì sửa SPEC trước, rồi mới sửa plan.

## Mục tiêu

Hiện có ba khái niệm chồng nhau: **điểm bán** (`points`), **menu** (`menus`) và **quầy** (`tablet_profiles.point_ids`).
Thực tế production (09/12) chỉ dùng **1 quầy = 1 điểm bán = 1 menu**: 107 đơn đều ở Cơm gà / quầy "Lão Đại Quán",
code đã chỉ lấy điểm bán đầu tiên của quầy. Gộp lại còn một khái niệm **Quầy**.

## Quyết định (đã grill 09/12)

- [x] Chỉ còn **Quầy**: tên, đúng **1 menu**, loại đơn mặc định, số mặc định đầu ca, công tắc in, ca. Bỏ "Điểm bán" khỏi UI, glossary, SPEC, DB.
- [x] Menu vẫn là bảng riêng, nhiều quầy dùng chung được.
- [x] Mỗi máy cố định một quầy. Bỏ kịch bản "sáng xôi, trưa cơm gà dùng lại tablet" khỏi SPEC (hiện chỉ bán trưa cơm gà).
- [x] Nhiều máy dùng chung một quầy: giữ như hiện nay.
- [x] Hết món theo quầy.
- [x] Xóa cứng phần xôi (chưa từng có đơn): quầy "Chi nhánh Xôi" + tài khoản máy của nó, điểm bán Xôi A / Xôi B / Nước,
      menu Xôi + Nước cùng món / topping / combo. Món nước đã có trong menu Cơm gà.
- [x] Giữ tên bảng `tablet_profiles`; thêm `menu_id`, `default_dine_type`; bỏ `points`, `point_ids`, `orders.point_id`, `sold_out.point_id`.
      Quầy của đơn = `orders.tablet_profile_id`.
- [x] Bill bỏ dòng tên điểm bán (đã có tên quán trong mẫu in); mẫu in bỏ công tắc "Điểm bán".
- [x] Tin Telegram từng đơn bỏ đuôi "– <điểm bán>".
- [x] Báo cáo, tổng kết Telegram, thẻ màn chủ: "theo quầy", **chỉ hiện khi ≥ 2 quầy**. Bộ lọc báo cáo cũng vậy.
- [x] Cài đặt: bỏ trang "Điểm bán"; form quầy thêm **Menu** (chọn 1) và **Loại đơn mặc định** (Tại chỗ / Mang về).
- [x] Sao lưu bằng tay ngay trước khi push migration lên cloud.

## Không làm

- Đổi tên bảng `tablet_profiles` (xem ADR 0009).
- Màn / nút "Đổi quầy" cho một máy. Cần thì kích hoạt lại như hiện nay.
- Nhiều menu trong một quầy, đổi menu giữa ca.
- Sơ đồ bàn, báo cáo mới.

## Ticket 1 — Figma — chặn mọi ticket khác

- [x] Frame form quầy: thêm ô Menu, Loại đơn mặc định; bỏ phần "Điểm bán ở quầy này".
- [x] Frame danh sách cài đặt: bỏ mục "Điểm bán"; mô tả thẻ Quầy / Menu không nhắc điểm bán.
- [x] Chủ duyệt (09/12). Frame QD1–QD4 (tablet) + QDP1–QDP2 (điện thoại), trang "Makaryo – Tablet", y = 74800.

## Ticket 2 — Dữ liệu + server — cửa một chiều (xóa cột, RLS, `sync_push`)

Thứ tự deploy: **sao lưu bằng tay → migration → frontend** (frontend cũ sẽ lỗi trong lúc chờ deploy; push cả hai cùng lúc, ngoài giờ bán).

- [x] Migration 1: `tablet_profiles.menu_id` (not null, → `menus`), `default_dine_type`; điền từ điểm bán đầu tiên của `point_ids`.
- [x] Migration 1: xóa dữ liệu xôi. Trước khi xóa, `raise exception` nếu còn đơn / ca / nhật ký / lệnh in trỏ tới quầy hoặc điểm bán bị xóa.
      Xóa tài khoản auth của quầy bị xóa. Riêng 2 dòng nhật ký `tablet_login` / `owner_mode` của quầy …302 được xóa cùng (chủ đồng ý 09/12).
- [x] `sold_out`: bỏ `point_id`, khóa theo `tablet_profile_id` (sửa unique / index).
- [x] `orders`: bỏ `point_id`; sửa `sync_push` (tạo / sửa đơn), `orderWrite.ts`, fake server, `RejectReason` liên quan.
      Client cũ còn gửi `point_id` thì server bỏ qua (có ca hợp đồng).
- [x] Sửa RPC đọc theo điểm bán: `sold_out_today`, `print_doc`, dashboard / báo cáo (`by_point` → `by_profile`), tổng kết ngày, tin đơn ship.
      `menu_sales` không đọc điểm bán, giữ nguyên.
- [x] RLS: tablet đọc menu của quầy mình; bỏ policy dính `points`.
- [x] Bỏ bảng `points`, cột `tablet_profiles.point_ids`.
- [x] Seed: quầy trỏ thẳng menu (A, B: Xôi; thêm C: Cơm gà).
- [x] `npm run test:db`: sửa test cũ; thêm test xóa dữ liệu bị chặn khi có đơn, hết món theo quầy.

Đổi tên khóa JSON (ticket 4 đọc theo): `owner_dashboard.by_profile[]` (`profile_id`, `profile_name`), `active_orders` bỏ `point_name`;
`owner_orders(p_profile)` trả `tablet_profile_id`; `owner_report.by_day_profile[]`, `bank_check[].profiles[]`;
tổng kết ngày `by_profile[]` + `profile_count`; nhật ký hết món `after.tablet_name` thay `point_name`; `print_doc` bỏ `point_name`.

**Chuyển tiếp ticket 3 / 4 phải dọn**: xong ở ticket 3 (tablet) và ticket 4 (màn chủ, in, Telegram, Cypress).
Còn lại: sao lưu cũ (trước migration) không khôi phục được vào DB mới (thiếu bảng `points`): khôi phục vào DB ở migration trước.
Nhật ký cũ (`audit_log` bảng `points`, hết món `after.point_name`) vẫn hiện được.

## Ticket 3 — Tablet bán hàng — cửa hai chiều

- [x] Danh mục tablet ([catalog.ts](../../src/pos/catalog.ts)): thực đơn = menu của quầy; loại đơn mặc định của quầy
      (chủ đổi mặc định ⇒ đơn mới chưa có món, chưa tự chọn thì theo ngay: `withDefaultDineType`).
- [x] Hết món theo quầy.
- [x] Bỏ mọi chỗ đọc `points` / `point_ids` / `point_id` trong `src/pos`, `src/tablet` (`TabletProfile.point_ids`, `tabletPoints`,
      `switchPoint`, `CartDraft.point_id`, `OrderDraft.point_id`, `data-point` → `data-menu`).
- [x] Test unit + Cypress `c-sales` C11 / C12, `k-sold-out` xanh. Các ca khác của `c-sales` đỏ vì bảng chọn topping đã bỏ
      (commit b6021ed, "Cypress chưa sửa"), không liên quan điểm bán.

## Ticket 4 — Màn chủ, in, Telegram — cửa hai chiều

- [x] Cài đặt ([entities.ts](../../src/owner/settings/entities.ts), [SettingsPages.tsx](../../src/owner/settings/SettingsPages.tsx)): bỏ trang Điểm bán; form quầy theo Figma
      (thẻ "Bán hàng": Menu + Loại đơn mặc định). Bỏ `Point`, `checkPoint`, `OwnerProfile`, `menuPoints`; `checkTabletProfile` kiểm menu + loại đơn.
- [x] Màn chủ ([OwnerHome.tsx](../../src/owner/OwnerHome.tsx)): thẻ "Theo quầy", ẩn khi < 2 quầy. Báo cáo: bảng "Theo quầy" chỉ khi khoảng ngày có ≥ 2 quầy bán
      (RPC không trả số quầy); đối chiếu CK một quầy ghi "Chuyển khoản · N đơn". Lọc quầy ở màn Đơn (`?profile=`), ẩn khi < 2 quầy.
- [x] Đơn của chủ ([orders/api.ts](../../src/owner/orders/api.ts)), chi tiết đơn, nhật ký, ca, [OwnerMore.tsx](../../src/owner/OwnerMore.tsx),
      [DevicePage.tsx](../../src/owner/device/DevicePage.tsx): bỏ tên điểm bán (OwnerMore / DevicePage hiện "Menu …" của quầy). Sửa đơn lấy menu theo quầy.
- [x] Mẫu in ([PrintTemplatePage.tsx](../../src/owner/settings/PrintTemplatePage.tsx)): bỏ công tắc / dòng điểm bán; mẫu cũ còn `bill.point` thì bỏ khóa.
- [x] Telegram ([format.ts](../../supabase/functions/_shared/format.ts)): bỏ đuôi điểm bán ở tin đơn; tổng kết ngày theo quầy, chỉ khi `profile_count` ≥ 2.
- [x] Test unit (`format.test.ts`, `entities.test.ts`, `catalog.test.ts`, `print.test.ts`) + Cypress `m-settings` (ca quầy mới), `g-owner` (G34, G35, G37, lọc đơn),
      `e-fraud` (E24, E25), `h-summary`, `j-owner-pages`.

## Ticket 5 — Tài liệu

- [ ] Glossary: bỏ "Điểm bán"; "Quầy" ghi rõ 1 menu + loại đơn mặc định; "Hết món", "Đơn", "Bán chạy", "Tag món" không nhắc điểm bán.
- [ ] SPEC: dòng mở đầu, mục 2–4, 4.8, mục 12, kịch bản test 11–12, mô hình dữ liệu.
- [ ] README nếu nhắc điểm bán.

## Tiêu chí xong

- Không còn chữ "điểm bán" trong UI; `grep -rn "point_id\|point_ids\|points" src supabase` chỉ còn migration cũ.
- Quầy "Lão Đại Quán" bán đúng menu Cơm gà, 107 đơn cũ vẫn xem / sửa / báo cáo được.
- `npm run check`, `npm run test:db`, Cypress xanh.
