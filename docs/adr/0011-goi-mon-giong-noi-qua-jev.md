# 0011. Gọi món bằng giọng nói qua Jev, tự lưu đơn không xác nhận

- Ngày: 2026-12-10 (sửa cùng ngày sau demo: STT qua API thay cho `SpeechRecognizer`)
- Trạng thái: Đã chốt

## Bối cảnh
Nhân viên quầy hay đang bốc xôi / chặt gà khi khách gọi, không rảnh tay bấm thực đơn
([docs/plans/goi-mon-giong-noi.md](../plans/goi-mon-giong-noi.md)). Cần ghi được đơn mới chỉ bằng giọng nói. Ràng buộc:
- Đơn tạo bằng giọng nói phải đi đúng đường lưu đơn hiện có (`sync_push`, hàng đợi, phiếu bếp, đối soát).
- Menu ngắn (vài chục món / topping) nhưng khách nói tên lóng, nói tắt, nói lộn xộn thứ tự.
- Tablet cũ, nên không chạy mô hình hiểu câu trên máy. Đến nay hệ thống chưa phụ thuộc dịch vụ trả phí nào
  ngoài gói free của Supabase / Vercel.
- Dừng tay để bấm xác nhận làm mất ý nghĩa của tính năng.

## Quyết định
- **Nhận dạng giọng**: plugin Capacitor ghi âm ra file m4a; tablet gửi file lên `voice-order`, function gửi tiếp sang API
  chuyển giọng thành chữ chuẩn OpenAI (**Groq `whisper-large-v3`**, `prompt` là tên món của quầy). Key là secret
  `STT_API_KEY`. Chỉ app Android có nút mic.
- **Hiểu câu**: edge function `voice-order` gọi **Jev** (dịch vụ ngoài TypeSafe, trả phí theo request), **một request
  mỗi lần nói**, với câu hỏi `choice` dựng từ menu của quầy. Key là secret Supabase `TYPESAFE_API_KEY`, chỉ edge function
  đọc. Function chỉ nhận phiên `tablet` có ca đang mở, menu lấy theo quầy của phiên.
- **Tự lưu không xác nhận**: thả nút mic ⇒ đơn được lưu ngay bằng hàm lưu đơn hiện có (vào hàng đợi, in phiếu bếp nếu
  bật), rồi app đọc to kết quả. Phần không chắc (xác suất "có gọi" từ 0,3 đến dưới 0,7, hết món) bị bỏ và được đọc to; không ra món nào hoặc
  lỗi / quá 6 giây ⇒ không lưu.
- `sync_push`, hợp đồng ghi đơn, schema đơn **không đổi**: đơn giọng nói giống hệt đơn bấm tay, không đánh dấu nguồn,
  không lưu câu nói.

## Hệ quả
- Rảnh tay khi ghi đơn. Đối soát, nhật ký, phiếu bếp không có trường hợp đặc biệt.
- **Có thể có đơn sai** trong hàng đợi / phiếu bếp. Chấp nhận vì: nhân viên nghe app đọc lại ngay, đơn sai sửa / xóa
  như mọi đơn (có nhật ký, xóa có báo Telegram), và việc đối soát cuối ca vẫn dựa trên đơn thực thu tiền.
- Thêm **chi phí trả theo lượt** và **phụ thuộc hai dịch vụ ngoài** (Groq, TypeSafe): một trong hai lỗi / hết hạn mức ⇒ mic báo lỗi, luồng bấm tay
  không ảnh hưởng. Giới hạn tần suất đặt ở console TypeSafe / Groq (theo tổ chức), không có bảng đếm.
- **File ghi âm** đi ra ngoài (Groq), chữ và tên món đi ra ngoài (TypeSafe). Không lưu file ghi âm, không gửi tên nhân
  viên, không log chữ nghe được kèm thông tin nhân viên.
- Demo `demo/voice-order/android` trên máy POS thật: Whisper + Jev hiểu tiếng Việt tốt; dùng thật kém thì tắt nút mic.
- Plugin native mới ⇒ mọi tablet phải cài lại APK; APK cũ / PWA không thấy nút mic.
- Agent **không được**: đưa key Jev / STT vào web / APK hay gọi Jev / STT thẳng từ client; tin menu do tablet gửi lên; thêm đếm
  ngược / bước xác nhận, cột "nguồn giọng nói" trên đơn, hay sửa `sync_push` cho đơn giọng nói mà không viết ADR mới.

## Phương án đã loại
- **Khớp tên món bằng luật** (không AI): không hiểu tên lóng, số lượng nói lẫn trong câu; cũng không làm dự phòng
  khi Jev lỗi để giữ một đường duy nhất.
- **Hiện thẻ kết quả, bấm xác nhận / đếm ngược rồi mới lưu**: phải nhìn và chạm màn hình, mất lý do có tính năng.
- **Web Speech API trên PWA / điện thoại**: không ổn định trên tablet cũ, người dùng chính là nhân viên đứng quầy.
- **Mô hình chạy trên máy**: tablet cũ không đủ sức, APK nặng.
- **`SpeechRecognizer` của Android** (bản đầu của ADR này): đã thay bằng ghi âm + Whisper trong demo: Whisper
  nhận `prompt` là tên món của quầy, không phụ thuộc dịch vụ nhận dạng cài trên từng máy.
- **Gọi Jev / STT thẳng từ tablet** (cách demo làm): lộ key trong APK / web.
- **Cột "tên gọi khác" cho món**: thêm việc nhập liệu cho chủ; Jev tự hiểu tên lóng từ ngữ cảnh.
