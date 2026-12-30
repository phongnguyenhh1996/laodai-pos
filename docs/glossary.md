# Thuật ngữ

Một khái niệm, một tên, dùng giống nhau ở UI, code, DB, Telegram và lúc nói chuyện với agent.
Thêm thuật ngữ mới vào đây ngay khi nó xuất hiện. Chi tiết nghiệp vụ: [SPEC.md](../SPEC.md) mục 2–4.

## Bán hàng

| Tiếng Việt (UI) | Code / DB | Nghĩa |
|---|---|---|
| Menu | `menus` | "Xôi", "Cơm gà". Mỗi quầy bán đúng một menu; nhiều quầy có thể dùng chung một menu |
| Quầy | `tablet_profiles` | Hồ sơ máy bán hàng (vd. "Tablet A"): menu (`menu_id`), loại đơn mặc định, số mặc định đầu ca, công tắc in, danh sách **bàn**. Thay cho "điểm bán" cũ (`points`, đã bỏ, [ADR 0009](adr/0009-mot-khai-niem-quay.md)): không dùng từ "điểm bán" nữa. Nhiều máy có thể dùng chung một quầy. **UI nói "quầy", DB nói `tablet_profiles`** |
| Quầy của máy này | — | Màn chế độ chủ: quầy mà máy đang dùng, máy in, PIN |
| Ca | `shifts` | 1 nhân viên + 1 quầy + khoảng thời gian. Chịu trách nhiệm tiền mặt, hộp, dĩa, lon. Mỗi quầy tối đa 1 ca mở |
| Đơn | `orders` | Thuộc quầy tạo đơn (`tablet_profile_id`). Trạng thái `open` → `served` (ra món) → `paid`, hoặc `deleted` |
| Mã đơn | `orders.code` | Do server cấp, vd. "3F5" |
| Số thứ tự | `device_seq` | Do server cấp theo quầy, không trùng giữa các máy |
| Ra món | `served` | Đã đưa món cho khách, chưa thu tiền |
| Bán hàng | — | Màn chính của tablet và điện thoại. Tablet: thanh tab trên cùng, **cột đơn** bên trái, thực đơn ở giữa, giỏ (gọi món + thanh toán) bên phải. Điện thoại: hàng đợi ở trên, giỏ ở đáy. Thay cho ba màn cũ Hàng đợi / Đơn / Thanh toán |
| Hàng đợi | — | Các đơn đang mở của quầy trên màn Bán hàng, chờ ra món trước, chờ thanh toán sau, cũ nhất trước. Tablet: là **cột đơn** bên trái, 3 mục theo loại đơn. Điện thoại: dải thẻ cuộn ngang, chip lọc Tất cả / Mang về / Tại chỗ / Ship. Không còn là màn riêng |
| Cột đơn | — | Thẻ "Bàn & đơn" bên trái màn Bán hàng trên tablet: 3 mục xếp chồng **Mang về / Tại chỗ / Đơn ship** (kèm số đơn, thu gọn được, máy nhớ). Mục Tại chỗ là lưới **ô bàn**; hai mục kia là ô đơn cùng kiểu |
| Bàn | `tables`, `DiningTable` | Bàn của một quầy: tên (≤ 10 ký tự), thứ tự, ẩn = `active=false`. Các máy dùng chung quầy thấy cùng danh sách. Quầy luôn có ít nhất 1 bàn (mặc định 12 bàn "1"–"12"). Đơn lưu **tên** bàn vào `orders.table_no`, không có khóa ngoại ([ADR 0010](adr/0010-ban-theo-quay.md)). Đơn Tại chỗ bắt buộc có bàn, chỉ kiểm ở giỏ. Khác **nhãn** (`label`) |
| Ô bàn | — | Ô 56×52 của một bàn trong mục Tại chỗ: trống (xám), chờ ra món (cam), chờ thanh toán (xanh), đang chọn (cam đặc). "Có khách" khi có đơn đang mở trùng tên bàn. Bấm ô có đơn ⇒ mở đơn; ô trống ⇒ đơn mới Tại chỗ gán bàn đó |
| Đơn đang chọn | — | Đơn của thẻ đang được bấm trong hàng đợi, đang hiện trong giỏ. Không chọn thẻ nào ⇒ giỏ là đơn mới. Bỏ chọn như bỏ focus: bấm vùng trống của hàng đợi, nút ✕ đầu giỏ hoặc bấm lại thẻ |
| Bảng giao hàng | `ShipSheet` | Popup "Giao hàng" của đơn ship: kiểu ship, phí ship / phụ thu, trả shipper, khách, địa chỉ. Tablet là hộp thoại giữa màn, điện thoại là sheet từ đáy. Trong giỏ chỉ còn một dòng tóm tắt ship, bấm để mở |
| Gọi món bằng giọng nói | `voice-order` | Trên mọi máy (app Android hoặc trình duyệt): **nhấn giữ nút mic** ở đầu giỏ, đọc đơn, thả nút ⇒ máy **nhận giọng trên máy** thành chữ (máy không chạy được thì gửi file ghi âm để Groq Whisper chuyển), gửi lên edge function `voice-order`, function nhờ **Jev** hiểu câu thành món / combo / topping / số lượng / loại đơn / bàn, máy **tự lưu đơn mới** (không hỏi lại), hiện toast kết quả và **báo "Đã lưu"** cho quầy. Chỉ tạo đơn mới, không sửa đơn có sẵn ([ADR 0011](adr/0011-goi-mon-giong-noi-qua-jev.md)) |
| Kênh báo của quầy | `counter-announce-<quầy>`, `VoiceBus` | Realtime broadcast theo quầy, chỉ **tablet chạy app Android** nghe. Tin `created`: điện thoại vừa tạo đơn ⇒ tablet kêu âm "tạo đơn" 3 lần. Tin `said`: câu "Đã lưu: …" của đơn giọng nói ⇒ tablet đọc to. Không qua DB, lỡ thì không báo bù; không bao giờ đổi giỏ của tablet |
| Trang giỏ | — | Các dòng món trong giỏ chia theo chiều cao còn trống, chuyển bằng ▲▼ thay vì cuộn |
| Món | `products` | Có giá và định mức bao bì (`boxes_*`, `plates_dinein`, `cans`) |
| Ảnh món | `products.image_path` | Ảnh 4:3 của món, hiện nhỏ ở dòng món của thực đơn và danh sách món của chủ. Không bắt buộc. File ở bucket `product-images`, đường dẫn mới mỗi lần thay. Combo dùng ảnh món gốc; topping không có ảnh. UI nói "ảnh", không nói "chụp" một mình (trùng **ảnh chụp giá**) |
| Tag món | `tags`, `product_tags` | Nhóm chủ tự đặt (chỉ có tên), vd. "Chiên mắm", "Nước". Một món gắn **nhiều** tag (bảng nối `product_tags`); topping và combo không có tag. **Không** hiện thành badge ở đâu cả: dùng làm **nhóm lọc** ở cột nhóm màn Bán hàng. Tạo ngay trong form món, được lưu lại để món khác chọn. Ẩn = `active=false`. Không vào đơn / phiếu in. Cột cũ `products.tag_id`, `combos.tag_id`, `tags.text_color` / `bg_color` giữ nhưng thôi đọc. Khác **nhãn** của đơn |
| Chip giá | — | Nút lọc theo giá ở màn Bán hàng ("35k"), tự sinh từ giá các món trong nhóm đang chọn. Không phải tag |
| Topping | `toppings` | Thêm vào món, có thể cần thêm hộp khi mang về |
| Combo | `combos` | Món + topping cố định. Giá = tổng, không có giá combo riêng |
| Bán chạy | `menu_sales()` | Số phần bán 30 ngày gần nhất của món / topping / combo, gộp mọi quầy, bỏ đơn xóa. Thực đơn tablet xếp theo số này; bằng số thì theo **thứ tự** chủ nhập. Tải cùng danh mục nên thẻ không nhảy chỗ giữa lúc bán |
| Hết món | `sold_out` | Khóa món / topping theo quầy trong ngày; "bán lại" = ghi `cleared_at` |
| Loại đơn | `dine_type` | `dinein` tại chỗ, `takeaway` mang về, `delivery` ship |
| Phí ship | `ship_fee` | Chỉ đơn ship, đã nằm trong `total`. Với shipper ngoài, UI gọi là **phụ thu** |
| Kiểu ship | `ship_mode` | `shop` quán ship, `external` shipper ngoài |
| Shipper ngoài | `ship_mode = 'external'` | Người giao không phải của quán; quán trả tiền shipper từ két |
| Phụ thu | `ship_fee` (khi `external`) | Khách trả thêm cho đơn shipper ngoài, một lần cho cả đơn; bill in là "Phí ship" |
| Trả shipper | `ship_payout` | Tiền mặt lấy từ két đưa shipper ngoài; không nằm trong `total`, trừ vào tiền mặt kỳ vọng của ca thanh toán |
| Ảnh chụp giá | `*_snap` | Giá / tên lúc bán, lưu trong đơn; đổi giá không đổi đơn cũ |

