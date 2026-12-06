# 0007. Ảnh món lưu trên Supabase Storage, cache trên máy, không sao lưu

- Ngày: 2026-12-06 (sửa cùng ngày: nhận thêm JPEG cho iPhone)
- Trạng thái: Đã chốt. Chi tiết: SPEC.md mục 3, 7; kế hoạch [anh-mon.md](../plans/anh-mon.md)

## Bối cảnh
Nhân viên mới nhận món bằng chữ nên dễ bấm nhầm. Chủ muốn thêm ảnh lên thẻ món của thực đơn để nhìn là nhận ra.
Ảnh là dữ liệu nhị phân, nặng hơn mọi thứ khác trong DB, và tablet cũ tải lại ảnh mỗi lần mở app thì vừa chậm vừa tốn mạng.
Ba quyết định cũ bị chạm tới: server là nguồn sự thật ([0001](0001-server-la-nguon-su-that.md)), không xóa cứng
([0003](0003-khong-xoa-cung-va-nhat-ky.md)), sao lưu đêm mọi bảng `public` vào Telegram ([0005](0005-sao-luu-dem-qua-telegram.md)).

## Quyết định
- File ảnh nằm ở bucket **công khai** `product-images` của Supabase Storage. Bảng `products` chỉ giữ `image_path`
  (null = chưa có ảnh). Không lưu base64 trong DB.
- Đường dẫn **bất biến**, mới mỗi lần thay: `products/<product_id>/<uuid>.webp` (hoặc `.jpg`). Thay / gỡ thành công ⇒ xóa file cũ ngay.
  Đổi `image_path` là một lần sửa món bình thường của chủ (ghi `audit_log`, tăng `live_pulse`).
- Chỉ vai trò `owner` được ghi / xóa object của bucket. Ai cũng đọc được qua URL công khai.
- Ảnh nén trên máy chủ trước khi tải: 640×480 WebP (khung 4:3; trước 06/12/2026 là 640×320, khung 2:1 — đổi khi thẻ món chuyển sang ảnh phủ cả thẻ, ảnh cũ vẫn hiện, bị cắt hai bên), < 150 KB. Máy không nén được WebP (Safari và mọi trình duyệt trên
  iPhone: `canvas.toBlob('image/webp')` trả PNG) thì nén **JPEG**, cùng kích thước và giới hạn, đuôi `.jpg`.
  Bucket chặn file > 150 KB và loại khác `image/webp` / `image/jpeg`.
- Trình duyệt cache ảnh kiểu **cache-first** (workbox, tối đa ~200 ảnh).
- Sao lưu đêm **không** chứa file ảnh, chỉ có `image_path`.

## Hệ quả
- Cache ảnh không trái 0001: chỉ cache file tĩnh có URL bất biến, không cache gì về đơn, ca, tiền. Đổi ảnh = URL mới,
  nên cache-first không bao giờ hiện ảnh cũ.
- Xóa cứng file ảnh không trái 0003: ảnh không phải dữ liệu nghiệp vụ, và lịch sử vẫn còn ở `audit_log`
  (trước / sau của `image_path`).
- Ngoại lệ của 0005: khôi phục từ bản sao lưu thì món giữ `image_path`, nhưng nếu bucket cũng mất thì thẻ món về icon như
  món chưa có ảnh; chủ tải lại ảnh. Đổi lại bản sao lưu không phình quá 50 MB của Telegram.
- **Không** cho tablet / nhân viên ghi vào bucket. **Không** ghi đè file ở cùng đường dẫn (sẽ phá cache-first).
  **Không** đưa ảnh vào phiếu in, giỏ hay báo cáo.

## Phương án đã loại
- Chỉ nhận WebP: chủ dùng iPhone không tải được ảnh nào (đã gặp thật, migration `…_product_images_jpeg`).
- Tự nén WebP bằng thư viện wasm khi trình duyệt không nén được: thêm vài trăm KB và một phụ thuộc chỉ để giữ một đuôi
  file; JPEG 640×480 vẫn dưới 150 KB và mọi trình duyệt đều đọc được.
- Base64 trong cột `products`: danh mục nặng lên nhiều lần, tải lại mỗi lần đồng bộ, phình bản sao lưu.
- Bucket riêng tư + URL ký: URL hết hạn làm hỏng cache, mà ảnh món không có gì bí mật.
- Ghi đè cùng một đường dẫn mỗi món: tablet giữ ảnh cũ trong cache cho đến khi hết hạn.
- Plugin Camera của Capacitor: phải cài lại APK; `<input type="file" accept="image/*">` đã cho chọn chụp hoặc thư viện.
