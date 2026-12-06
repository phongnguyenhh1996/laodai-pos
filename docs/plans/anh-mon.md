# Plan: Ảnh món

ADR: 0007 (viết ở ticket 2). Thuật ngữ: **ảnh món** (`products.image_path`), thêm vào `docs/glossary.md` ở ticket 2.
File này là danh sách việc. Làm xong mục nào thì đánh dấu `[x]`. Đổi thiết kế thì sửa SPEC trước, rồi mới sửa plan.

## Mục tiêu

Nhân viên mới nhận món bằng chữ nên dễ bấm nhầm. Thêm **ảnh món** lên thẻ món của thực đơn màn Bán hàng (tablet + điện thoại)
để nhìn là nhận ra, chọn nhanh hơn. Chủ tải ảnh ở màn sửa món.

## Quyết định (đã grill 06/12)

- [x] Mục đích: nhân viên chọn món nhanh, ít nhầm. Không chuẩn bị cho khách tự gọi món / menu QR.
- [x] Chỉ **Món** (`products`) có ảnh. Topping không có. **Combo** dùng ảnh món gốc (`product_id`), vẫn giữ badge "Combo".
- [x] Ảnh **không bắt buộc**. Thiếu ảnh / đang tải / tải lỗi ⇒ giữ `ItemThumb` (icon trên nền cam nhạt) như hiện nay.
- [x] Hiện ở: thẻ món thực đơn (thay dải icon 64px có sẵn, phủ ngang, cao giữ nguyên 64px) và danh sách món của chủ.
      **Không** hiện trong giỏ, **không** in ra phiếu bếp / bill.
- [x] Hết món ⇒ ảnh xám + mờ, cùng giá gạch như hiện nay.
- [x] Chỉ chủ tải / gỡ ảnh, ở form sửa món (điện thoại + web). Tablet / nhân viên không đổi được.
- [x] Chọn ảnh bằng `<input type="file" accept="image/*">` của trình duyệt (Android tự hỏi chụp hay chọn thư viện).
      **Không** thêm plugin Camera của Capacitor ⇒ không phải cài lại APK.
- [x] Chọn xong ⇒ bước cắt khung **4:3** (kéo căn, "Xong"; trước 06/12 là 2:1). Nén trên máy: 640×480 WebP, < 150 KB (vượt thì nén lại chất lượng thấp hơn). Máy không nén được WebP (iPhone) ⇒ JPEG `.jpg` (sửa sau, ADR 0007).
      Đầu vào tối đa 15 MB, chỉ nhận ảnh trình duyệt đọc được.
- [x] Ảnh chỉ tải lên khi bấm **Lưu** món; Hủy ⇒ không đổi gì. Tải lỗi ⇒ **không lưu cả món**, giữ form, báo "Không tải được ảnh, thử lại".
- [x] Lưu: Supabase Storage, bucket **công khai** `product-images`; `products.image_path` (null = chưa có ảnh). Không base64 trong DB.
- [x] Đường dẫn file mới mỗi lần thay: `products/<product_id>/<uuid>.webp`. Thay / gỡ thành công ⇒ **xóa file cũ ngay**.
      Đổi `image_path` ghi `audit_log` như mọi lần sửa món.
- [x] Quyền: ai cũng đọc; chỉ vai trò `owner` được ghi / xóa trên `storage.objects` của bucket này.
- [x] Cache: workbox **cache-first** cho URL ảnh món, tối đa ~200 ảnh. Đường dẫn bất biến nên không bao giờ hiện ảnh cũ.
      Không trái [ADR 0001](../adr/0001-server-la-nguon-su-that.md): chỉ cache ảnh, không cache gì về đơn.
- [x] Sao lưu đêm **không** chứa ảnh, chỉ có `image_path` (ảnh chụp lại được; tránh vượt 50 MB Telegram). Ghi rõ trong README.
- [x] UI gọi là "Ảnh"; không dùng chữ "chụp" một mình (trùng "Ảnh chụp giá" = `*_snap`).

## Không làm

- Ảnh cho topping, ảnh riêng cho combo, nhiều ảnh một món.
- Ảnh trong giỏ, trên phiếu in, trong báo cáo.
- Menu QR / khách tự gọi món.
- Plugin camera native, chỉnh màu / bộ lọc ảnh.
- Đưa ảnh vào sao lưu đêm hoặc khôi phục ảnh.
- Tải ảnh hàng loạt.

## Ticket 1 — Figma — chặn mọi ticket khác

- [x] Thẻ món thực đơn (tablet + điện thoại): có ảnh, không ảnh, hết món, combo, đang tăng / giảm số lượng (stepper đè lên ảnh).
- [x] Form sửa món của chủ: chưa có ảnh, đã có ảnh (Chụp / chọn ảnh, Gỡ ảnh), bước cắt 2:1, đang tải lên, lỗi tải.
- [x] Danh sách món của chủ có ảnh nhỏ.
- Figma (trang Tablet, từ y=53400): AM1 Bán hàng, AM2 danh sách món, AM3–AM9 sửa món (tablet); AMP1–AMP9 cùng nội dung (điện thoại, y=55580).
- [x] Chủ duyệt.

## Ticket 2 — Dữ liệu + tài liệu — cửa một chiều (migration, RLS)