## Tiền và đối soát

| Tiếng Việt (UI) | Code / DB | Nghĩa |
|---|---|---|
| TM / CK / Nợ | `payment_method` `cash` / `transfer` / `debt` | Hình thức thanh toán |
| Tiền lẻ đầu ca | `open_float`, `default_float` | Tiền mặt có sẵn khi mở ca |
| Bao bì | hộp `boxes`, dĩa `plates`, lon `cans` | Thứ được giao đầu ca và đếm lại cuối ca |
| Phần | `portions`, `paid_portions` | 1 suất món có định mức hộp hoặc dĩa (`boxes_*`, `plates_dinein`) trong đơn đã thu; combo tính theo món gốc. Món thêm, nước (chỉ lon), topping không tính. Hiện cạnh số đơn: "50 đơn đã thu (120 phần)" ở trang chủ chủ, báo cáo, chi tiết ca. Tính theo định mức **hiện tại** của món |
| Thứ phải đếm | `count_items` | Danh sách quầy bắt đếm khi đóng ca; ca chụp lại lúc mở, đổi công tắc chỉ áp dụng từ ca sau |
| Đếm mù | — | Nhân viên đếm cuối ca mà không thấy số kỳ vọng |
| Giờ tự đóng ca | `auto_close_at` | Giờ cố định trong ngày (giờ VN) chủ cài cho từng quầy; null = tắt. Đến giờ đó ca còn mở của quầy bị server đóng |
| Ca tự đóng | `shifts.auto_closed` | Ca do server đóng theo giờ tự đóng ca. Không có số đếm, không nhập bù; báo cáo ghi "Tự đóng – không đếm" |
| Đối soát | `reconcile_shift` | So hàng giao – đơn bán – tiền thu của một ca, tính ở server |
| Bổ sung giữa ca | `shift_adjustments` | Chủ giao thêm hộp / dĩa / tiền giữa ca |
| Khoản chi | `shift_expenses` | Tiền mặt lấy từ két của một ca để mua đồ (đá, ga…). Nhân viên ghi trên tablet (nút **"Chi tiền"**) hoặc chủ ghi ở chi tiết ca. Có số tiền + ghi chú bắt buộc, không có danh mục. Trừ vào tiền mặt kỳ vọng. Ghi nhầm thì hủy (`voided_at`) |
| Ghi chú gần đây | — | Các ghi chú khoản chi dùng nhiều nhất 30 ngày qua, hiện thành nút để bấm lại. Tính từ lịch sử, không có bảng riêng |
| Nhập theo nghìn | `MoneyInput` | Cách nhập mọi ô tiền: gõ `50` = 50.000đ, đuôi `.000đ` cố định |
| Khách nợ | `customers` | Khách của đơn ship hoặc đơn ghi nợ, kể cả khi chưa từng nợ. Tự tạo từ đơn; chủ xem, sửa, ẩn ở **Sổ nợ**. DB có cột gộp (`merged_into_id`) nhưng chưa có chức năng gộp |
| Khách ẩn | `customers.hidden_at` | Khách chủ đã ẩn ở Sổ nợ: không hiện ở các chỗ chọn khách, đơn cũ và báo cáo không đổi. Chỉ ẩn được khi dư nợ = 0; có đơn mới thì tự hiện lại |
| Đơn đã mua | — | Thẻ trong trang khách ở Sổ nợ: mọi đơn đã thanh toán có gắn khách (đơn ship và đơn ghi nợ), gồm phí ship. Khác **Lịch sử nợ** (chỉ khoản nợ, có nhãn Chưa trả / Đã trả, và lần trả) |
| Thu nợ | `debt_payments` | Khách trả nợ, bằng TM hoặc CK. Từ 25/12/2026 chỉ chủ thu, theo đơn |
| Thu nợ theo đơn | `debt_payment_orders` | Mỗi lần thu nợ trả trọn một hoặc nhiều đơn khách chọn (kể cả đơn mới trước đơn cũ); không trả một phần đơn. ADR 0012 |
| Đơn nợ đã trả | `debt_payment_orders.order_id` | Đơn ghi nợ đã nằm trong một lần thu nợ. Vẫn giữ `payment_method = debt`; báo cáo tính vào TM / CK ở ca ghi nợ. Không đổi tiền / hình thức / khách, không xóa, không chuyển nợ |
| Bill nợ | — | Ảnh gửi khách qua Zalo / Messenger (bảng chia sẻ của máy): các đơn chưa trả, dư nợ, QR chuyển khoản số tiền = dư nợ. Khác **bill** bán hàng (không bao giờ có nợ) |
| Mẫu tin bill nợ | — | Dòng chữ gửi kèm bill nợ, một mẫu chung trong Cài đặt, ô `{khach}` `{du_no}` `{quan}` |
| Dư nợ | — | Σ đơn ghi nợ − Σ thu nợ, tính trên khách gốc sau khi gộp |

