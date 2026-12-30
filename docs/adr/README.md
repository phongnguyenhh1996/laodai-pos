# Architectural Decision Records

Mỗi file ghi một quyết định **khó đảo ngược**, để người và agent không lặp lại tranh luận cũ hoặc vô tình phá nó.
Đánh số tăng dần, không sửa nội dung ADR cũ: đổi ý thì viết ADR mới và đánh dấu ADR cũ là "Bị thay bởi NNNN".
Mẫu: [0000-mau.md](0000-mau.md).

| # | Quyết định | Trạng thái |
|---|---|---|
| [0001](0001-server-la-nguon-su-that.md) | Server là nguồn sự thật, không có chế độ offline | Đã chốt |
| [0002](0002-tablet-khong-thay-doanh-thu.md) | Tablet không thấy doanh thu, chặn ở tầng RLS | Đã chốt |
| [0003](0003-khong-xoa-cung-va-nhat-ky.md) | Không hard delete, mọi thao tác vào nhật ký | Đã chốt |
| [0004](0004-in-anh-1-bit-qua-capacitor.md) | In phiếu bằng ảnh 1-bit qua app Android Capacitor + Bluetooth SPP | Khổ giấy: bị thay bởi 0008 |
| [0005](0005-sao-luu-dem-qua-telegram.md) | Sao lưu hằng đêm vào Telegram | Đã chốt |
| [0006](0006-khoan-chi-giua-ca.md) | Khoản chi giữa ca: bảng riêng, nhân viên tự ghi, trừ vào tiền mặt kỳ vọng | Đã chốt |
| [0007](0007-anh-mon-tren-storage.md) | Ảnh món lưu trên Supabase Storage, cache trên máy, không sao lưu | Đã chốt |
| [0008](0008-kho-giay-80mm.md) | Chỉ hỗ trợ khổ giấy 80mm (ảnh rộng 576 điểm) | Đã chốt |
| [0009](0009-mot-khai-niem-quay.md) | Một khái niệm Quầy (1 menu), bỏ Điểm bán | Đã chốt |
| [0010](0010-ban-theo-quay.md) | Bàn theo quầy, đơn lưu tên bàn, bắt buộc bàn chỉ ở giỏ | Đã chốt |
| [0011](0011-goi-mon-giong-noi-qua-jev.md) | Gọi món bằng giọng nói qua Jev (dịch vụ ngoài trả phí), tự lưu đơn không xác nhận | Đã chốt; nhận dạng giọng: bị thay bởi 0013 |
| [0012](0012-thu-no-theo-don.md) | Thu nợ theo đơn, chỉ chủ thu, tiền tính về ca đã ghi nợ | Đã chốt |
| [0013](0013-nhan-giong-tren-may-tinyasr.md) | Nhận dạng giọng trên máy bằng TinyASR, Groq Whisper chỉ là dự phòng | Đã chốt |

ADR 0001–0005 được ghi lại ngày 2026-11-23 từ SPEC.md và README.md; quyết định gốc đã có từ trước.
