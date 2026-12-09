# 0009. Một khái niệm Quầy, bỏ Điểm bán

- Ngày: 2026-12-09
- Trạng thái: Đã chốt

## Bối cảnh
Thiết kế ban đầu có ba khái niệm: **điểm bán** (`points`, nhãn của đơn, mỗi điểm một menu), **menu**, và **quầy**
(`tablet_profiles`, được phép bán nhiều điểm bán). Mục đích là để một tablet bán xôi buổi sáng, cơm gà buổi trưa trong cùng ca.
Thực tế production (09/12/2026): chỉ bán trưa cơm gà; 1 quầy có đơn, mỗi quầy một điểm bán; code đã chỉ dùng điểm bán đầu tiên
của quầy. Ba khái niệm làm chủ khó cài đặt, agent dễ nhầm, và nhiều bảng mang cả `point_id` lẫn `tablet_profile_id`.

## Quyết định
Chỉ còn **Quầy** (`tablet_profiles`). Mỗi quầy trỏ thẳng **một menu** (`tablet_profiles.menu_id`) và có loại đơn mặc định.
Bỏ bảng `points` cùng các cột `point_ids`, `orders.point_id`, `sold_out.point_id`. Đơn, hết món, báo cáo tính theo quầy.
Giữ tên bảng `tablet_profiles` (UI nói "quầy").

## Hệ quả
- Một máy bán đúng một menu. Muốn bán menu khác thì dùng quầy khác (kích hoạt lại máy). Không đổi menu giữa ca.
- Agent **không được** thêm lại khái niệm điểm bán / nhãn điểm bán cho đơn, hay cho quầy nhiều menu, mà không viết ADR mới.
- Báo cáo / Telegram chỉ tách theo quầy khi có ≥ 2 quầy.
- Dữ liệu xôi (chưa từng có đơn) bị xóa cứng trong migration; đây là dữ liệu cài đặt, không phải dữ liệu bán hàng nên
  không trái [ADR 0003](0003-khong-xoa-cung-va-nhat-ky.md). Migration phải dừng nếu còn bản ghi trỏ tới.
- Đơn cũ không còn biết "điểm bán", chỉ còn quầy (với dữ liệu hiện có là tương đương).

## Phương án đã loại
- **Giữ "Điểm bán", bỏ "Quầy"**: kích hoạt, ca, in từ xa, "Quầy của máy này" đều nói quầy; đổi nhiều chỗ hơn.
- **Đổi tên bảng thành `counters`**: 9 bảng có khóa ngoại, RLS và ~40 file; rủi ro cao, lợi chỉ là tên.
- **Menu thuộc hẳn về quầy**: mở thêm quầy cùng món phải nhập lại menu.