## Vai trò và hệ thống

| Tiếng Việt (UI) | Code / DB | Nghĩa |
|---|---|---|
| Chủ | vai trò `owner` | Một tài khoản email + mật khẩu |
| Chế độ chủ | — | Phiên chủ tạm trên một máy, vào bằng mật khẩu hoặc PIN, tự thoát sau 2 phút |
| PIN | `owner_device_pins` | PIN 6 số riêng từng máy để vào chế độ chủ |
| Kích hoạt | `activate-tablet` | Chủ đăng nhập rồi chọn quầy ⇒ máy nhận phiên vai trò `tablet` |
| Nhân viên | `staff` | Chọn tên khi mở ca, không PIN |
| Thao tác | `sync_push`, `op_id` | Mọi ghi từ tablet đi qua RPC idempotent này; gửi lại cùng `op_id` không ghi hai lần |
| Hợp đồng ghi đơn | `domain/orderWrite.ts` | Luật chung cho payload tạo / sửa đơn (ship, địa chỉ, khách, nhãn, bàn, tổng); client, fake và server cùng theo |
| Lý do từ chối | `RejectReason` | Mã `sync_push` trả khi không ghi thao tác (vd. `bad_ship_payout`); mỗi mã một câu thông báo |
| Nhịp realtime | `live_pulse` | Bộ đếm tăng khi có thay đổi; tablet nghe bảng này thay vì `orders` |
| Nhật ký | `audit_log` | Mọi thao tác đều ghi lại, kèm trước / sau |
| Chủ sửa đơn | `owner_edited` | Chủ sửa đơn đã thanh toán |
| Phiếu bếp / Bill | `print_jobs.kind` `kitchen` / `bill` | Hai loại phiếu in |
| Phiếu "ĐÃ SỬA" | `print_jobs.detail` | Phiếu bếp in lại khi sửa đơn, chỉ món thêm / bớt |
| In từ xa | `print_jobs` | Máy không in được (điện thoại chủ) tạo lệnh, tablet của quầy nhận và in |
| Mẫu in | `print_template` | Một mẫu chung cho phiếu bếp và bill |
| QR thanh toán | `print_template.pay_qr` | VietQR tĩnh của quán; bill (đơn chuyển khoản và mọi đơn ship) in kèm số tiền Tổng và mã đơn làm nội dung chuyển khoản. Bill đơn ship in thêm tên khách, SĐT, địa chỉ ship (dòng nào có mới in) |
| Sổ lương | `payroll_entries` | Thưởng / trừ / ứng / trả / ngày công; không sửa, ghi nhầm thì hủy |
| Jev | `TYPESAFE_API_KEY` | Mô hình AI của dịch vụ ngoài **TypeSafe** (trả phí theo request), chỉ dùng cho gọi món bằng giọng nói. Key là secret Supabase, chỉ edge function `voice-order` đọc; web và APK không bao giờ thấy key |
| Nhận giọng trên máy | `src/voice/asr`, TinyASR | [ADR 0013](adr/0013-nhan-giong-tren-may-tinyasr.md): máy tự chuyển file ghi âm thành chữ bằng mô hình **TinyASR** (WebAssembly, gói tiếng Việt) rồi chỉ gửi chữ lên `voice-order`. Máy không chạy được ⇒ **dự phòng** gửi file ghi âm để server chuyển bằng Groq Whisper như cũ |
| Sao lưu đêm | `nightly-backup`, `backup_runs` | Zip mọi bảng gửi vào Telegram lúc 03:00 |
