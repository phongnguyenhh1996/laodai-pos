# Plan: Tag món

Thuật ngữ: **tag món** (`tags`, `products.tag_id`, `combos.tag_id`), thêm vào `docs/glossary.md` ở ticket 2.
File này là danh sách việc. Làm xong mục nào thì đánh dấu `[x]`. Đổi thiết kế thì sửa SPEC trước, rồi mới sửa plan.

## Mục tiêu

Badge góc trên trái của thẻ món ở màn Bán hàng đang hiện **tên điểm bán** ("Cơm gà", "Xôi A"). Thông tin này thừa,
vì tab điểm bán đã cho biết rồi. Bỏ badge đó và thay bằng **tag món** do chủ tự đặt ("Bán chạy", "Mới", "Cay"…),
mỗi tag có màu chữ và màu nền riêng.

## Quyết định (đã grill 06/12)

- [x] Bỏ badge tên điểm bán trên thẻ **món** và thẻ **topping** (topping chỉ hiện lúc báo hết món).
- [x] Gắn tag cho **món** và **combo**. Topping không có tag.
- [x] Combo bỏ badge "Combo" cố định. Combo có tag thì hiện tag, không có thì không có badge (lưới combo đã có tiêu đề "Combo").
- [x] Mỗi món / combo **tối đa 1 tag**. Không tag ⇒ không hiện badge.
- [x] **Không có màn thư viện tag.** Tag được tạo ngay trong form món / combo của chủ: gõ tên, chọn màu, rồi Lưu.
      Tag mới được **lưu lại** để lần sau món khác chọn từ danh sách "Tag đã lưu".
- [x] Màu chữ và màu nền chọn từ **bảng màu có sẵn** (không có ô nhập hex). Hai bảng riêng: màu chữ và màu nền.
      Các màu cụ thể chốt ở Figma, chọn sao cho dễ đọc cả trên ảnh món lẫn ô icon.

### Chốt khi code (chủ bỏ bước Figma, 06/12)

- [x] Tag dùng **chung toàn quán** (mọi menu thấy cùng "Tag đã lưu").
- [x] Tên tag tối đa 16 ký tự, không trùng (không phân biệt hoa thường). Gõ đúng tên tag đã lưu ⇒ dùng lại tag đó.
- [x] Mọi thay đổi tag chỉ ghi khi bấm **Lưu** món / combo (cùng kiểu ảnh món).
- [x] Sửa tên / màu tag đã lưu ⇒ **mọi** món / combo đang gắn đổi theo; thẻ Tag báo "Đổi tag này sẽ đổi cho cả N món / combo đang gắn".
- [x] Không xóa cứng (ADR 0003): "Ẩn tag khỏi danh sách" (hỏi xác nhận, kèm N món đang gắn) = `active=false`; tag ẩn không hiện ở gợi ý lẫn thẻ món. Gõ lại đúng tên ⇒ hiện lại.
- [x] Badge ở góc trên trái, cùng cỡ badge cũ. Hết món ⇒ badge "Hết" thay tag.
- [x] Bảng màu: 8 màu chữ, 12 màu nền (`src/domain/tags.ts`); chữ trùng màu nền bị chặn.

## Không làm

- Màn quản lý tag riêng, sắp xếp tag, lọc thực đơn theo tag.
- Nhiều tag một món, tag cho topping.
- Ô nhập mã hex / color picker tự do.
- Tag trong giỏ, trên phiếu bếp / bill, trong báo cáo. Không lưu tag vào đơn (`*_snap`).

## Ticket 1 — Figma — bỏ (chủ yêu cầu code luôn, 06/12)

Thay bằng ảnh chụp màn hình từ Cypress khi review.

## Ticket 2 — Dữ liệu + tài liệu — cửa một chiều (migration, RLS)

Thứ tự deploy: **migration trước, frontend sau**.

- [x] Migration `20261206000005_tags.sql`: bảng `tags` (`id`, `name`, `text_color`, `bg_color`, `active`); unique `lower(name)`; check tên 1–16 ký tự, màu `#rrggbb`.
      `products.tag_id`, `combos.tag_id` → `tags(id)`.
- [x] RLS: tablet đọc; chỉ `owner` tạo / sửa; chặn xóa cứng; `audit_log` + `live_pulse` như bảng cài đặt khác.
- [x] `tags` trong danh mục tablet ([catalog.ts](../../src/pos/catalog.ts)) và màn chủ ([api.ts](../../src/owner/settings/api.ts)), types, seed ("Bán chạy" gắn Xôi gà + combo Xôi gà trứng, "Mới").
- [x] Glossary "Tag món", SPEC mục 4.11 + mô hình dữ liệu.
- [x] `tests/db/tags.test.ts`: tablet đọc được; tablet / anon không ghi; không ai xóa cứng; trùng tên / quá dài / màu sai bị từ chối; dùng lại tag; nhật ký.

## Ticket 3 — Màn chủ: gắn / tạo tag trong form món + combo — cửa hai chiều

- [x] Thẻ "Tag" ([TagCard.tsx](../../src/owner/settings/TagCard.tsx)) ở form món và combo: xem trước, tag đã lưu, gõ tên mới, bảng màu chữ / nền, bỏ tag, ẩn tag.
- [x] Lưu: `planTag` (domain, thuần) quyết định không tag / dùng lại / tạo mới; `applyTagPlan` ghi tag rồi gắn `tag_id` vào món / combo.
- [x] Test: unit `src/domain/tags.test.ts`, component `TagCard.test.tsx`, Cypress `m-settings` (tạo tag ở món này, chọn lại ở món khác, tablet thấy badge).

## Ticket 4 — Thực đơn: badge tag — cửa hai chiều

- [x] Thẻ món ([MenuBoard.tsx](../../src/tablet/MenuBoard.tsx)): bỏ `tag={point.name}` (món, topping) và `tag="Combo"`; hiện tag của món / combo với màu đã chọn.
- [x] Test `MenuBoard.test.tsx`: đúng chữ + màu; không tag / tag ẩn ⇒ không badge; hết món ⇒ "Hết"; không còn tên điểm bán / "Combo".
- [x] `npm run check`, `npm run test:db`, Cypress `m-settings`, `c-sales`, `k-sold-out`.

## Tiêu chí xong

- Thẻ món không còn tên điểm bán; món / combo có tag hiện đúng màu chủ chọn.
- Chủ tạo tag ngay trong form món, món khác chọn lại được, không cần màn riêng.
- `npm run check`, `npm run test:db` xanh.
