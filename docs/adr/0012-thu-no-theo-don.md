# 0012. Thu nợ theo đơn, chỉ chủ thu, tiền tính về ca đã ghi nợ

- Ngày: 2026-12-25
- Trạng thái: Đã chốt. Chi tiết: SPEC.md mục 3, 4.5, 5; plan [so-no-loc-ngay-bill-no](../plans/so-no-loc-ngay-bill-no.md)

## Bối cảnh
Trước đây thu nợ chỉ là một số tiền gắn với khách; app trừ dần vào đơn cũ nhất (`openDebtOrders`). Khách thực tế hay trả **đơn mới trước**
khi đơn cũ chưa trả, và bill nợ gửi khách cần biết chính xác đơn nào còn nợ. Nhân viên thu nợ trên tablet làm tiền mặt thu nợ rơi vào két ca thu,
không gắn với ca đã bán đơn đó.

## Quyết định
- Bảng `debt_payment_orders (payment_id, order_id, amount)`: mỗi lần thu nợ trả **trọn** một hoặc nhiều đơn, mỗi đơn chỉ trả một lần, không trả một phần.
- **Chỉ chủ thu nợ.** Tablet bỏ màn Thu nợ; `op_debt_payment` ở server để nguyên, không dùng nữa.
- `orders.payment_method` của đơn nợ **giữ `debt`**. Báo cáo tính đơn nợ đã trả vào TM / CK ở **ca và ngày đã ghi nợ**.
- Tiền mặt chủ thu nợ cộng vào tiền mặt kỳ vọng của **ca đã ghi nợ từng đơn**, kể cả ca đã đóng (chủ tự trao đổi với nhân viên nếu thấy lệch).
  Lần thu cũ của nhân viên (có `shift_id`) vẫn chỉ tính ở ca thu.
- Migration gán lần thu cũ vào đơn theo cũ nhất trước; gán ra đơn trả dở thì dừng.

## Hệ quả
- Đối soát của ca đã đóng có thể đổi sau khi đóng; chi tiết ca hiện dòng "Thu nợ TM sau khi đóng ca" để giải thích. Không gửi lại Telegram.
- Đơn nợ đã trả bị khóa: không đổi tổng tiền / hình thức / khách, không xóa, không chuyển nợ. Agent **không được** thêm đường sửa nào phá luật này
  mà không có cách hoàn tác lần thu nợ (hiện chưa có hủy thu nợ).
- Agent **không được** đổi `payment_method` của đơn khi thu nợ: dư nợ, Lịch sử nợ, chuyển nợ đều dựa vào `debt`.
- Mọi chỗ tính tiền mặt kỳ vọng / doanh thu theo hình thức phải xét `debt_payment_orders`, và không cộng hai lần lần thu có `shift_id`.
- Dư nợ vẫn = Σ đơn nợ − Σ `debt_payments.amount`: không đổi công thức.

## Phương án đã loại
- **Giữ trừ dần vào đơn cũ nhất, chỉ làm lại giao diện**: không xử lý được khách trả đơn mới khi đơn cũ chưa trả.
- **Cho trả một phần đơn**: phức tạp (đơn trả dở, chuyển nợ phần còn lại) mà thực tế không cần.
- **Tiền mặt thu nợ vào két ca đang mở lúc thu**: chủ muốn khoản nợ "đổi hình thức" ngay tại ca đã bán, để doanh thu và tiền của ca khớp với đơn.
- **Đổi `payment_method` của đơn sang `cash` / `transfer`**: mất dấu đơn từng là nợ, phá dư nợ và lịch sử nợ.
