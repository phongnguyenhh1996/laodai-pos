# Plan: Thực đơn dạng dòng + lọc theo nhóm (tag) — kiểu ZaPOS

Cột giữa màn Bán hàng (thực đơn) đổi từ lưới thẻ ảnh sang **danh sách dòng** có **cột nhóm dọc** và **chip giá**,
theo phần cột giữa của đề xuất ZaPOS (Figma ZP1–ZP3). Nhóm = **tag món** (mục 4.11), nay gắn được nhiều tag mỗi món.
Làm xong mục nào thì đánh dấu `[x]`. Đổi thiết kế thì sửa SPEC trước, rồi mới sửa plan.

## Mục tiêu

Nhân viên tìm món nhanh hơn: chọn nhóm ("Chiên mắm", "Xối mỡ", "Nước"…) rồi lọc tiếp theo giá ("35k", "40k"),
thấy nhiều món trên một màn hơn lưới thẻ ảnh.

## Quyết định (đã grill 07/12)

### Màn Bán hàng (tablet + điện thoại)

- [x] **Ẩn hẳn tab điểm bán.** Màn bán dùng điểm bán **đầu tiên** của quầy (như tab đang chọn sẵn hiện nay); đơn và hết món
      vẫn ghi theo điểm bán đó.
- [x] **Không hiện combo** ở màn bán (production không dùng; sẽ có ticket xóa combo riêng).
- [x] **Bỏ lưới thẻ ảnh**, chỉ còn danh sách dòng, **không** có nút chuyển lưới ↔ dòng.
- [x] **Dòng món** (64px, Figma MD / MDP): ảnh 44px (ảnh món; chưa ảnh ⇒ icon), tên 1 dòng (dài ⇒ "…"), giá bên phải. Không có dòng phụ.
      Điện thoại: giá nằm dưới tên (dòng quá hẹp).
  - Món đã trong giỏ ⇒ **− số +** bên phải (giữ `onStep` / `cart.stepProductQty`).
  - Hết món ⇒ nhãn "Hết", giá gạch, dòng mờ.
  - Bấm dòng ⇒ như bấm thẻ hiện nay (mở bảng topping / thêm món; đang đổi món thì đổi).
  - Không hiện tag trên dòng.
- [x] **Cột nhóm dọc** (tablet, bên trái danh sách): "Tất cả" (mặc định) rồi các tag.
  - Chọn **một** nhóm mỗi lần.
  - Thứ tự: **bán chạy** — tổng số phần 30 ngày (`menu_sales`) của các món gắn tag; bằng nhau ⇒ theo tên.
  - Không hiện tag ẩn (`active=false`) và tag không còn món nào trong thực đơn đang bán. Món hết vẫn tính (vẫn hiện trong nhóm, nhãn "Hết").
  - Chưa có tag nào hiện được ⇒ ẩn cả cột, danh sách chiếm hết chiều rộng.
  - Nhóm dùng chung toàn quán (không theo điểm bán).
- [x] **Chip giá** (ở vị trí ô tìm của ZP): tự sinh từ giá các món trong nhóm đang chọn (35.000 ⇒ "35k"). Không phải tag.
  - Chọn một chip; bấm lại chip đang chọn ⇒ bỏ lọc. Xếp giá tăng dần.
  - Đổi nhóm ⇒ bỏ chọn chip. Nhóm chỉ có một mức giá ⇒ ẩn hàng chip.
- [x] **Không có ô tìm món.**
- [x] **Báo hết món**: ở "Tất cả" thêm các dòng topping dưới tiêu đề "Topping" (topping không có tag); bấm dòng = bật / tắt hết.
- [x] **Điện thoại**: hàng chip nhóm cuộn ngang ("Tất cả · Chiên mắm · …"), dưới là hàng chip giá, rồi danh sách dòng.

### Tag món

- [x] Một món gắn **nhiều tag**. Bảng nối `product_tags (product_id, tag_id)`.
- [x] Tag **không** còn hiện thành badge ở đâu cả ⇒ form món bỏ bảng màu chữ / nền, chỉ còn tên.
- [x] Combo: ẩn thẻ Tag trong form combo; màn quản lý combo giữ nguyên.
- [x] Màn chủ vẫn gọi là "Tag". Màn bán: cột nhóm không có tiêu đề.

## Không làm

- Ô tìm món, chọn nhiều nhóm cùng lúc, chủ tự sắp thứ tự nhóm, tag cho topping.
- Xóa cột `products.tag_id`, `combos.tag_id`, `tags.text_color`, `tags.bg_color` (giữ, chỉ thôi đọc).
- Xóa combo, đơn giản hóa điểm bán / quầy (ticket riêng sau).
- Giỏ, Bảng giao hàng, bảng topping, thanh toán: không đổi.

## Rủi ro chấp nhận

- Quầy có từ 2 điểm bán ⇒ món của điểm bán thứ hai **không bán được** từ máy đó (tab bị ẩn). Chấp nhận tới ticket đơn giản hóa điểm bán / quầy.
- Combo đang có trong đơn cũ vẫn hiện bình thường ở giỏ / màn chủ; chỉ không thêm combo mới được từ màn bán.

## Ticket 1 — Figma (chặn mọi ticket khác)