Thứ tự deploy: **migration trước, frontend sau** (frontend đã đọc cột `image_path` từ ticket này).
Local: bật `[storage]` trong `supabase/config.toml` ⇒ `supabase stop && supabase start` rồi `supabase migration up`.
Form món chưa gửi `image_path` (lưu form không xóa ảnh); helper `productImageUrl` ở `src/domain/productImage.ts`, bản dùng env là `productImageSrc` ở `src/lib/supabase.ts`.

- [x] ADR `0007-anh-mon-tren-storage.md`: Storage + cache-first (không trái 0001), xóa cứng file ảnh (không trái 0003 vì không phải dữ liệu nghiệp vụ),
      sao lưu không chứa ảnh (ngoại lệ của 0005). Glossary: "Ảnh món". SPEC: mục món + mục sao lưu.
- [x] Migration `20261206000002_product_images.sql`: `products.image_path text null`
      (check: null hoặc khớp `^products/<id>/[0-9a-f-]+\.webp$`); tạo bucket `product-images` (public);
      policy `storage.objects`: insert / update / delete chỉ `owner` và chỉ trong bucket này.
- [x] Đổi `image_path` phải đi qua đường sửa món hiện có của chủ (ghi `audit_log`, tăng `live_pulse`).
- [x] Thêm `image_path` vào `Product` (`src/domain/types.ts`), `COLUMNS.products` trong [catalog.ts](../../src/pos/catalog.ts), fake backend, seed (để null).
- [x] Helper thuần `productImageUrl(path)` ghép URL công khai từ `VITE_SUPABASE_URL` (null ⇒ null). Test unit.
- [x] `npm run test:db`: tablet và anon **không** ghi / xóa được object; owner ghi / xóa được; ai cũng đọc được; check `image_path` từ chối đường dẫn sai.

## Ticket 3 — Màn chủ: tải / gỡ ảnh — cửa hai chiều

- [x] Trường ảnh ở form sửa món ([entities.ts](../../src/owner/settings/entities.ts), [SettingsPages.tsx](../../src/owner/settings/SettingsPages.tsx)):
      ô xem trước 2:1, "Chụp / chọn ảnh", "Gỡ ảnh".
- [x] Bước cắt 2:1 + nén (hàm thuần tách khỏi UI để test: tính khung cắt, vòng nén đến < 150 KB). Từ chối > 15 MB / không đọc được.
- [x] Lưu: tải file mới → lưu món với `image_path` mới → xóa file cũ. Tải lỗi ⇒ không lưu món, báo lỗi, giữ form.
      Lưu món lỗi sau khi đã tải ⇒ xóa file vừa tải (không để rác).
- [x] Danh sách món của chủ hiện ảnh nhỏ (fallback icon).
- [x] Test: unit hàm cắt / nén, component form (chọn, gỡ, lỗi tải); Cypress chủ tải ảnh rồi thấy ảnh ở danh sách.

## Ticket 4 — Thực đơn: thẻ món có ảnh — cửa hai chiều

- [x] Thẻ món ([MenuBoard.tsx](../../src/tablet/MenuBoard.tsx)): ảnh `object-cover` thay dải `ItemThumb` 64px; lỗi / đang tải ⇒ `ItemThumb`.
      Combo lấy ảnh món gốc. Hết món ⇒ `grayscale` + mờ.
- [x] Workbox `runtimeCaching` cache-first cho `/storage/v1/object/public/product-images/`, `maxEntries: 200` ([vite.config.ts](../../vite.config.ts)).
- [x] README mục sao lưu / khôi phục: ảnh không nằm trong zip, khôi phục xong món giữ `image_path` nhưng có thể mất ảnh nếu bucket mất.
- [x] Test: component thẻ có / không ảnh / lỗi ảnh / hết món / combo; Cypress thực đơn hiện ảnh.
      `db:reset` của Cypress dọn luôn bucket `product-images` (`clearProductImages`), không thì file lần chạy trước làm hỏng test.
      Ảnh `<img crossorigin>` để service worker chỉ cache phản hồi CORS 200 (không cache phản hồi opaque).

## Bổ sung 06/12/2026 — thẻ ảnh phủ, khung 4:3

Ảnh 64px trên thẻ nhỏ quá. Chủ chọn phương án B trong Figma ("Thẻ món – ảnh to hơn", TM0 / TMA–TMD) và duyệt TMB1–TMB3 / TMBP1–TMBP3.

- [x] Thẻ món tỉ lệ 4:3 (tablet 199×149, điện thoại ~174×131), ảnh phủ cả thẻ, tên + giá chữ trắng trên nền mờ tối, nhãn góc trên trái;
      đang trong giỏ ⇒ viền cam, ẩn nhãn. Chưa có ảnh / đang tải / lỗi ⇒ ô icon phủ thẻ, chữ đen.
- [x] Bước căn + ô xem trước ở form sửa món đổi 2:1 → 4:3; nén 640×480 (`IMAGE_ASPECT`, `IMAGE_OUTPUT` trong `src/domain/imageCrop.ts`).
- [x] Ảnh 2:1 đã tải trước đó vẫn dùng được (`object-cover` cắt hai bên); không chuyển đổi dữ liệu.

## Tiêu chí xong

- Chủ tải, đổi, gỡ ảnh món trên điện thoại và web; file cũ không còn trong bucket.
- Tablet thấy ảnh mới sau `live_pulse`; mở lại app không tải lại ảnh đã có.
- Món không ảnh, ảnh lỗi, hết món, combo hiển thị đúng như Figma đã duyệt.
- Tablet / anon không ghi được vào bucket (test:db).
- `npm run check`, `npm run test:db`, `npm run test:e2e` đều qua.
