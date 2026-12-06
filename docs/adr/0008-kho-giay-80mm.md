# 0008. Chỉ hỗ trợ khổ giấy 80mm (ảnh rộng 576 điểm)

- Ngày: 2026-12-06
- Trạng thái: Đã chốt. Thay phần "khổ 58mm / 384 điểm" của [0004](0004-in-anh-1-bit-qua-capacitor.md); phần còn lại của 0004 giữ nguyên

## Bối cảnh
Máy in thật ở quán là khổ 80mm (vùng in 72mm = 576 điểm ở 203 dpi). App vẽ ảnh 384 điểm cho khổ 58mm,
mà lệnh `GS v 0` luôn đặt ảnh sát lề trái vùng in ⇒ bill in ra lệch trái, 1/3 bên phải để trắng.

## Quyết định
Đổi hẳn sang khổ 80mm: `PAPER_WIDTH = 576`, cỡ chữ và QR giãn khoảng 1,25 lần. Không có cài đặt chọn khổ giấy.

## Hệ quả
- Chỉ đổi code web (`src/print/render.ts`), không phải cài lại APK.
- Máy in 58mm không dùng được nữa: ảnh 576 điểm rộng hơn vùng in, máy sẽ cắt mất phần phải hoặc in hỏng.
  Muốn hỗ trợ lại 58mm thì phải làm cài đặt khổ giấy theo máy in (viết ADR mới), không đổi lại hằng số.

## Phương án đã loại
- Giữ ảnh 384 điểm, đệm trắng hai bên cho đủ 576: bill ra giữa nhưng chữ vẫn nhỏ như 58mm, phí bề ngang giấy.
- Lệnh căn giữa `ESC a 1` trước `GS v 0`: nhiều máy rẻ bỏ qua khi in ảnh raster.
- Cài đặt chọn 58 / 80mm theo máy in: quán chỉ dùng 80mm, chưa cần.