Vẽ trên trang Tablet của file laodai (qua trình duyệt, `figma` global). Clone BH / TMB, thay cột giữa theo ZP2. Dùng dữ liệu laodai thật
(món cơm gà / xôi, tag "Chiên mắm", "Xối mỡ", "Nước"…).

- [x] Tablet 1280×800 (MD1–MD7):
  1. Tất cả
  2. Chọn nhóm, có chip giá
  3. Chọn nhóm + một chip giá
  4. Có món trong giỏ (− số +)
  5. Có món hết
  6. Đang báo hết món (có dòng topping)
  7. Chưa có tag nào (ẩn cột nhóm)
- [x] Điện thoại 390×844: 1, 2, 4, 6 (MDP1 / MDP2 / MDP4 / MDP6).
- [x] Màn chủ: form món với thẻ Tag chọn nhiều, không màu (tablet + điện thoại) (MDO1 chọn, MDO2 gõ tag mới, MDO3 ẩn tag, MDOP1).
- [x] Chủ duyệt (07/12, bản 2 kiểu Makaryo).

## Ticket 2 — Dữ liệu + tài liệu — cửa một chiều (migration, RLS)

Thứ tự deploy: **migration trước, frontend sau**. Frontend cũ vẫn đọc `products.tag_id` nên migration không phá máy chưa cập nhật.

- [x] Migration: bảng `product_tags (product_id, tag_id)`, khóa chính hai cột, FK tới `products` / `tags`; chép từ `products.tag_id` khác null.
      (`20261208000001_product_tags.sql`. Bỏ tag = xóa dòng; nhật ký `settings_create` / `settings_delete`, `entity_id` = món.)
- [x] RLS: tablet đọc; chỉ `owner` thêm / bỏ; `audit_log` + `live_pulse` như `tags`.
- [x] Catalog tablet ([catalog.ts](../../src/pos/catalog.ts)) + màn chủ ([api.ts](../../src/owner/settings/api.ts)) đọc `product_tags`; types; seed (vài món nhiều tag).
- [x] Glossary "Tag món": nhiều tag mỗi món, không hiện badge, dùng làm nhóm lọc ở màn bán. SPEC mục 4.11, mô hình dữ liệu, đoạn thẻ món (mục 4.x).
- [x] `tests/db/`: tablet đọc được; tablet / anon không ghi; chép dữ liệu cũ đúng; nhật ký.

## Ticket 3 — Màn chủ: thẻ Tag chọn nhiều — cửa hai chiều

- [x] [TagCard.tsx](../../src/owner/settings/TagCard.tsx): chọn nhiều tag đã lưu, gõ tên mới, bỏ từng tag, ẩn tag; bỏ bảng màu (tag mới lấy màu mặc định).
- [x] `planTag` / `applyTagPlan` đổi sang danh sách tag; lưu ghi `product_tags`.
      (`planTags` / `applyTagsPlan`, ghi sau khi lưu món. Không còn ghi `products.tag_id`. Tag đã ẩn mà món đang gắn thì giữ dòng.)
- [x] Form combo: ẩn thẻ Tag.
- [x] Test: unit `src/domain/tags.test.ts`, `TagCard.test.tsx`, Cypress `m-settings`.

## Ticket 4 — Màn bán: danh sách dòng + nhóm + chip giá — cửa hai chiều

- [x] Domain thuần (`src/domain/menuFilter.ts`): nhóm hiện được + thứ tự bán chạy, mức giá của nhóm, lọc món theo nhóm + giá. Unit test.
- [x] [MenuBoard.tsx](../../src/tablet/MenuBoard.tsx): bỏ tab điểm bán, bỏ khối combo, `Tile` ⇒ dòng; cột nhóm (tablet) / chip nhóm (điện thoại); hàng chip giá;
      báo hết món có dòng topping ở "Tất cả".
      (Dòng topping chỉ hiện khi đang ở "Tất cả" và chưa chọn chip giá. Nhóm / chip giá giữ trong `MenuBoard`, không lưu máy.)
- [x] Giữ `data-testid` cũ khi còn nghĩa (`menu-board`, `menu-panel`, `product-*`, `-minus` / `-plus` / `-qty`, `soldout-*`); thêm id cho nhóm / chip giá.
- [x] Sửa test đang dựa vào tab điểm bán / combo / ảnh thẻ: `MenuBoard.test.tsx`, `SoldOut.test.tsx`, `TabletFlow.test.tsx`, Cypress `c-sales` và các spec có bước chọn tab.
      (Cypress: lệnh `cy.addSet` thay combo seed bằng món + topping cùng giá; `cy.setTabletPoints` / task `db:tabletPoints` đổi điểm bán của quầy khi cần bán Cơm gà.)
- [x] So số đo với frame Figma (lệch ≤ 4px), gắn badge DONE.
      (Tablet đo trên app 1280×800: lệch ≤ 2px. Badge 412:2…412:44 trên MD1–MD7, MDP1/2/4/6, MDO1–MDO3, MDOP1.)

## Tiêu chí xong

- `npm run check` xanh; `npm run test:db` xanh (T2); `npm run test:e2e` xanh.
- Tablet và điện thoại: chọn nhóm + chip giá lọc đúng; − số + và hết món chạy như cũ; không còn tab điểm bán, combo, ô tìm.
- Mọi frame Ticket 1 có badge DONE.
