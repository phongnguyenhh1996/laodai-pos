# 0010. Bàn theo quầy, đơn lưu tên bàn, bắt buộc bàn chỉ ở giỏ

- Ngày: 2026-12-10
- Trạng thái: Đã chốt

## Bối cảnh
Màn Bán hàng trên tablet chuyển sang cột "Bàn & đơn" có lưới bàn ([docs/plans/cot-don-ban.md](../plans/cot-don-ban.md)).
Trước đây đơn chỉ có ô gõ tự do `orders.table_no` (≤ 10 ký tự), không có danh sách bàn. Ràng buộc:
- Nhiều máy dùng chung một quầy phải thấy cùng một lưới bàn.
- Tablet có thể offline một lúc; đơn tạo lúc offline đi qua `sync_push` khi có mạng lại và **không được bị từ chối**
  chỉ vì bàn (đơn đã bán, món đã ra).
- Chủ sẽ đổi tên / ẩn bàn trong khi đơn cũ vẫn nằm trong báo cáo và sao lưu.

## Quyết định
- Bảng `tables` thuộc **quầy** (`tablet_profile_id`): tên (≤ 10 ký tự), thứ tự, `active`. Tên không trùng trong quầy
  (chỉ xét bàn đang dùng). Chủ ghi, tablet chỉ đọc bàn của quầy mình. Không xóa cứng, có nhật ký + `live_pulse`.
- **Mọi quầy luôn có bàn**: migration tạo 12 bàn "1"–"12" cho quầy đang có, trigger tạo 12 bàn cho quầy mới,
  trigger chặn ẩn bàn đang dùng cuối cùng ("Quầy cần ít nhất 1 bàn"). Khôi phục bản sao lưu cũ chưa có `tables`
  cũng tạo 12 bàn.
- Đơn lưu **tên** bàn vào `orders.table_no` có sẵn, **không** có khóa ngoại `table_id`. Ô bàn "có khách" khi có đơn đang
  mở trùng tên bàn.
- Luật "đơn Tại chỗ phải có bàn" **chỉ kiểm ở giỏ** (client). Hợp đồng ghi đơn và `sync_push` không đổi.

## Hệ quả
- Đơn cũ, đơn offline, đơn từ client cũ vẫn ghi được; bàn chỉ là một chuỗi trên đơn như trước.
- Báo cáo / phiếu in / sao lưu đọc `table_no` như cũ, không cần join.
- Chủ đổi tên bàn khi đang có đơn mở ⇒ đơn đó không còn khớp ô nào tới khi đóng đơn (rủi ro chấp nhận).
- Hai máy offline có thể gán trùng một bàn; một bàn có nhiều đơn thì ô lấy đơn cũ nhất (không xử lý thêm).
- Agent **không được** thêm `orders.table_id`, kiểm bàn trong `sync_push` / `domain/orderWrite.ts`, hay cho phép quầy
  không có bàn mà không viết ADR mới.

## Phương án đã loại
- **Khóa ngoại `orders.table_id`**: phải sửa `sync_push`, hợp đồng ghi đơn, sao lưu / khôi phục; đơn offline có thể trỏ
  tới bàn đã ẩn. Không có lợi gì thêm khi một bàn chỉ cần một cái tên.
- **Bàn dùng chung toàn quán** (không theo quầy): hai quầy (xôi / cơm gà) có chỗ ngồi khác nhau.
- **Server từ chối đơn Tại chỗ không có bàn**: đơn offline bị từ chối khi đồng bộ, mất đơn đã bán.
- **Bàn lưu trên máy (localStorage)**: các máy dùng chung quầy thấy lưới khác nhau.
