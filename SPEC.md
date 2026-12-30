# Laodai POS — Đặc tả (Đợt 1)

POS cá nhân cho quán nhỏ: sáng 2 điểm bán xôi chạy song song, trưa 1 điểm cơm gà (dùng lại tablet của một điểm xôi). Mục tiêu: **dễ bấm**, **mọi thao tác có dấu vết**, và **đối chiếu được ba nguồn: hàng giao – đơn bán – tiền thu**.

> Nguyên tắc chống gian lận: phần mềm không chặn được việc thu tiền mà không bấm đơn, nên hệ thống không cố chặn mà **ghi lại mọi thứ để chủ chất vấn**. Nhân viên **không bao giờ thấy doanh thu / tổng số đơn / số kỳ vọng**, nên khi đếm cuối ca họ không thể "đếm cho khớp".

---

## 1. Kiến trúc

| Thành phần | Lựa chọn |
|---|---|
| App | PWA (React + Vite + TypeScript, Tailwind, `vite-plugin-pwa`) — một app, hai chế độ: **Bán hàng** (tablet) và **Chủ** (điện thoại) |
| Dữ liệu trên máy | Không lưu dữ liệu bán hàng trên máy: đọc / ghi thẳng Supabase, cập nhật qua Realtime |
| Backend | Supabase: Postgres + RLS, Auth, Realtime, Storage (chỉ ảnh món), Edge Functions, `pg_cron` |
| Thông báo | Telegram bot (Edge Function), đồng thời ghi nhật ký trong app |
| Gọi món bằng giọng nói | Chuyển giọng thành chữ: **TinyASR chạy trên máy** (WebAssembly, gói tiếng Việt, ADR 0013); máy không chạy được ⇒ dự phòng **Groq `whisper-large-v3`** (API chuẩn OpenAI, trả phí theo giây âm thanh). Hiểu câu: **Jev** của TypeSafe (trả phí theo request). Groq và Jev chỉ gọi từ Edge Function `voice-order` (mục 4.12, ADR 0011) |
| Hosting | Cloudflare Pages (free) |
| Thiết bị | Tablet Android cũ (Chrome 90+), bật **ghim màn hình**. Nhận giọng trên máy cần Chrome / WebView 91+ (WASM SIMD); máy cũ hơn đi Groq |

Chi phí vận hành dự kiến: 0đ/tháng (gói free), cộng phí Jev theo số lần gọi món bằng giọng nói và phí Groq STT cho các lượt phải dùng dự phòng.

### 1.1 Realtime, server là nguồn sự thật
- Không có chế độ offline: nhiều máy có thể dùng chung một hồ sơ tablet (vd. hai tablet ở cùng điểm bán) nên ca, hàng đợi, mã đơn phải có **một bản duy nhất trên server** để không xung đột.
- Mỗi thao tác (mở ca, tạo / sửa / ra món / xóa / thanh toán đơn, thu nợ, đóng ca) gọi thẳng RPC **idempotent** `sync_push` và chỉ coi là xong khi server trả lời. Mất mạng ⇒ báo "Mất kết nối", thao tác không lưu; bấm lại khi có mạng. Gửi lại sau khi mất phản hồi dùng lại `op_id` ⇒ server không ghi hai lần.
- Server cấp **mã đơn** và **số thứ tự** (`device_seq`) trong khóa theo hồ sơ tablet ⇒ hai máy không bao giờ trùng mã / trùng số. Giờ thực hiện là giờ server.
- Tablet nghe thay đổi qua Supabase Realtime trên bảng `live_pulse` (mỗi thay đổi của đơn / ca / danh mục tăng một bộ đếm): máy khác mở ca, tạo / thanh toán đơn, chủ đổi giá ⇒ mọi máy cập nhật ngay. Không nghe thẳng bảng `orders` vì RLS giấu đơn đã thanh toán với tablet.
- Máy khác vừa thanh toán / xóa / đóng ca mà máy này chưa kịp thấy ⇒ server từ chối, tablet báo rõ ("đơn đã được thanh toán ở máy khác") và tải lại.
- Tablet không giữ dữ liệu doanh thu: không có bản sao đơn nào trên máy, RLS chỉ cho đọc đơn đang mở.

### 1.2 Đăng nhập & phân quyền
- **Chủ**: 1 tài khoản (email + mật khẩu), dùng trên nhiều thiết bị.
- **Mọi thiết bị cùng một luồng** (tablet hay điện thoại chủ như nhau): vào app → chủ **đăng nhập 1 lần** → chọn **quầy** (trong dữ liệu là `tablet_profiles`, vd. "Tablet A") → Edge Function cấp **phiên vai trò `tablet`** và hủy phiên chủ trên máy đó. Báo Telegram: "Tablet A vừa được đăng nhập". Không có form đăng nhập chủ riêng cho điện thoại.
  - Vai trò `tablet` bị RLS giới hạn: chỉ đọc menu/nhân viên/khách nợ, chỉ thao tác **đơn đang mở** của hồ sơ tablet mình, không đọc được đơn đã thanh toán, ca đã đóng, báo cáo, nhật ký.
  - ⇒ "Nhân viên không thấy doanh thu" được đảm bảo ở **tầng dữ liệu**, không chỉ ẩn giao diện.
- **Chế độ chủ** (mọi thiết bị): nhập lại mật khẩu chủ, hoặc **mã PIN 6 số của riêng máy đó** (vào bằng mật khẩu trên máy chưa có PIN ⇒ hỏi cài PIN; mỗi máy một PIN, sai 5 lần liền ⇒ PIN máy đó bị xóa, phải nhập mật khẩu; chủ xem / xóa PIN từng máy ở màn "Quầy của máy này") → phiên chủ tạm thời (chỉ trong bộ nhớ, tải lại trang là mất), **tự thoát sau 2 phút** không thao tác, trở lại phiên `tablet`. Mỗi lần vào đều báo Telegram.
- Nhân viên: **chọn tên**, không PIN.
- **Secret dịch vụ ngoài** chỉ nằm trong secret của Edge Function (`supabase secrets set`), không bao giờ trong web hay APK: `TELEGRAM_BOT_TOKEN`, `TYPESAFE_API_KEY` (Jev), `STT_API_KEY` (Groq, mục 4.12). Edge Function `voice-order` chỉ nhận phiên vai trò `tablet` có **ca đang mở**, đọc menu theo quầy của phiên (không tin menu tablet gửi lên), file ghi âm (m4a / webm / ogg) ≤ 1 MB, chữ STT trả về cắt còn ≤ 300 ký tự, không lưu file ghi âm. Giới hạn tần suất đặt ở console TypeSafe và Groq (theo tổ chức).

---

## 2. Khái niệm

- **Điểm bán**: Xôi A, Xôi B, Cơm gà. Mỗi điểm dùng một **menu** (Xôi A & Xôi B dùng chung menu "Xôi").
- **Hồ sơ tablet**: tên, danh sách điểm bán được phép, số **mặc định đầu ca** (hộp, dĩa, tiền lẻ). Không có màn quản lý thiết bị/thu hồi.
- **Ca** = 1 nhân viên + 1 hồ sơ tablet + khoảng thời gian. Đơn vị chịu trách nhiệm về **tiền mặt, hộp, dĩa**. Mỗi tablet tại một thời điểm chỉ có 1 ca mở.
- **Đơn** gắn nhãn **điểm bán** (chọn bằng tab trong ca, không cần đóng ca khi chuyển xôi ↔ cơm gà).

---

## 3. Mô hình dữ liệu (Postgres)

```
settings          (singleton) telegram_chat_id, wait_yellow_min=5, wait_red_min=10,
                  daily_summary_time, timezone='Asia/Ho_Chi_Minh'
staff             id, name, active
staff_details     id (= staff.id), phone, id_number (CCCD 12 số / CMND 9 số), birthday (đều tùy chọn),
                  day_rate (lương một ngày)                       -- chỉ chủ đọc (tablet đọc được staff)
payroll_entries   id, staff_id, month (ngày 1), kind (bonus|deduction|advance|payment|days),
                  amount, note, at, voided_at                     -- sổ lương; không sửa/xóa, ghi nhầm thì hủy
staff_day_marks   id, staff_id, day, kind (off|work), reason, at   -- đánh dấu ngày trên lịch (1/ngày); work = có làm không mở ca ⇒ +1 công
menus             id, name                                   -- "Xôi", "Cơm gà"
tablet_profiles   id, name, menu_id, default_dine_type (dinein|takeaway),   -- quầy, ADR 0009 (bỏ points)
                  default_boxes, default_plates, default_cans, default_float, count_items,
                  auto_print_kitchen, auto_reprint_kitchen_on_edit, auto_print_bill,  -- bool, mục 12
                  auto_close_at                               -- giờ tự đóng ca (time, giờ quán); null = tắt, mục 4.6
tables            id, tablet_profile_id, name (≤ 10 ký tự), sort, active  -- bàn của quầy, ADR 0010;
                  -- tên không trùng trong quầy (chỉ xét bàn đang dùng); quầy luôn có ≥ 1 bàn đang dùng,
                  -- quầy mới tự có 12 bàn "1"–"12"; tablet chỉ đọc bàn của quầy mình
print_template    (singleton) jsonb mẫu in chung cho phiếu bếp + bill (mục 12.4)
print_jobs        id, kind (kitchen|bill|test), order_id, order_rev, tablet_profile_id,
                  source (auto|staff|owner), status (pending|claimed|printed|failed|expired),
                  device_id, detail (jsonb: món thêm/bớt của phiếu "ĐÃ SỬA"),
                  created_at, claimed_at, finished_at, error  -- mục 12.6
products          id, menu_id, name, price, sort, active,
                  boxes_takeaway, boxes_dinein, plates_dinein, -- định mức bao bì
                  cans, image_path,                           -- ảnh món (null = chưa có), mục 4.10
                  tag_id                                      -- cột cũ (1 tag), thôi đọc: thay bằng product_tags
toppings          id, menu_id, name, price, extra_box_takeaway bool, sort, active
combos            id, menu_id, name, product_id, topping_ids[], sort, active, tag_id  -- tag_id cũ, thôi đọc
tags              id, name (≤ 16 ký tự, không trùng hoa thường), text_color, bg_color, active  -- mục 4.11; màu cũ, thôi đọc
product_tags      product_id, tag_id (khóa chính hai cột)     -- món gắn nhiều tag, mục 4.11; bỏ tag = xóa dòng
price_history     id, entity_type, entity_id, old_price, new_price, changed_at
sold_out          tablet_profile_id, item_kind (product|topping), item_id, day, at, shift_id,
                  cleared_at, cleared_shift_id                -- hết món trong ngày (mục 4.8); bán lại = ghi cleared_at

shifts            id, tablet_profile_id, staff_id, opened_at, closed_at,
                  open_boxes, open_plates, open_float,           -- lấy từ mặc định
                  close_boxes_left, close_plates_left, close_cash_counted,
                  status (open|closed), recalculated_at,
                  auto_closed                                 -- server tự đóng theo giờ của quầy, không số đếm (4.6)
shift_adjustments id, shift_id, kind (boxes|plates|cash), qty, note, at  -- chủ bổ sung giữa ca
shift_expenses    id, shift_id, amount, note, actor_kind (staff|owner), staff_id,  -- khoản chi (4.9)
                  at, voided_at, void_actor_kind              -- amount > 0, bội 1.000; note bắt buộc

orders            id, device_seq, tablet_profile_id, code,   -- code: "3F5"
                  label, table_no,                      -- table_no = TÊN bàn (≤ 10 ký tự), không khóa ngoại (ADR 0010)
                  dine_type (dinein|takeaway|delivery),
                  address, ship_fee,                    -- chỉ đơn ship; ship_fee 0–50.000, bội 1.000, đã nằm trong total
                  ship_mode (shop|external),            -- kiểu ship; không phải đơn ship ⇒ shop
                  ship_payout,                          -- trả shipper ngoài; chỉ external, 1.000–50.000, bội 1.000;
                                                        -- KHÔNG nằm trong total, là tiền mặt lấy từ két
                  status (open|served|paid|deleted),
                  opened_shift_id, paid_shift_id,
                  created_at, served_at, paid_at, deleted_at, delete_reason,
                  total, payment_method (cash|transfer|debt), cash_given,
                  customer_id, owner_edited bool
order_items       id, order_id, product_id, name_snap, unit_price_snap, qty,
                  toppings_snap jsonb  -- [{id,name,price,extra_box}]

customers         id, name, description, phone, address, merged_into_id, hidden_at (khách ẩn), created_by_shift_id
debt_payments     id, customer_id, amount, method (cash|transfer), shift_id, at
debt_payment_orders payment_id, order_id (duy nhất: mỗi đơn chỉ trả một lần), amount

audit_log         id, at, synced_at, actor_kind (staff|owner), staff_id,
                  tablet_profile_id, shift_id, action, entity, entity_id,
                  before jsonb, after jsonb, reason
```

Ghi chú:
- Giá trong đơn là **ảnh chụp** (`*_snap`) tại thời điểm bán; đổi giá không làm đổi đơn cũ.
- Dư nợ khách = Σ `orders.total` (payment_method = debt) − Σ `debt_payments.amount`, tính trên khách gốc sau khi gộp.
- **Thu nợ theo đơn** (ADR 0012): mỗi lần thu nợ trả trọn một hoặc nhiều đơn, ghi ở `debt_payment_orders`. Đơn có dòng ở đây là **đơn nợ đã trả**. `orders.payment_method` của đơn nợ giữ `debt` sau khi trả. Lần thu cũ được gán vào đơn theo cũ nhất trước khi migration.
- Không có hard delete ở bất kỳ bảng nghiệp vụ nào.

---

## 4. Luồng nghiệp vụ

### 4.1 Mở ca (tablet)
1. Chọn tên nhân viên → **Mở ca**. Không nhập gì thêm.
2. Ca nhận `open_boxes / open_plates / open_float` từ mặc định của hồ sơ tablet.
3. Đơn còn mở từ ca trước của tablet này hiển thị tiếp trong hàng đợi.
4. Telegram: "🟢 Lan mở ca – Tablet A – 05:42".

Chủ có thể **bổ sung giữa ca** (vd. "+50 hộp", "+200k tiền lẻ") từ điện thoại → `shift_adjustments`.

### 4.2 Tạo / sửa đơn
Gọi món và sửa đơn nằm ngay trong màn **Bán hàng** (mục 4.3): thực đơn ở giữa, giỏ bên phải (điện thoại: giỏ ở đáy).
- **Đơn đang chọn**: không chọn thẻ nào trong hàng đợi ⇒ giỏ là đơn mới trống. Bấm một thẻ ⇒ giỏ sửa đơn đó (thẻ viền nổi bật; điện thoại: giỏ tự mở rộng); bấm thẻ khác ⇒ chuyển thẳng sang đơn đó.
  - **Bỏ chọn** (về đơn mới), như bỏ focus một ô nhập: bấm vùng trống của hàng đợi (giữa / sau các thẻ, hàng chip), bấm nút **✕** trên đầu giỏ, hoặc bấm lại thẻ đang chọn. Bấm vào thực đơn hoặc giỏ không bỏ chọn.
  - Rời đơn (bỏ chọn, chọn thẻ khác, sang màn khác): đơn đã lưu còn món ⇒ tự lưu rồi đi, không hỏi; đơn mới chưa lưu đã có món, hoặc đơn ship không lưu được (thiếu tiền trả shipper) ⇒ hỏi **"Bỏ thay đổi?"**.
  - Lưu / ra món đơn mới ⇒ thẻ đơn đó xuất hiện trong hàng đợi, giỏ về đơn mới trống. Thanh toán / xóa xong ⇒ toast, giỏ về đơn mới trống.
- Thực đơn là **menu của quầy** (ADR 0009). Đơn và hết món ghi theo quầy.
- **Danh sách dòng món** (mục 4.10) lọc theo **nhóm** (tag món) + **chip giá** (mục 4.11). **Bấm món ⇒ thêm thẳng 1 phần vào giỏ**, không có bảng chọn topping (khách thêm gì thì bấm thêm món khác). Đơn cũ có topping vẫn hiện topping ở giỏ / màn chủ. Màn bán **không hiện combo** (combo cũ trong đơn vẫn hiện ở giỏ / màn chủ).
- Nút **Tại chỗ / Mang về** (mặc định theo quầy); ô **nhãn** ngắn (tùy chọn, mọi loại đơn).
- **Bàn** (ADR 0010): đơn Tại chỗ bắt buộc có bàn của quầy. Không có ô gõ bàn tự do: nút **"Bàn X"** mở bảng chọn dạng lưới 4 cột (cùng kiểu ô bàn ở mục 4.3; bàn đang chọn cam đặc). Bàn đang có đơn vẫn chọn được, dòng dưới ghi "có đơn". Không có "Không bàn".
  - **Tự gán**: đơn thành Tại chỗ (mặc định của quầy, hoặc bấm Tại chỗ) ⇒ gán **bàn trống đầu tiên** theo thứ tự chủ đặt ("trống" = không có đơn đang mở nào mà máy này thấy). Đơn tạo từ ô bàn ⇒ dùng bàn đó.
  - Hết bàn trống ⇒ nút bàn đỏ **"Chọn bàn"**; **Tạo đơn / Thanh toán bị chặn** tới khi chọn bàn.
  - Đổi sang Mang về / Ship ⇒ xóa bàn. Chuyển bàn = mở đơn rồi chọn bàn khác (sửa đơn bình thường, có nhật ký).
  - Luật bắt buộc bàn **chỉ kiểm ở giỏ**; hợp đồng ghi đơn và `sync_push` không đổi (đơn offline không bị từ chối).
  - Đơn lưu **tên** bàn vào `table_no`. Thẻ đơn điện thoại và phiếu in hiện "Bàn 3 · nhãn".
- Nhân viên **thấy giá**, không sửa được giá; không có giảm giá.
- **Ship**: địa chỉ và khách đều tùy chọn (Telegram báo khi tạo / đổi địa chỉ / đổi khách; chưa có địa chỉ ⇒ tin ghi "(chưa có địa chỉ)"). Đơn ship không có địa chỉ không xóa địa chỉ đã lưu của khách. Hàng nút **phí ship** +5k · +10k · +15k · +20k (bấm lại mức đang chọn = bỏ phí); phí cộng vào tổng đơn. Đổi sang Tại chỗ / Mang về ⇒ bỏ địa chỉ, khách và phí. Server kiểm `tổng = tiền món + phí ship` (`total_mismatch`), phí sai mức ⇒ `bad_ship_fee`.
  - Điện thoại: bấm Ship không bật bàn phím; một hàng "Địa chỉ, khách" mở bảng nhập riêng. Tablet: ô khách + địa chỉ nằm ngay trong giỏ.
  - **Kiểu ship**: công tắc **Quán ship / Shipper ngoài** ngay trên hàng phí.
    - **Quán ship** (`shop`): như trên, khách trả phí ship, tiền nằm trong két.
    - **Shipper ngoài** (`external`): hàng phí đổi tên thành **"Phụ thu"** (vẫn là `ship_fee`, cùng 4 mức, bấm lại = 0, tính **một lần cho cả đơn**, không theo số món). Thêm hàng **"Trả shipper"** +5k · +10k · +15k · +20k, **bắt buộc chọn** (thiếu ⇒ chưa lưu / ra món / thanh toán được; bấm lại mức đang chọn không bỏ được). Tiền trả shipper **không** cộng vào tổng đơn.
    - **Mặc định theo ca**: đơn ship mới lấy kiểu ship, phụ thu / phí ship và mức trả shipper của **đơn ship gần nhất của ca** (đọc từ server, nên mọi máy dùng chung quầy thấy giống nhau). Đơn ship đầu ca: Quán ship, chưa chọn phí.
    - Đổi qua lại hai kiểu được đến khi thanh toán. Đổi sang Quán ship ⇒ bỏ tiền trả shipper (phí giữ nguyên). Đổi sang Tại chỗ / Mang về ⇒ bỏ cả kiểu ship (về `shop`) và tiền trả shipper.
    - Server kiểm: `shop` ⇒ `ship_payout = 0`; `external` ⇒ `ship_payout` 1.000–50.000, bội 1.000 (`bad_ship_payout`); không phải đơn ship ⇒ `shop`, `0` (bỏ như bỏ địa chỉ). Bốn mức nằm ở client.
- Đơn đang mở (`open`/`served`): nhân viên sửa món & xóa đơn được. Mọi thay đổi ghi `audit_log` (trước/sau).
  - **Xóa đơn** → chọn nhanh lý do (1 chạm: bấm nhầm / khách bỏ về / khách đổi ý / khác) → Telegram ngay, kèm nội dung đơn và trạng thái lúc xóa (đã ra món hay chưa).

### 4.3 Bán hàng và hàng đợi (màn hình chính tablet)
Màn **Bán hàng** gộp hàng đợi, gọi món (4.2) và thanh toán (4.4) vào một màn. **Hàng đợi** là các đơn đang mở của quầy.
- Thứ tự (mọi nơi): chờ ra món trước, chờ thanh toán sau, trong mỗi nhóm đơn cũ nhất trước.
- **Tablet (≥ 768px): cột đơn bên trái** — thẻ trắng **"Bàn & đơn"** rộng 268px, cách mép 12px trên nền xám, cuộn dọc riêng, đứng trước cột nhóm món. Đầu thẻ: tiêu đề + chú thích màu Trống / Chờ ra món / Chờ thanh toán. Không còn dải ngang và bộ lọc Tất cả / Chờ ra món / Chờ thanh toán.
  - Ba mục xếp chồng, tiêu đề kèm số **đơn**: **Mang về (N)**, **Tại chỗ (N)**, **Đơn ship (N)**. Bấm tiêu đề để thu gọn / mở ra; máy nhớ mục thu gọn (localStorage). Mục thu gọn là thanh xám: tên mục bên trái, tóm tắt bên phải ("3 đơn · 2 chờ ra món"). Mục rỗng vẫn hiện "(0)" kèm dòng xám "Chưa có đơn"; Tại chỗ luôn hiện lưới bàn.
  - **Ô** (một kiểu cho cả 3 mục): lưới 4 cột, ô 56×52, bo 10. Dòng trên: tên bàn (Tại chỗ) hoặc mã đơn không có `#` (Mang về, Ship). Dòng dưới: "số món · tổng rút gọn" (`2 · 59k`); ô trống ghi "trống". Màu: trống xám `#f6f6f6`; chờ ra món nền `#ffeee7` chữ `#c2380a`; chờ thanh toán nền `#e8efff` chữ `#1d4ed8`; đang chọn cam đặc `#fe4e10` chữ trắng. Không có đồng hồ chờ, nhãn, badge ship trên ô.
  - **Ô bàn**: các bàn đang dùng của quầy theo thứ tự chủ đặt. "Có khách" khi có đơn đang mở trùng tên bàn (nhiều đơn cùng bàn ⇒ đơn cũ nhất). Bấm ô có đơn ⇒ mở đơn đó trong giỏ; ô trống ⇒ giỏ thành đơn mới Tại chỗ gán sẵn bàn đó; bấm lại ô đang chọn hoặc ✕ trong giỏ ⇒ bỏ chọn.
  - Hiệu ứng vào / ra / "Đã thanh toán" áp cho ô. Cuộn để ô đang chọn luôn trong tầm nhìn; ẩn ô của đơn đang thu tiền ngay.
- **Điện thoại**: dải thẻ cuộn ngang ở đầu màn, chip lọc **Tất cả · Mang về · Tại chỗ · Ship** kèm số đơn; mặc định Tất cả. Không có lưới bàn. Không có đơn ⇒ "Chưa có đơn đang mở".
  - Mỗi thẻ đơn: **mã đơn** `A30`, "Bàn 3 · nhãn", số món, **đồng hồ chờ**, tổng tiền đơn, badge trạng thái. Không có số thứ tự, tóm tắt món hay nút thao tác: bấm thẻ để mở đơn trong giỏ.
  - Đơn ship: badge "+10k ship" (quán ship, khi phí > 0); đơn shipper ngoài thì badge **"Ship ngoài · trả 10k"** để nhắc lấy tiền két đưa shipper.
  - Chờ ra món đổi màu: vàng ≥ 5 phút, đỏ ≥ 10 phút (chủ chỉnh).
- Chọn đơn rồi bấm **Đã ra món** trong giỏ → đơn chuyển nhóm, lưu `served_at`.
- Thông báo một lần (đã thanh toán, đã xóa, đơn đổi ở máy khác, in lỗi) hiện bằng **toast**.
- Mã đơn: 1 chữ + 2 số, ví dụ `A30` (chữ đầu bỏ `I L O`), ngẫu nhiên, không trùng trong ngày của tablet. Không phản ánh số lượng đơn.

### 4.4 Thanh toán
Thanh toán ngay trong giỏ của màn Bán hàng, không có màn riêng. Chân giỏ chỉ có nút: nút chính **"Thanh toán · <tổng>"**, đơn mới thêm **Tạo đơn**, đơn đã tạo thêm **Đã ra món** (khi còn chờ ra món) và **Xóa đơn**. Số món, phí ship và hàng **TM · CK · Ghi nợ** chỉ hiện sau khi bấm Thanh toán (mặc định Tiền mặt); Ghi nợ mở thành bảng đè lên giỏ.
**Tạo đơn** giữ đơn vừa tạo làm đơn đang chọn (giỏ không về đơn mới) để ra món / thanh toán tiếp; bấm ✕ để về đơn mới.
Chọn một hình thức (không chia, không nợ một phần). Số cần thu là tổng đơn, **đã gồm phí ship** (giỏ hiện dòng "Phí ship" riêng):
- **Tiền mặt**: nút mệnh giá nhanh "Khách đưa" (đủ tiền, 50k, 100k, 200k, 500k, nhập tay) → hiện tiền thối.
- **Chuyển khoản**: nhân viên xác nhận đã nhận.
- **Ghi nợ**: ô tên (bắt buộc) với **gợi ý khách có sẵn**; ô mô tả ("giáo viên", "20 Lê Lợi") và SĐT tùy chọn; tên mới → tự tạo khách. Telegram ngay.

Sau khi thanh toán, đơn **biến mất khỏi tablet** và nhân viên không sửa được nữa. Tiền tính vào **ca đang mở lúc thu** (`paid_shift_id`), kể cả khi đơn được mở từ ca trước.

Đơn shipper ngoài: giỏ hiện dòng **"Trả shipper −10.000 (lấy từ két)"** dưới tổng để nhắc; số cần thu vẫn là tổng đơn. Tiền trả shipper **luôn là tiền mặt từ két**, bất kể khách trả TM / CK / Nợ, và được tính vào **ca thanh toán đơn** (`paid_shift_id`). Đơn bị xóa ⇒ không có khoản chi (đã đưa tiền shipper rồi mới xóa thì chủ ghi chú lúc đối soát).

### 4.5 Thu nợ (chỉ chủ, theo đơn)
Chỉ chủ thu nợ, ở trang khách trong Sổ nợ; tablet không còn màn Thu nợ (từ 25/12/2026; lần thu cũ của nhân viên vẫn giữ). Danh sách **đơn chưa trả** có ô tick và nút **"Trả hết"** (tick mọi đơn) → số tiền = tổng các đơn đã tick, không sửa được → chọn TM / CK → lưu. Mỗi lần thu trả trọn ít nhất một đơn, không trả một phần đơn; khách trả đơn mới khi đơn cũ chưa trả cũng được. Telegram ngay, kèm mã các đơn.

Đơn nợ đã trả tính như đơn trả bằng hình thức khách đã trả nợ, **ở ca và ngày đã ghi nợ**: báo cáo chuyển từ Nợ sang TM / CK, doanh thu không đổi; tiền mặt cộng vào tiền mặt kỳ vọng của ca đã ghi nợ, kể cả ca đã đóng (mục 5). Không gửi lại Telegram đóng ca / tổng kết ngày.

Đơn nợ đã trả: chủ không đổi được tổng tiền, hình thức thanh toán, khách, không xóa và không chuyển nợ được.

### 4.6 Đóng ca (đếm mù)
1. Nhân viên nhập: **số hộp còn lại**, **số dĩa sạch còn lại**, **tiền mặt đếm được**.
2. Xác nhận → màn hình chỉ hiện "Đã đóng ca". Không hiện số kỳ vọng hay chênh lệch.
3. Không chặn nếu còn đơn mở; đơn mở vẫn thuộc ca cũ và chuyển tiếp sang ca sau.
4. Server tính đối soát (mục 5) → Telegram báo cáo ca.

**Tự đóng ca**: chủ bật **giờ tự đóng ca** cho từng quầy (Cài đặt → Quầy, mặc định 23:00). `pg_cron` chạy mỗi phút: ca còn mở đã tới mốc
(lần đầu giờ đó tới **sau** lúc mở ca; mở 23:30 với giờ 23:00 ⇒ đóng 23:00 hôm sau) thì server đóng (`auto_closed = true`, người làm `system`).
Không có số đếm và không nhập bù: đối soát chỉ có kỳ vọng, không có chênh lệch; chủ thấy nhãn "Tự đóng – không đếm".
Đơn mở chuyển sang ca sau như đóng ca thường. Tablet đang mở ca ⇒ về màn mở ca, báo "Ca trước đã tự đóng lúc 23:00".

### 4.7 Chủ sửa đơn đã thanh toán
Chỉ trên chế độ chủ. Sửa món / hình thức thanh toán / khách nợ (chọn khách đang nợ, tìm khách có sẵn, hoặc thêm khách nợ mới như tablet: tên bắt buộc, mô tả / SĐT tùy chọn, tạo khi lưu), có log trước/sau, `owner_edited = true`. Đơn nợ đã trả (mục 4.5) không đổi được tổng tiền, hình thức thanh toán, khách và không xóa được. Với đơn ship, chủ sửa được thêm **kiểu ship, phí ship / phụ thu, tiền trả shipper** (cùng luật như 4.2; tổng mới = tiền món mới + phí ship mới). Không sửa những thứ này thì giữ nguyên. Nếu ca đã đóng → **tính lại** đối soát, đánh dấu "đã điều chỉnh".

Chủ cũng **xóa được đơn** ở màn chi tiết đơn (mọi trạng thái trừ đã xóa), chọn lý do 1 chạm như tablet. Đơn đã thanh toán: bỏ thông tin thanh toán khỏi đơn (bản trước nằm trong nhật ký), doanh thu / nợ khách không còn tính đơn này; ca đã đóng → **tính lại** đối soát, đánh dấu "đã điều chỉnh". Telegram báo "Chủ xóa đơn …".

### 4.8 Hết món
- Màn đơn có nút **"Báo hết món"** → chế độ đánh dấu: bấm món hoặc topping để báo **hết** / **bán lại**. Bấm **Xong** để về bán tiếp.
- Hết món tính **theo điểm bán đang chọn** (Xôi A hết xôi gấc thì Xôi B vẫn bán) và **chỉ trong ngày kinh doanh** (giờ VN): sang ngày mới thì tự bán lại, không cần ai bỏ.
- Món hết: mờ, gạch tên, nhãn **"Hết"**, không bấm được. Combo có món chính hoặc topping đang hết cũng bị khóa. Màn bán không chọn topping; báo hết topping vẫn giữ (dòng topping ở nhóm "Tất cả" khi đang báo hết món).
- Cần ca đang mở. Ghi qua `sync_push` (`set_sold_out`), mọi máy cập nhật ngay qua `live_pulse`. Tablet đọc bằng RPC `sold_out_today()` (chỉ điểm bán của quầy mình).
- Server **không chặn** đơn có món đang hết (máy khác có thể vừa báo hết lúc nhân viên đang bấm đơn). Chỉ khóa trên giao diện.
- Báo hết / bán lại ghi `audit_log` (kèm tên nhân viên, điểm bán), xem ở Nhật ký, lọc "Hết món". Không báo Telegram.

### 4.9 Khoản chi giữa ca
Lấy **tiền mặt từ két** của ca để mua đồ (đá, ga…). Chỉ chi, chỉ tiền mặt; chi phí trả bằng CK / tiền túi chủ không ghi ở đây. Xem [ADR 0006](docs/adr/0006-khoan-chi-giua-ca.md).
- **Tablet**: thanh tab trên (tablet) / ☰ (điện thoại) → **Chi tiền** (cần ca đang mở). Nhập số tiền (nhập theo nghìn, mục 7) + **ghi chú bắt buộc**. Hàng nút **ghi chú gần đây**: tối đa 8 ghi chú dùng nhiều nhất 30 ngày qua, mọi quầy, so khớp không phân biệt hoa thường / khoảng trắng thừa; bấm nút chỉ điền ghi chú, **không** điền số tiền. Lưu → màn xác nhận to "Chi **50.000đ** – mua đá?" → `sync_push` (`create_expense`). Mất mạng ⇒ không lưu, như mọi thao tác ([ADR 0001](docs/adr/0001-server-la-nguon-su-that.md)).
- Màn Chi tiền liệt kê các khoản chi của **ca đang mở** (cả khoản chủ ghi, nhãn "Chủ ghi") và tổng chi của ca. Không thấy ca khác.
- **Hủy**: nhân viên hủy được khoản chính nhân viên ghi khi ca còn mở (`void_expense`, `voided_at`); không sửa — nhầm thì hủy rồi ghi lại. Khoản chủ ghi thì nhân viên không hủy được.
- **Chủ**: ở chi tiết ca, nút **Ghi khoản chi** (cạnh bổ sung giữa ca), được cả với ca đã đóng; hủy hoặc sửa số tiền / ghi chú mọi khoản. Ca đã đóng ⇒ **tính lại** đối soát, đánh dấu "đã điều chỉnh".
- Mọi ghi / hủy / sửa ghi `audit_log` và báo Telegram ngay (mục 6). Không hạn mức, không chụp ảnh.

### 4.10 Ảnh món
Ảnh giúp nhân viên nhận món nhanh, ít bấm nhầm. Không phục vụ khách tự gọi món. Xem [ADR 0007](docs/adr/0007-anh-mon-tren-storage.md), Figma AM1–AM9 / AMP1–AMP9; thẻ ảnh phủ + khung 4:3 theo TMB1–TMB3 / TMBP1–TMBP3.
- Chỉ **món** có ảnh, không bắt buộc. Topping không có. **Combo** dùng ảnh của món gốc (`product_id`).
- **Dòng món** (thực đơn tablet + điện thoại, mục 4.11; thay lưới thẻ ảnh, kế hoạch [docs/plans/menu-dang-dong.md](docs/plans/menu-dang-dong.md)): dòng 64px, ảnh 44px bên trái (không ảnh / đang tải / tải lỗi ⇒ icon), tên một dòng (dài ⇒ "…"), giá bên phải; không có dòng phụ, không hiện tag. Món đang có trong giỏ ⇒ cụm − số + bên phải. Hết món ⇒ nhãn "Hết", chữ xám, giá gạch, ảnh xám. Ảnh **không** hiện trong giỏ, phiếu in hay báo cáo.
- **Chủ** tải / đổi / gỡ ảnh ở form sửa món (thẻ "Ảnh món"; tablet / nhân viên không đổi được). Chọn ảnh bằng `<input type="file" accept="image/*">` (Android tự hỏi chụp hay chọn thư viện), rồi **căn khung 4:3** như thẻ món (kéo ảnh, "Xong"). Nén trên máy: 640×480 WebP, < 150 KB (máy không nén được WebP như iPhone ⇒ JPEG, cùng giới hạn). Đầu vào tối đa 15 MB.
- Ảnh chỉ tải lên khi bấm **Lưu** món; Hủy ⇒ không đổi gì. Tải lỗi ⇒ không lưu món, giữ form, báo "Không tải được ảnh, thử lại".
- Lưu ở Storage, bucket công khai `product-images`, đường dẫn `products/<product_id>/<uuid>.webp` hoặc `.jpg` (mới mỗi lần thay); `products.image_path` giữ đường dẫn. Thay / gỡ xong ⇒ xóa file cũ. Đổi ảnh ghi `audit_log` như mọi lần sửa món; tablet nhận qua `live_pulse`.
- Danh sách món của chủ hiện ảnh nhỏ thay icon.
- Sao lưu đêm không chứa file ảnh, chỉ có `image_path`.

### 4.11 Tag món
Nhóm chủ tự đặt để lọc thực đơn ở màn bán ("Chiên mắm", "Xối mỡ", "Nước"…). Kế hoạch: [docs/plans/menu-dang-dong.md](docs/plans/menu-dang-dong.md) (thay [docs/plans/tag-mon.md](docs/plans/tag-mon.md): tag không còn là badge).
- Gắn cho **món**, một món **nhiều tag** (bảng `product_tags`). Topping và combo không có tag. Tag **không** hiện thành badge ở đâu cả, nên không có màu (cột `text_color` / `bg_color` giữ, thôi đọc; tag mới lấy màu mặc định).
- **Không có màn quản lý tag.** Ở form sửa món (thẻ "Tag"), chủ chọn nhiều **tag đã lưu**, gõ tên mới (≤ 16 ký tự), bỏ từng tag. Mọi thay đổi chỉ ghi khi bấm **Lưu** món. Tên mới ⇒ tạo tag (được lưu lại cho món khác chọn); trùng tên tag đã có (không phân biệt hoa thường) ⇒ dùng lại tag đó.
- **Ẩn tag** ("Ẩn tag khỏi danh sách", hỏi xác nhận) = `active=false`, không xóa cứng: tag biến khỏi gợi ý và khỏi cột nhóm màn bán. Gõ lại đúng tên ⇒ tag hiện lại.
- **Màn bán**: cột nhóm dọc bên trái danh sách dòng (tablet) / hàng chip nhóm cuộn ngang (điện thoại), không tiêu đề: "Tất cả" (mặc định) rồi các tag, chọn **một** nhóm mỗi lần. Thứ tự theo **bán chạy** (tổng số phần 30 ngày của các món gắn tag), bằng nhau ⇒ theo tên. Không hiện tag ẩn và tag không còn món nào trong thực đơn đang bán (món hết vẫn tính). Không có tag nào hiện được ⇒ ẩn cột nhóm. Nhóm dùng chung toàn quán.
- **Chip giá** (không phải tag): tự sinh từ giá các món trong nhóm đang chọn (35.000 ⇒ "35k"), xếp tăng dần, chọn một chip, bấm lại ⇒ bỏ lọc. Đổi nhóm ⇒ bỏ chọn chip. Nhóm chỉ có một mức giá ⇒ ẩn hàng chip. Không có ô tìm món.
- Tag **không** nằm trong đơn, giỏ, phiếu in hay báo cáo. Bảng `tags`, `product_tags`: chủ ghi, tablet đọc, có `audit_log` (thêm / bỏ tag của món ghi theo món), tablet nhận qua `live_pulse`.

---

### 4.12 Gọi món bằng giọng nói
Chốt ngày 2026-12-10 (ADR 0011), mở rộng 2026-12-11, nhận giọng trên máy từ 2026-12-30 (ADR 0013). Kế hoạch: [`docs/plans/goi-mon-giong-noi.md`](docs/plans/goi-mon-giong-noi.md),
[`docs/plans/goi-mon-giong-noi-moi-may.md`](docs/plans/goi-mon-giong-noi-moi-may.md), [`docs/plans/nhan-giong-tren-may.md`](docs/plans/nhan-giong-tren-may.md). Figma: frame VO1–VO7 trang Tablet (điện thoại chưa vẽ).
- **Mọi máy có phiên `tablet`** (tablet / điện thoại, app Android / trình duyệt / PWA) có nút mic:
  - app Android có plugin giọng nói ⇒ ghi âm bằng plugin (m4a);
  - còn lại ⇒ ghi âm bằng trình duyệt (`MediaRecorder`, 32 kbps: webm ở Chrome, mp4 ở Safari). Trình duyệt không ghi âm được (không có `MediaRecorder`, không phải HTTPS) ⇒ không có nút mic.
  - Điện thoại: nút mic chỉ có icon, cạnh hàng tóm tắt giỏ, chỉ hiện khi giỏ là đơn mới; đang ghi / đang hiểu hiện tấm từ đáy màn.
- **Nhận giọng trên máy** (ADR 0013): máy có mic tải nền mô hình TinyASR tiếng Việt (khoảng 40 MB, một lần, từ chính site của quán) khi mở màn Bán hàng, giữ trong bộ nhớ đệm của trình duyệt. Không cần cài lại APK, giao diện mic không đổi.
- **Chỉ tablet chạy app Android đọc to** (máy có plugin, bố cục tablet). Điện thoại và máy mở bằng trình duyệt chỉ hiện toast kết quả.
- **Chỉ tạo đơn mới**: điền món, combo, topping, số lượng, loại đơn, bàn. Không sửa / bớt món đơn có sẵn; không điền ship (địa chỉ, phí, kiểu ship), thanh toán, nhãn.
- Luồng:
  1. **Nhấn giữ** nút mic ở đầu giỏ ⇒ ghi âm ra file m4a (AAC 16 kHz mono); trong lúc giữ hiện thanh âm lượng. Giữ dưới 0,4 giây ⇒ báo "Giữ nút lâu hơn khi nói", không gửi; quá 30 giây ⇒ tự dừng.
  2. Thả nút ⇒ giỏ hiện **"Đang hiểu…"**. Mô hình đã sẵn sàng ⇒ máy chuyển file thành chữ bằng **TinyASR** (ưu tiên tên món / combo / topping / bàn của quầy) và gửi **chữ** lên Edge Function `voice-order`. Máy không chạy được TinyASR (không có WASM SIMD, mô hình chưa tải xong / tải lỗi) hoặc TinyASR lỗi, ra chữ rỗng, quá 5 giây ⇒ **dự phòng**: gửi **file ghi âm** lên `voice-order` như trước.
  3. Function đọc menu của quầy (món, combo, topping, hết món, bàn đang dùng, loại đơn mặc định). Nhận file ⇒ gửi lên **Groq `whisper-large-v3`** (`language=vi`, `prompt` là tên món / combo / topping của quầy) lấy chữ; nhận chữ ⇒ dùng luôn. Rồi gọi **Jev** một request: hỏi theo **từng món / combo trong menu** (có gọi không, mấy phần, thêm topping nào), không bắt Jev đếm hay xếp thứ tự món; danh sách bàn ≤ 255.
  4. Tablet điền giỏ và **lưu ngay** bằng đúng hàm lưu đơn hiện có (`open`, vào hàng đợi, tự in phiếu bếp nếu quầy bật). Không đếm ngược, không bấm xác nhận, không có thẻ kết quả. Lưu xong giỏ về đơn mới.
  5. Hiện toast "Đã lưu: …", vd. "Đã lưu: 2 xôi mặn, 1 cơm gà, bàn 5", kèm câu báo phần bị bỏ. Máy là tablet app Android ⇒ **đọc to** câu đó bằng giọng tiếng Việt của Android.
  6. Lưu được ⇒ máy phát câu "Đã lưu: …" lên **kênh báo của quầy** (Supabase Realtime broadcast, kênh `counter-announce-<quầy>`). Lỗi / không ra món thì không phát.
- **Kênh báo của quầy**: mọi tablet app Android **cùng quầy** đang mở màn Bán hàng nghe (máy phát không nhận lại tin của chính nó). Hai loại tin:
  - **điện thoại vừa tạo đơn** (mọi đơn: bấm tay, giọng nói, thu tiền ngay) ⇒ tablet hiện toast "Điện thoại vừa tạo đơn mới" và kêu **âm "tạo đơn" 3 lần**;
  - **"Đã lưu: …"** của đơn giọng nói (máy nào gọi cũng phát) ⇒ tablet toast + đọc to.
  Tin phát lần lượt, đơn giọng nói của điện thoại thì kêu 3 lần xong mới đọc. Tablet chỉ ở bố cục tablet, chạy trình duyệt ⇒ không kêu, không đọc.
  Tablet mất mạng lúc đó ⇒ lỡ, không báo bù (không qua DB).
- **Điện thoại gọi món không được ảnh hưởng việc gọi món trên tablet**: tin chỉ kêu / đọc / toast, không đổi giỏ, đơn đang chọn, bàn đang chọn của tablet.
  Tablet đang ghi âm / đang hiểu ⇒ để dành tin, phát sau khi xong lượt đó; tablet bấm mic lúc đang kêu / đọc ⇒ ngắt tiếng ngay để tiếng loa không lọt vào file ghi âm.
  Câu đọc của nhiều máy nối nhau, không ngắt nhau.
- Trường hợp biên:

| Trường hợp | Xử lý | Đọc to |
|---|---|---|
| Một món không chắc (xác suất "có gọi" từ 0,3 đến dưới 0,5) | Bỏ dòng đó, lưu các dòng còn lại | — (không đọc) |
| Gọi cùng một món hai lần với topping khác nhau | Gộp thành một dòng (một món một dòng); nhân viên sửa tay | — |
| Không ra được món nào | Không lưu | "Không nhận dạng được giọng nói, vui lòng thử lại sau" |
| Món / topping đang **hết món** | Bỏ dòng đó (topping hết thì chỉ bỏ topping), lưu phần còn lại | "Đã hết món X" |
| Không nói loại đơn | Loại đơn mặc định của quầy | — |
| Tại chỗ, không nói bàn hoặc bàn không có | Tự gán bàn trống đầu tiên (mục 4.2); hết bàn trống ⇒ bàn đầu tiên | — |
| Nói bàn đang có khách | Vẫn gán bàn đó | — |
| TinyASR lỗi / chữ rỗng / quá 5 giây | Dự phòng: gửi file ghi âm để Groq nhận dạng | — |
| STT trả chữ rỗng; lỗi mạng, lỗi STT / Jev; STT quá 10 giây, Jev quá 6 giây | Không lưu | "Không nhận dạng được giọng nói, vui lòng thử lại sau" |
| Đơn sai | Nhân viên tự mở đơn sửa / xóa như bình thường (có nhật ký) | — |

- Ngưỡng 0,5 / 0,3 (món) / 0,5 (topping), giữ tối thiểu 0,4 giây, ghi tối đa 30 giây, chờ TinyASR 5 giây / Groq STT 10 giây / Jev 6 giây (tablet chờ cả lượt tối đa 18 giây), công tắc nhận giọng trên máy / dự phòng Groq là hằng số trong code.
- **Nút mic mờ** khi: đang chọn một đơn có sẵn (chỉ còn icon), mất kết nối. Chưa mở ca thì không có giỏ nên không có mic.
- **Quyền mic**: app xin `RECORD_AUDIO`, trình duyệt hỏi quyền micro lần đầu bấm mic; bị từ chối ⇒ giỏ báo cần cấp quyền mic (câu hướng dẫn riêng cho Android / trình duyệt).
- Đơn giọng nói **giống hệt đơn bấm tay**: không đánh dấu nguồn, không lưu câu nói, `sync_push` và hợp đồng ghi đơn không đổi.
- File ghi âm ở lại trên máy khi nhận giọng trên máy; chỉ lượt dự phòng mới gửi file ra ngoài (Groq). Chữ và tên món gửi cho TypeSafe (Jev). Không lưu file ghi âm hay chữ nghe được (trên máy lẫn server), không log chữ nghe được kèm thông tin nhân viên.

## 5. Đối soát cuối ca (tính ở server)

**Tiền mặt**
```
kỳ vọng = open_float + Σ adjustments(cash)
        + Σ orders.total (cash, paid_shift = ca này)
        + Σ debt_payments.amount (cash, shift = ca này)            ← lần thu cũ của nhân viên
        + Σ debt_payment_orders.amount (lần thu cash của chủ, shift_id null,
                                        đơn có paid_shift = ca này) ← thu nợ theo đơn
        − Σ orders.ship_payout (mọi hình thức, status = paid, paid_shift = ca này)
        − Σ shift_expenses.amount (shift = ca này, voided_at is null)
chênh lệch = close_cash_counted − kỳ vọng
```
Lần thu cũ của nhân viên (có `shift_id`) đã gán vào đơn khi migration vẫn chỉ tính ở ca thu, không cộng lần hai vào ca ghi nợ. Ca đã đóng mà sau đó có thu nợ TM cho đơn của ca ⇒ chi tiết ca có dòng **"Thu nợ TM sau khi đóng ca: +X đ (A12, B03)"**.

Doanh thu theo hình thức: đơn nợ đã trả tính vào TM / CK theo hình thức của lần thu; cột Nợ chỉ còn nợ chưa thu.

Phí ship / phụ thu nằm trong `orders.total` nên đã có trong doanh thu và tiền mặt kỳ vọng. Doanh thu vẫn = Σ `total` (không trừ tiền trả shipper). Kỳ vọng có thể giảm vì một đơn CK / Nợ shipper ngoài: đúng, vì tiền thật đi ra khỏi két.

**Thống kê ship** (báo cáo ca / ngày / tháng, chỉ chủ; mỗi dòng chỉ hiện khi > 0), tính trên đơn thu trong kỳ:
- Số đơn **quán ship** / **shipper ngoài**.
- **Phí ship** (Σ `ship_fee`, quán ship) và **phụ thu ship ngoài** (Σ `ship_fee`, shipper ngoài).
- **Trả shipper ngoài** (Σ `ship_payout`).
- **Lãi/lỗ ship ngoài** = phụ thu ship ngoài − trả shipper ngoài.

Dòng cũ "trong đó phí ship" đổi thành các dòng trên.

**Khoản chi** (báo cáo ca / ngày / tháng, chỉ chủ): số khoản và tổng chi (không tính khoản đã hủy), cộng theo **nhóm ghi chú giống nhau** (chuẩn hóa như ghi chú gần đây), ví dụ "mua đá · 12 lần · 240.000". Báo cáo ca liệt kê từng khoản, kể cả khoản đã hủy (gạch ngang). Báo cáo ngày / tháng tính khoản chi theo **ngày mở ca** (như danh sách ca), nên khoản chủ ghi bù cho ca hôm trước vẫn nằm ở hôm trước.

**Hộp** (dùng để tham khảo, không cảnh báo tự động)
```
thực dùng = open_boxes + Σ adjustments(boxes) − close_boxes_left
theo đơn  = Σ trên đơn opened_shift = ca này, status ≠ deleted:
              takeaway: qty × (boxes_takeaway + số topping có extra_box_takeaway)
              dinein:   qty × boxes_dinein
```
**Dĩa**: `thực dùng = open_plates + adj − close_plates_left`; `theo đơn = Σ qty × plates_dinein` (đơn tại chỗ).

Báo cáo liệt kê riêng **bao bì của các đơn đã xóa sau khi ra món**. Đây là tín hiệu rõ nhất của kiểu gian lận "ra món, thu tiền, rồi xóa đơn".

**Telegram báo cáo ca** (ví dụ):
```
🔴 Đóng ca – Lan – Tablet A (05:42–10:15)
Doanh thu: 2.350.000 (TM 1.600.000 · CK 650.000 · Nợ 100.000)
Tiền mặt: đếm 2.080.000 / kỳ vọng 2.100.000 → −20.000
Hộp: dùng 118 / theo đơn 112 → +6
Dĩa: dùng 0 / theo đơn 0
Chi: 3 khoản · 120.000
Xóa: 2 đơn (1 đã ra món) · Đơn còn mở: 1
```
Dòng "Chi" chỉ hiện khi có khoản chi.

---

## 6. Telegram & nhật ký

Gửi vào **một nhóm Telegram**, đồng thời lưu `audit_log` và xem được trong app (lọc theo loại / nhân viên / ngày).

| Sự kiện | Báo ngay |
|---|---|
| Tablet đăng nhập; vào chế độ chủ trên tablet | ✅ |
| Mở ca; đóng ca (kèm báo cáo); tự đóng ca: `🔴 Tự đóng ca – Lan – Tablet A (05:42–23:00) · không đếm` | ✅ |
| Xóa đơn | ✅ |
| Đơn ship mới; đổi địa chỉ / khách / kiểu ship / tiền trả shipper của đơn ship (tin ghi kiểu ship, phí ship hoặc phụ thu, tiền trả shipper) | ✅ |
| Ghi nợ; thu nợ (kèm mã các đơn được trả) | ✅ |
| Ghi / hủy / chủ sửa khoản chi (mục 4.9): `💸 Chi 20.000 – mua đá · Lan · Tablet A`, `↩️ Hủy chi 20.000 – mua đá · Lan` (chủ hủy thì ghi "(chủ)"), chủ sửa thì trước → sau | ✅ |
| Chủ sửa đơn đã thanh toán | ✅ |
| Phát hiện lỗ hổng `device_seq` | ✅ |
| Sửa món trong đơn đang mở | chỉ log |
| Báo hết món / bán lại (mục 4.8) | chỉ log |
| In / in lại / in lỗi phiếu bếp, bill; đổi mẫu in | chỉ log (mục 12) |
| Tổng kết ngày (giờ chủ đặt), có tổng chi | ✅ theo lịch (`pg_cron`) |

Mỗi tin có link mở thẳng chi tiết trong app chủ.

---

## 7. Màn hình

### Tablet (chế độ bán hàng)
1. **Đăng nhập**: đăng nhập chủ → chọn quầy (chỉ một lần).
2. **Mở ca**: danh sách tên nhân viên → Mở ca.
3. **Bán hàng** (màn hình chính, mục 4.2–4.4): hàng đợi (mục 4.3); thực đơn (menu của quầy, nhóm theo tag + chip giá, danh sách dòng món, mục 4.11; nút **Báo hết món**, mục 4.8; không có combo) ở giữa; giỏ (nút **mic** gọi món bằng giọng nói ở đầu giỏ khi chạy app Android, mục 4.12; Tại chỗ / Mang về / Ship, nút bàn, nhãn, món → Thanh toán / Tạo đơn / Đã ra món / Xóa / In lại phiếu bếp, nút ✕ bỏ chọn đơn) bên phải.
   - Tablet (md+): **thanh tab trên cùng** (tên quầy, nhân viên, ca đang mở; tab **Bán hàng** · Chi tiền · Đóng ca; chế độ chủ, máy in, trạng thái kết nối), bên dưới: cột đơn "Bàn & đơn" | thực đơn (hẹp lại cho vừa) | cột giỏ 380px. Màn thanh toán vẫn chiếm trọn màn hình.
   - Điện thoại: hàng đợi thu nhỏ ở đầu, thực đơn ở giữa, giỏ thu gọn ở đáy (chọn đơn ⇒ giỏ tự mở rộng); menu phụ trong nút **☰** trên header.
4. **Chi tiền** (mục 4.9).
5. **Đóng ca**: các ô đếm → Xác nhận; màn xác nhận hiện lại số đã nhập dạng đầy đủ ("2.080.000đ"), vẫn không hiện kỳ vọng.

**Nhập theo nghìn** (`MoneyInput`, mọi ô tiền ở tablet và chế độ chủ: tiền khách đưa, đếm tiền đóng ca, khoản chi, bổ sung giữa ca và sổ lương khi đang chọn loại tiền, giá món / topping, lương một ngày, tiền lẻ đầu ca): gõ `50` = 50.000đ; ô hiện phần nghìn có dấu chấm (`1.500`) và đuôi `.000đ` cố định, **cùng màu và cỡ chữ với số đã gõ** (ô trống thì cả placeholder lẫn đuôi cùng màu placeholder); không nhập được số lẻ dưới 1.000.

In ấn (mục 12): icon trạng thái máy in trên header màn Bán hàng (bấm ⇒ chi tiết + "Kết nối lại"), nút "In lại phiếu bếp" trong giỏ khi đang chọn đơn, in lỗi ⇒ toast đỏ.

Thiết kế: nút ≥ 56px, chữ to, tối đa 4 chạm cho một đơn một món trả đủ tiền mặt, hiện trạng thái kết nối (đã kết nối / đang kết nối / mất kết nối; mất kết nối thì có dải báo đỏ mỏng, không dùng toast vì là trạng thái kéo dài).

### Chế độ chủ (vào bằng mật khẩu chủ trên bất kỳ máy nào đã chọn quầy; giao diện tối ưu cho điện thoại)
1. **Tổng quan** (realtime): doanh thu hôm nay theo điểm; các ca đang mở; đơn đang chờ lâu.
2. **Ca**: danh sách ca → chi tiết đối soát (mục 5), đơn của ca, bổ sung hộp/dĩa/tiền giữa ca, khoản chi (ghi / sửa / hủy, mục 4.9).
3. **Đơn**: lọc theo ngày/điểm/nhân viên/hình thức/trạng thái (bao gồm đã xóa); sửa đơn đã thanh toán. Dòng đơn ship hiện kiểu ship (badge "Ship ngoài · trả 10k" như hàng đợi); chi tiết đơn có dòng phí ship / phụ thu và "Trả shipper".
4. **Báo cáo**: doanh thu theo ngày/điểm/ca/nhân viên; tỷ lệ TM/CK/Nợ theo nhân viên; **tổng CK theo ngày/điểm** để đối chiếu app ngân hàng; món bán chạy; số lần sửa/xóa theo nhân viên; **thống kê ship** và **khoản chi theo ghi chú** (mục 5).
5. **Sổ nợ**: khách, dư nợ, lịch sử nợ; **chuyển khoản nợ** sang khách khác (chỉ đơn chưa trả); **thu nợ theo đơn** (mục 4.5).
   - **Lọc theo ngày**: một ngày (Hôm nay / Hôm qua / chọn ngày), dùng chung với bộ lọc dưới; mặc định không lọc. Đang lọc ⇒ chỉ khách có đơn ghi nợ trong ngày (ngày của `paid_at`, giờ VN; sửa đơn / chuyển nợ giữ ngày gốc), mỗi dòng có số đơn và tiền nợ của ngày cạnh dư nợ hiện tại; thẻ tổng đổi thành **"Tổng dư nợ ngày 24/12"** = tổng các đơn ghi nợ trong ngày đó **còn chưa trả** (số khách theo các đơn đó), kèm "Ghi nợ trong ngày 7 đơn · 420.000" và "Đã trả 1 đơn · 90.000".
   - **Lịch sử nợ**: đơn nợ có nhãn **Chưa trả** / **Đã trả**; mỗi lần thu ghi "trả cho A12, B03".
   - **Bill nợ**: nút "Gửi bill nợ" ở trang khách (dư nợ = 0 ⇒ mờ, "Khách đã trả hết"). Ảnh khổ dọc như bill 80mm: tên quán, tên khách, ngày lập, các đơn chưa trả (ngày, mã đơn, món kèm số lượng, tiền), **dư nợ** in đậm, QR chuyển khoản của quán với số tiền = dư nợ. Luôn là toàn bộ dư nợ, không theo bộ lọc ngày. Kèm dòng chữ từ **mẫu tin bill nợ** (Cài đặt). Gửi qua bảng chia sẻ của điện thoại (Web Share API) để chọn Zalo / Messenger; máy không hỗ trợ ⇒ "Tải ảnh". Không ghi nhật ký, không Telegram.
   - Danh sách lọc **Tất cả** (mặc định, không gồm khách ẩn) / **Đang nợ** / **Đã ẩn**, nợ nhiều nhất ở trên.
   - **Sửa khách**: tên (bắt buộc), mô tả, SĐT, địa chỉ. Đơn cũ hiện tên / SĐT mới, địa chỉ giao của đơn cũ giữ nguyên. SĐT trùng khách khác thì cảnh báo, vẫn cho lưu. Đơn ship sau có địa chỉ mới thì ghi đè địa chỉ khách.
   - **Ẩn khách**: chỉ khi dư nợ = 0. Khách ẩn không hiện ở mọi chỗ chọn khách (tablet, nhận chuyển nợ, chủ sửa đơn); đơn cũ và báo cáo không đổi. Chủ hiện lại được; khách ẩn có đơn mới hoặc phát sinh nợ thì tự hiện lại.
   - **Đơn đã mua**: số đơn, tổng tiền (gồm phí ship), lần mua gần nhất, danh sách đơn đã thanh toán. Chỉ gồm đơn ship và đơn ghi nợ vì đơn khác không gắn khách.
6. **Nhật ký**.
7. **Lương** (theo tháng, **chỉ tính theo ngày**, không tính theo giờ): ngày công = số ngày nhân viên có mở ca (giờ VN, mở nhiều ca trong ngày vẫn là 1 ngày; ca tính vào tháng của ngày mở ca) + ngày chủ đánh "có làm" trên lịch (không trùng ngày có ca) ± ngày công chủ chỉnh (khi nhân viên làm mà không mở ca, hoặc mở ca nhầm). Lương tháng = ngày công × lương một ngày + thưởng − trừ; còn phải trả = lương tháng − ứng − đã trả. Sinh nhật trong tháng. Lịch tháng của từng nhân viên: ngày có mở ca (tổng giờ), bấm ngày để xem ca hoặc đánh dấu "nghỉ" / "có làm" kèm lý do không bắt buộc (đổi qua lại / bỏ được; nghỉ không đổi lương, có làm +1 công; đánh trước được cho ngày sắp tới).
8. **Cài đặt**: menu / món (có **ảnh món**, mục 4.10, và **tag món**, mục 4.11) / topping (cờ "thêm hộp") / combo (có tag món) / giá (có lịch sử), nhân viên (SĐT, CCCD, sinh nhật, lương một ngày), điểm bán, hồ sơ tablet + mặc định đầu ca + 3 công tắc in tự động + **bàn của quầy** (card Bàn ở Sửa quầy: chip tên bàn theo thứ tự tự gán; Thêm bàn, Thêm nhanh n bàn nối tiếp số lớn nhất; bấm chip để đổi tên / ẩn, bấm bàn đã ẩn để hiện lại; không xóa bàn; chặn ẩn bàn cuối cùng; mỗi thao tác ghi ngay, có nhật ký), **mẫu in** (xem trước, in thử — mục 12.5), **mẫu tin bill nợ** (một mẫu chung, ô `{khach}` `{du_no}` `{quan}`), Telegram, ngưỡng màu chờ, giờ tổng kết ngày, mật khẩu.

---

## 8. Thứ tự xây dựng Đợt 1

Mỗi bước chỉ được tính là **xong** khi các test ghi trong ngoặc (xem mục 10) đã pass.

1. Khởi tạo dự án (Vite + PWA + Tailwind), dựng sẵn khung Vitest, Cypress, Supabase local, Telegram mock; Supabase schema + RLS + seed. *(chạy được `npm run test:all` với test mẫu)*
2. Auth chủ, kích hoạt tablet, vai trò `tablet`, chế độ chủ trên tablet. *(10.3 RLS; E2E A1–A5, E27)*
3. Lớp dữ liệu tablet: RPC idempotent `sync_push`, server cấp mã đơn / `device_seq`, Realtime (`live_pulse`). *(unit `src/pos`; 10.3 idempotent + nhiều máy)* — ban đầu là lớp offline (Dexie + outbox), đã thay bằng realtime.
4. Cài đặt của chủ: menu/món/topping/combo/giá, nhân viên, điểm bán, hồ sơ tablet. *(unit pricing; E2E G32, G37)*
5. Mở ca → tạo/sửa/xóa đơn → hàng đợi → ra món → thanh toán. *(unit pricing/cash/orderCode/queue, bao bì ở test SQL; E2E B6–B9, C10–C16)*
6. Ghi nợ, thu nợ, sổ nợ (chuyển nợ). *(unit debt; E2E D17–D20)*
7. Đóng ca, đếm mù, đối soát server-side. *(unit + SQL reconcile dùng chung bộ dữ liệu mẫu; E2E E23, E25)*
8. Audit log + Telegram + tổng kết ngày. *(snapshot format; E2E E21, E22, H38)*
9. Dashboard & báo cáo của chủ, sửa đơn đã thanh toán + tính lại ca. *(E2E E24, G33–G36)*
10. Chạy toàn bộ E2E nhiều máy / mất kết nối (F28–F31) và gian lận (E21–E27); thử trên tablet thật theo checklist: mất mạng, ghim màn hình, tốc độ.

## 9. Đợt 2
~~Sơ đồ bàn~~ (thay bằng lưới bàn theo quầy, mục 4.3, ADR 0010; không có khu / tầng, gộp / tách bàn, kéo thả), ~~in bill Bluetooth 58mm~~ (đã chốt thiết kế, xem **mục 12**), **gộp khách nợ**, báo cáo nâng cao (thời gian ra món trung bình, so sánh nhân viên).

---

## 10. Kiểm thử

Mục tiêu: **mọi quy tắc chống gian lận đều có test chứng minh**, không chỉ test "chạy được". Mỗi bước trong mục 8 chỉ xong khi test của bước đó pass.

### 10.1 Công cụ & môi trường

| Tầng | Công cụ | Chạy trên |
|---|---|---|
| Unit (logic thuần) | **Vitest** + `fake-indexeddb` | Node, không cần mạng |
| Unit component | Vitest + **React Testing Library** | jsdom |
| Database / RLS / RPC | Vitest gọi **Supabase local** (`supabase start`, Docker) | Postgres thật, reset + seed mỗi file test |
| E2E | **Cypress** | App build `vite preview` + Supabase local + **Telegram mock** |

- **Telegram mock**: Edge Function đọc `TELEGRAM_API_BASE` từ env. Khi test, biến này trỏ tới một server mock nhỏ, server này lưu lại mọi tin nhận được và có endpoint `GET /__messages` để test kiểm tra nội dung tin.
- **Seed cố định** (`supabase/seed.sql`): 2 hồ sơ tablet (A: Xôi A + Cơm gà, B: Xôi B), 3 nhân viên, menu Xôi + Cơm gà có đủ món, topping (gồm topping có cờ "thêm hộp"), combo, 2 khách nợ có sẵn.
- **Viewport**: tablet `1280×800` (bán hàng) và điện thoại `390×844` (chủ).
- **Thời gian**: dùng `cy.clock()` / `vi.useFakeTimers()` cho đồng hồ chờ, tự thoát chế độ chủ sau 2 phút, tổng kết ngày.
- **Selector**: chỉ dùng `data-testid`, không dùng text tiếng Việt hay class CSS.
- **Lệnh**:
  - `npm run test` để chạy unit + component.
  - `npm run test:db` để chạy test DB (cần Supabase local).
  - `npm run test:e2e` để chạy Cypress headless.
  - `npm run test:all` để chạy cả ba.
- **Ngưỡng coverage** (unit, thư mục `src/domain` và `src/sync`): ≥ 90% dòng và nhánh. Coverage chỉ dùng để phát hiện chỗ chưa test, test mới là bằng chứng.

### 10.2 Unit test (Vitest)

Toàn bộ logic nghiệp vụ phía client nằm trong `src/domain/` dưới dạng hàm thuần, để test không cần UI.

**Giỏ hàng & giá** (`domain/pricing`)
- Tổng đơn = Σ (giá món + Σ giá topping) × số lượng. Combo = đúng tổng các thành phần.
- Giá trong đơn là ảnh chụp: đổi giá menu sau khi tạo đơn không làm đổi `unit_price_snap`.
- Món hoặc topping đã ngừng bán (`active = false`) không xuất hiện trong lưới chọn.
- Số lượng 0 hoặc âm bị từ chối.

**Bao bì** (chỉ có ở hàm SQL `private.order_packaging`, test trong `tests/db/reconcile.test.ts`)
- Xôi mang về và xôi tại chỗ: mỗi phần 1 hộp.
- Cơm mang về: 1 hộp, cộng 1 hộp cho mỗi topping có cờ `extra_box_takeaway`. Có test cho trường hợp 2 topping có cờ.
- Cơm tại chỗ: 1 dĩa, 0 hộp, kể cả khi có topping gắn cờ.
- Số lượng > 1 được nhân đúng.

**Tiền thối** (`domain/cash`)
- Các nút mệnh giá nhanh chỉ hiện mệnh giá ≥ tổng đơn. "Khách đưa" nhỏ hơn tổng thì không cho xác nhận.

**Mã đơn** (`domain/orderCode`)
- Dạng 1 chữ + 2 số, ví dụ `A30`, `F15`. Chữ đầu không có `I L O` ⇒ 23 × 100 = 2.300 mã mỗi ngày cho mỗi hồ sơ tablet. Đơn cũ (trước 20/11/2026) giữ mã 3 ký tự cũ.
- Không trùng với các mã đã dùng trong ngày của tablet. Có test sinh 2.000 mã liên tiếp, không mã nào trùng.
- Không suy ra được số thứ tự đơn: dùng hàm sinh ngẫu nhiên có seed để kiểm tra.

**Hàng đợi** (`domain/queue`)
- Xếp theo `created_at` tăng dần, nhóm "Chờ ra món" trước nhóm "Chờ thanh toán".
- Màu theo thời gian chờ: < 5 phút thường, ≥ 5 phút vàng, ≥ 10 phút đỏ. Ngưỡng lấy từ cài đặt. Đơn đã ra món không đổi màu.

**Đối soát** (chỉ có ở hàm SQL `reconcile_shift`, test trong `tests/db/reconcile.test.ts`, xem 10.3)
- Tiền mặt kỳ vọng tính đủ: tiền lẻ đầu ca, tiền chủ bổ sung, đơn trả tiền mặt **theo ca thu**, tiền mặt thu nợ cũ của nhân viên theo ca thu, tiền mặt chủ thu nợ theo **ca ghi nợ của đơn**; trừ trả shipper và khoản chi chưa hủy. Lần thu cũ đã gán vào đơn không cộng hai lần.
- Không tính: đơn chuyển khoản, đơn ghi nợ, đơn đã xóa, đơn mở ở ca này nhưng thu ở ca khác.
- Hộp và dĩa tính **theo ca mở đơn**, bỏ qua đơn đã xóa. Danh sách "bao bì của đơn bị xóa sau khi ra món" chỉ gồm đơn có `served_at` trước thời điểm xóa.
- Chủ sửa đơn đã thanh toán (ví dụ đổi tiền mặt thành chuyển khoản) thì kết quả đối soát tính lại phải thay đổi đúng.

**Sổ nợ** (`domain/debt`)
- Dư nợ = tổng các đơn ghi nợ − tổng tiền đã trả.
- Thu nợ theo đơn: số tiền = tổng các đơn tick; đơn đã trả không trả lại, không chuyển nợ được. Lọc theo ngày ghi nợ dùng giờ VN.
- Bill nợ: chỉ gồm đơn chưa trả, dư nợ đúng, QR có số tiền = dư nợ; mẫu tin thay đúng `{khach}` `{du_no}` `{quan}`.
- Chuyển một khoản nợ sang khách khác: tổng nợ toàn hệ thống không đổi.
- Gợi ý khách: tìm không phân biệt dấu ("dung" khớp "Dũng"), khớp cả phần mô tả, khách đã bị gộp vào người khác không hiện.

**Lớp realtime** (`src/pos`, server giả trong bộ nhớ `src/test-utils/fakeServer.ts`)
- Thao tác chỉ xong khi server trả lời; kết quả (đơn / ca) vào hàng đợi ngay. Mất mạng ⇒ báo lỗi, không mất đơn đang soạn.
- Lỗi mạng ⇒ gửi lại cùng `op_id`; mất phản hồi rồi bấm lại đúng thao tác đó ⇒ dùng lại `op_id` (không tạo đơn / thu tiền hai lần).
- Server báo thay đổi ⇒ tải lại đúng phần đổi (ca + đơn hoặc danh mục); kênh realtime rớt ⇒ tải lại khi nối lại, khi có mạng, khi quay lại màn hình và định kỳ.
- Kết quả tải về trễ hơn một thao tác ghi thì bị bỏ và tải lại (không đè dữ liệu mới bằng dữ liệu cũ).
- Máy đang chạy bản offline cũ: hồ sơ kích hoạt được chuyển sang, thao tác còn kẹt trong IndexedDB được gửi nốt rồi xóa (`legacy.ts`).

**Định dạng Telegram** (`supabase/functions/_shared/format`)
- Snapshot test cho từng loại tin: mở ca, đóng ca, xóa đơn, ghi nợ, thu nợ, chủ sửa đơn, lỗ hổng số đơn, tablet đăng nhập, vào chế độ chủ, tổng kết ngày.
- Tiền định dạng kiểu `1.600.000`. Thao tác đồng bộ trễ (chỉ còn ở thao tác cũ của bản offline) thì tin hiện cả "thời điểm thực hiện" và "thời điểm đồng bộ".

### 10.3 Test database / RLS / RPC (Vitest + Supabase local)

Đây là tầng chứng minh nhân viên **không thể** lấy được doanh thu, kể cả khi gọi API trực tiếp. Mỗi test đăng nhập bằng đúng vai trò cần kiểm tra.

**Vai trò `tablet` KHÔNG được:**
- Đọc đơn `paid` hoặc `deleted`, đọc `shifts` đã đóng, đọc `audit_log`, `shift_adjustments`, `price_history`, `settings`.
- Đọc đơn của hồ sơ tablet khác.
- Sửa giá (`products`, `toppings`, `combos`), sửa `staff`, `tablet_profiles`.
- Sửa đơn đã `paid` (cả qua `UPDATE` trực tiếp lẫn qua RPC).
- Hard delete bất kỳ bảng nào.
- Gửi `total` sai: server tự tính lại tổng từ giá menu hiện hành và từ chối nếu không khớp.
- Đọc số kỳ vọng hay chênh lệch của ca vừa đóng (RPC đóng ca chỉ trả về `ok`).

**Vai trò `tablet` ĐƯỢC:** đọc menu, nhân viên, danh sách khách và dư nợ; tạo, sửa, xóa mềm đơn đang mở của hồ sơ tablet mình; mở và đóng ca; ghi thu nợ; ghi / hủy khoản chi của ca đang mở của quầy mình, đọc khoản chi của ca đó và ghi chú gần đây. **Không** đọc khoản chi của ca đã đóng / quầy khác, không hủy khoản chủ ghi, không sửa khoản chi.

**Vai trò chủ:** đọc và sửa tất cả; sửa đơn đã thanh toán thì có log trước/sau và đặt `owner_edited = true`.

**RPC & trigger:**
- Gửi lại cùng một RPC đồng bộ hai lần thì chỉ có một bản ghi.
- Mỗi thay đổi trên đơn sinh đúng một dòng `audit_log`, có `before` và `after`.
- Server cấp `device_seq` và mã đơn (bỏ qua số / mã máy gửi lên): hai máy cùng hồ sơ tạo đơn cùng lúc ⇒ số liên tiếp, mã khác nhau, không lỗ hổng.
- Hai máy cùng hồ sơ: chung một ca; máy này thanh toán thì máy kia thu lại bị từ chối; máy nghe Realtime thấy đơn mới và thấy đơn biến mất khi được thanh toán ở máy khác. Tablet chỉ đọc được `live_pulse` của chính hồ sơ mình + danh mục.
- Hàm đối soát SQL cho đúng kết quả ghim trong bộ dữ liệu mẫu `tests/fixtures/reconcile-cases.json`. Đây là implementation duy nhất của công thức; app và Edge Function chỉ đọc kết quả, kiểu ở `supabase/functions/_shared/reconcile.ts`.
- Chủ sửa đơn của ca đã đóng thì `recalculated_at` được cập nhật.
- Mỗi tablet chỉ có một ca mở: mở ca thứ hai trên cùng tablet bị từ chối.
- `pg_cron` tổng kết ngày gọi Edge Function với đúng khoảng thời gian (theo múi giờ `Asia/Ho_Chi_Minh`).

### 10.4 Cypress E2E

Mỗi kịch bản bắt đầu bằng `cy.task('db:reset')` để reset và seed lại dữ liệu, kèm `cy.task('telegram:clear')`. Lệnh tùy biến: `cy.activateTablet('A')`, `cy.openShift('Lan')`, `cy.loginOwner()`, `cy.waitLive()`, `cy.telegramMessages()`.

**A. Kích hoạt & phân quyền**
1. Tablet chưa kích hoạt thì mọi đường dẫn đều chuyển về màn hình kích hoạt.
2. Kích hoạt tablet A bằng tài khoản chủ: thấy màn hình chọn nhân viên, Telegram nhận tin "Tablet A đăng nhập".
3. Sau khi kích hoạt, gõ URL trang chủ (`/owner/...`) thì bị yêu cầu nhập mật khẩu.
4. Vào chế độ chủ bằng mật khẩu: Telegram nhận tin. Sau 2 phút không thao tác (`cy.clock`) thì tự trở về màn hình bán hàng.
5. Mở app trên một trình duyệt khác chưa kích hoạt (giả lập điện thoại nhân viên) thì không vào được màn hình bán hàng.

**B. Ca**

6. Mở ca: chỉ cần chọn tên rồi bấm Mở ca. Ca nhận đúng số mặc định của tablet A. Telegram nhận tin "mở ca".
7. Chủ (viewport điện thoại) bổ sung 50 hộp giữa ca: báo cáo ca phản ánh đúng.
8. Đóng ca còn 1 đơn mở: không bị chặn. Ca sau trên cùng tablet vẫn thấy đơn đó và thu tiền được. Báo cáo ghi người mở và người thu.
9. Màn hình sau khi đóng ca chỉ có dòng "Đã đóng ca". Kiểm tra DOM **không chứa** số tiền kỳ vọng hay chênh lệch.

**C. Bán hàng**

10. Bấm món (thêm thẳng, không bảng topping), rồi thanh toán tiền mặt "đủ tiền" (Thanh toán → Đủ tiền → Hoàn tất đơn): tối đa 4 chạm từ màn Bán hàng đến lúc xong đơn.
11. Món + 2 topping, mang về: tổng tiền đúng, nút Tại chỗ/Mang về mặc định đúng theo điểm bán.
12. Chuyển tab Xôi ↔ Cơm gà trong cùng ca: đơn được gắn nhãn điểm bán đúng.
13. Nhân viên không có ô nào để sửa giá hay giảm giá.
14. Hàng đợi: tạo 3 đơn, đơn cũ nhất đứng trước. Sau 5 phút đơn chuyển vàng, sau 10 phút chuyển đỏ (`cy.clock`). Chọn đơn, bấm "Đã ra món" trong giỏ ⇒ đơn sang chip "Chờ thanh toán", đứng sau các đơn chờ ra món ở chip Tất cả. Chọn thẻ ⇒ giỏ là đơn đó; bấm vùng trống / ✕ / bấm lại thẻ ⇒ về đơn mới; bấm thực đơn không bỏ chọn. Đơn mới chưa lưu có món mà chọn thẻ khác ⇒ hỏi "Bỏ thay đổi?".
15. Mã đơn hiển thị đúng dạng 1 chữ + 2 số trên thẻ đơn; thẻ không hiện số thứ tự.
16. Thanh toán xong, đơn biến mất khỏi tablet. Không có màn hình nào cho xem lại đơn đã thanh toán.

**D. Ghi nợ & thu nợ**

17. Ghi nợ: gõ "dung" thì gợi ý "Dũng (giáo viên)". Chọn khách đó, Telegram nhận tin.
18. Ghi nợ cho tên mới kèm mô tả: hệ thống tự tạo khách mới. SĐT để trống vẫn lưu được.
19. Chủ thu nợ tiền mặt cho đơn mới (đơn cũ hơn chưa trả): dư nợ giảm đúng, tiền mặt kỳ vọng của **ca đã ghi nợ đơn đó** tăng đúng tiền đơn, báo cáo ca đổi Nợ thành TM.
20. Chủ chuyển khoản nợ từ "Dũng (phường B)" sang "Dũng (giáo viên)": dư nợ của hai khách cập nhật đúng.

**E. Kịch bản gian lận** (mỗi kịch bản phải để lại dấu vết mà chủ thấy được)

21. **Ra món, thu tiền rồi xóa đơn**: tạo đơn, bấm Đã ra món, xóa với lý do "khách bỏ về". Telegram nhận tin có trạng thái "đã ra món". Báo cáo ca liệt kê đơn này trong mục "bao bì của đơn bị xóa sau khi ra món".
22. **Bớt món sau khi ra món**: sửa đơn từ 2 phần xuống 1. Nhật ký có bản trước/sau, báo cáo đếm số lần sửa của nhân viên đó.
23. **Đếm thiếu tiền**: đóng ca nhập ít hơn kỳ vọng 20.000. Telegram báo chênh lệch `−20.000`, nhân viên không thấy.
24. **Ghi chuyển khoản nhưng thực ra nhận tiền mặt**: tổng chuyển khoản trên dashboard chủ cao hơn thực tế, nên số liệu đối soát chuyển khoản theo ngày/điểm hiển thị đúng để chủ so với app ngân hàng.
25. **Dùng hộp không có đơn**: đóng ca khai còn ít hộp hơn số đơn tương ứng. Báo cáo hiện chênh lệch hộp.
26. ~~Xóa dữ liệu tablet trước khi sync~~: không còn áp dụng — tablet không giữ đơn trên máy, server cấp số thứ tự nên không có lỗ hổng số.
27. **Gọi API trực tiếp từ tablet**: dùng `cy.request` với token tablet để đọc đơn đã thanh toán, nhận 0 dòng hoặc 401/403.

**F. Nhiều máy & mất kết nối** (đã có ở test component `TabletFlow.test.tsx` với server giả và test DB `pos-client.test.ts` với Supabase thật)

28. Máy khác cùng hồ sơ mở ca ⇒ máy này tự vào hàng đợi của ca đó; không mở được ca thứ hai.
29. Máy khác tạo / sửa / thanh toán đơn ⇒ hàng đợi và đơn đang chọn trên máy này cập nhật ngay (đơn đang chọn bị thanh toán / xóa ở máy khác ⇒ toast, giỏ về đơn mới).
30. Mất mạng: thao tác báo "mất kết nối", đơn đang soạn còn nguyên; có mạng lại bấm lại là lưu, không bị trùng.
31. Mở app lúc mất mạng: báo cần mạng, có nút Thử lại.

**G. Chủ (viewport điện thoại)**

32. Đổi giá món: đơn đang mở trên tablet giữ giá cũ, đơn mới dùng giá mới. Lịch sử giá có bản ghi mới.
33. Sửa đơn đã thanh toán của ca đã đóng: báo cáo ca có nhãn "đã điều chỉnh", số liệu đối soát thay đổi, Telegram nhận tin.
34. Dashboard realtime: tablet thanh toán một đơn thì doanh thu trên điện thoại chủ tăng mà không cần reload.
35. Báo cáo theo nhân viên: tỷ lệ tiền mặt/chuyển khoản/ghi nợ và số lần sửa/xóa khớp với dữ liệu seed.
36. Nhật ký: lọc theo nhân viên và loại sự kiện ra đúng kết quả.
37. Cài đặt hồ sơ tablet: bỏ "Cơm gà" khỏi tablet A thì tab Cơm gà biến mất trên tablet A ngay (realtime).

**H. Tổng kết ngày**

38. Tua đồng hồ hệ thống đến giờ tổng kết (gọi thẳng endpoint cron trong test): Telegram nhận đủ doanh thu theo điểm, hình thức thanh toán, số đơn xóa và chênh lệch của từng ca.

### 10.5 Quy ước

- Mỗi lỗi tìm thấy khi dùng thật phải có **một test tái hiện lỗi đó** trước khi sửa.
- Đổi công thức đối soát thì phải cập nhật `reconcile-cases.json`, và cả test TS lẫn test SQL đều phải pass.
- Cypress chạy ở chế độ headless trong CI. Khi test fail thì lưu ảnh chụp màn hình và video.
- Tạm thời không làm test trên tablet thật bằng công cụ tự động. Việc kiểm tra trên thiết bị thật (ghim màn hình, tốc độ trên máy cũ) là checklist thủ công ở bước 10 của mục 8.

---

## 11. Giả định cần chủ xác nhận
1. **Hồ sơ tablet** (Tablet A/B: điểm bán được phép + số mặc định) có trong Cài đặt. Đây không phải màn quản lý/thu hồi thiết bị.
2. **Giá combo = tổng giá món + topping**, không có giá combo riêng (tránh giảm giá ngầm).
3. **Xóa đơn** bắt chọn lý do 1 chạm (không bắt gõ chữ).
4. Bao bì tính theo **ca mở đơn**, tiền tính theo **ca thu tiền**.
5. Vai trò `tablet` riêng ở tầng dữ liệu, để nhân viên rành kỹ thuật cũng không lấy được doanh thu từ tablet.
6. Giờ tổng kết ngày mặc định **14:30** (sau ca cơm gà), chủ chỉnh được. *(20/11/2026: tạm tắt cron tự gửi tổng kết ngày — chủ xem báo cáo trong app; hàm vẫn giữ để bật lại.)*

---

## 12. In phiếu bếp & bill thanh toán

Chốt thiết kế ngày 2026-11-20. Kế hoạch triển khai: [`docs/plans/in-phieu-bep-va-bill.md`](docs/plans/in-phieu-bep-va-bill.md).

Mục đích: **làm không nhầm, đưa đúng khách** (phiếu bếp) và **bill giấy cho khách** (bill thanh toán). Bill đồng thời chống gian lận theo biển **"Không có bill = miễn phí"**: bill chỉ in được từ đơn đã lưu trên server, nên thu tiền mà không bấm đơn thì không có bill đưa khách.

### 12.1 Nền tảng & máy in
- Tablet quầy chạy **app Android (Capacitor)**. App mở thẳng web trên Vercel, nên push `main` thì tablet vẫn tự cập nhật. Chỉ khi đổi phần native mới phải cài lại APK (cài trực tiếp, không qua Play Store).
- In qua **Bluetooth Classic (SPP)**, lệnh **ESC/POS**, chỉ hỗ trợ **khổ 80mm** (ADR 0008). Không yêu cầu máy in hỗ trợ BLE, không cài app trung gian.
- Phiếu được **vẽ thành ảnh đen trắng rộng 576 điểm** (vùng in 72mm) rồi gửi lệnh in ảnh, để giữ đúng dấu tiếng Việt và in được chữ to.
- Điện thoại chủ và trình duyệt vẫn dùng PWA, **không in trực tiếp được**. Muốn in thì gửi lệnh in từ xa (12.6).
- **Ghép nối máy in theo từng máy** (lưu trên máy, không lưu theo quầy). Chỉ chọn hoặc đổi máy in trong **chế độ chủ**: Quầy của máy này → Máy in → chọn máy Bluetooth đã ghép → In thử. Nhân viên chỉ thấy trạng thái máy in (đã kết nối hay chưa) và nút "Kết nối lại".

### 12.2 Cài đặt theo quầy (`tablet_profiles`)
Có 3 công tắc. Công tắc **chỉ bật hoặc tắt việc in tự động**. Bấm in tay lúc nào cũng in được.
| Công tắc | Khi bật |
|---|---|
| `auto_print_kitchen` | Tự in phiếu bếp khi tạo đơn |
| `auto_reprint_kitchen_on_edit` | Tự in lại phiếu bếp khi sửa đơn đang mở |
| `auto_print_bill` | Tự in bill khi thanh toán xong |

### 12.3 Phiếu bếp
- Tự in **sau khi server trả mã đơn** (nếu bật công tắc).
- **Sửa đơn** thì in lại nguyên phiếu, có dòng **"ĐÃ SỬA" kèm giờ sửa**, ghi rõ món thêm hoặc bớt (nếu bật công tắc). **Xóa đơn** thì không in.
  - Màn đơn tự lưu từng chạm ⇒ các lần sửa liên tiếp được **gom thành một phiếu** (in sau khi ngừng sửa khoảng 4 giây, hoặc ngay khi thu tiền). Sửa rồi sửa lại như cũ thì không in.
  - Sửa rồi thu tiền ngay: phiếu "ĐÃ SỬA" vẫn in được trong 10 phút sau khi thanh toán.
- Nội dung: **mã đơn chữ to**, Tại chỗ/Mang về, nhãn hoặc bàn, giờ tạo, món kèm topping và số lượng. **Không in giá.**
- Nút **"In lại phiếu bếp"** trong giỏ **luôn hiện** khi đang chọn một đơn còn trong hàng đợi, bất kể công tắc. Chủ in lại được từ xa.

### 12.4 Bill thanh toán
- Tự in **sau khi thanh toán thành công**, kể cả đơn ghi nợ (nếu bật công tắc).
- Nội dung: tên quán, tên điểm bán, SĐT, địa chỉ, **mã đơn chữ to**, giờ thanh toán, Tại chỗ/Mang về, nhãn hoặc bàn, đơn ship thêm **tên khách, SĐT, địa chỉ ship** (dòng nào có mới in, không tắt được), các dòng món (số lượng, đơn giá, thành tiền), dòng **Phí ship** (khi > 0), **Tổng**, **QR chuyển khoản** (khi chủ đã tải QR và đơn trả bằng chuyển khoản hoặc là đơn ship), "Cảm ơn quý khách", dòng chân trang tự nhập, "Không có bill = miễn phí".
- QR chuyển khoản: VietQR tĩnh của quán, in kèm số tiền = Tổng và nội dung = mã đơn (mã động, CRC tính lại; tài khoản nhận giữ nguyên), dưới QR có dòng "Quét mã để chuyển khoản". In khi đơn thanh toán bằng chuyển khoản, hoặc là đơn ship (mọi trường hợp, để khách chuyển khoản khi nhận hàng); đơn không ship trả tiền mặt / ghi nợ / chưa thanh toán không in QR.
- Đơn shipper ngoài: phụ thu in giống hệt dòng **Phí ship** (với khách hai kiểu như nhau).
- **Không in**: hình thức thanh toán, tiền khách đưa và tiền thối, thông tin nợ, tên nhân viên, kiểu ship, tiền trả shipper.
- **Tablet không có nút in hay in lại bill.** Bill in lỗi thì chỉ ghi lại (12.7). Server cũng chặn: tablet chỉ tạo được **một** lệnh bill cho mỗi đơn, trong 10 phút sau khi thanh toán (gọi API trực tiếp cũng không in lại được bill cũ). Chỉ **chủ in lại từ xa**. Bản in lại **giống hệt bản gốc** (không đóng dấu "bản in lại"), theo nội dung hiện tại của đơn (kể cả khi chủ đã sửa đơn sau thanh toán) và mẫu hiện tại.

### 12.5 Mẫu in (`print_template`, một mẫu chung)
Chủ chỉnh trong **Cài đặt → Mẫu in**:
- **Bật/tắt từng dòng**:
  - Bill: tên quán, điểm bán, SĐT, địa chỉ, giờ, Tại chỗ/Mang về, nhãn hoặc bàn, đơn giá, "Cảm ơn quý khách", "Không có bill = miễn phí", QR chuyển khoản.
  - Phiếu bếp: Tại chỗ/Mang về, nhãn hoặc bàn, giờ tạo, topping.
- **Chữ tự nhập**: tên quán, SĐT, địa chỉ, 1–3 dòng chân trang. Tên điểm bán tự lấy theo điểm bán của đơn.
- **Cỡ chữ mã đơn**: to hoặc rất to.
- **QR thanh toán** (`pay_qr`): chủ tải ảnh QR chuyển khoản của quán; app đọc mã ngay trên máy (ảnh không gửi lên server), chỉ nhận mã VietQR hợp lệ (đúng CRC, có tài khoản NAPAS), lưu chuỗi trong mã. Có nút đổi / gỡ.
- **Luôn in, không tắt được**: mã đơn, món kèm số lượng, Tổng (trên bill), "ĐÃ SỬA" kèm giờ sửa (trên phiếu bếp).
- **Xem trước**: hiện chính ảnh sẽ gửi sang máy in, vẽ bằng một đơn mẫu, đổi ngay khi chỉnh. Có nút **"In thử"**: trên tablet có máy in thì in luôn, trên điện thoại thì gửi lệnh in thử (`kind = test`) tới một quầy.
- Mỗi lần đổi mẫu đều ghi `audit_log`.

### 12.6 In từ xa (`print_jobs`)
- Ở chi tiết đơn trong app chủ có nút **"In lại bill"** và **"In lại phiếu bếp"**.
- Mặc định gửi tới **quầy đã bán đơn**, chủ đổi được quầy.
- Tablet nghe Realtime. **Máy đầu tiên** thuộc quầy đó đang mở app và có máy in kết nối sẽ **nhận lệnh**. Server khóa lệnh (`pending → claimed`, nguyên tử) để chỉ một máy in.
- Chủ thấy trạng thái theo thời gian thực: *đang chờ → đã in* hoặc *lỗi (kèm lý do)*.
- Sau **2 phút** không có máy nào nhận thì lệnh **hết hạn** (`expired`), chủ được báo "Không có máy in nào sẵn sàng". Lệnh **không bao giờ in muộn**.
- Lệnh in tại chỗ (tự in, nhân viên bấm in lại phiếu bếp) cũng ghi vào `print_jobs` (máy tự nhận luôn), để mọi lần in nằm chung một chỗ.
- Nội dung in do server dựng từ đơn hiện tại lúc nhận lệnh (`print_doc`, kèm mẫu in hiện tại). Tablet không đọc được đơn đã thanh toán, nhưng nhận được nội dung bill qua lệnh in của chính quầy mình.
- Máy nhận lệnh rồi không báo kết quả sau 5 phút ⇒ server ghi lỗi "Máy in không báo kết quả".

### 12.7 Lỗi & theo dõi
- Máy in lỗi, hết giấy hoặc mất kết nối thì **không bao giờ chặn** tạo đơn hay thanh toán. Tablet hiện báo đỏ. Với phiếu bếp thì có nút "In lại".
- Mọi lần in, in lại, in lỗi đều ghi `print_jobs` và `audit_log`, xem được trong Nhật ký. **Không báo Telegram.**
- **Báo cáo ca** có dòng **"bill in lỗi / không in"**, tức số đơn thanh toán trong ca mà không có lệnh bill nào in thành công, kèm danh sách mã đơn.

### 12.8 App Android
- Plugin Java `LaodaiPrinter` (Bluetooth Classic SPP, RFCOMM `00001101-…`): chỉ liệt kê máy **đã ghép đôi** trong Cài đặt Android (không quét) ⇒ Android 12+ chỉ hỏi quyền "Thiết bị ở gần" (`BLUETOOTH_CONNECT`), Android ≤ 11 dùng `BLUETOOTH` có sẵn khi cài.
- Plugin giọng nói (cạnh `LaodaiPrinter`, mục 4.12): `startRecording` / `stopRecording` (ghi âm `MediaRecorder` ra m4a, trả base64 cho web gửi lên `voice-order`; plugin không gọi HTTP, không giữ key), sự kiện `level` cho thanh âm lượng, và `speak(text)` đọc to bằng TTS `Locale("vi", "VN")`. Quyền `RECORD_AUDIO` khai báo trong manifest, xin lúc chạy lần đầu bấm mic. Web nhận biết bằng `Capacitor.isPluginAvailable(...)`; không có plugin (APK cũ, PWA) ⇒ ẩn nút mic. Thêm plugin ⇒ mọi tablet phải cài lại APK.
- Màn hình luôn sáng trong app; ghim màn hình dùng tính năng của Android như trước.
- Web nhận biết app native bằng `Capacitor.isNativePlatform()` + plugin có mặt; trình duyệt / PWA ⇒ không có máy in, không tự tạo lệnh in.

### 12.9 Chưa làm
Phiếu tạm tính (trước khi thanh toán) có VietQR, bill điện tử hoặc chia sẻ online cho đơn bán (bill nợ gửi khách thì có, xem màn chủ Sổ nợ), in phiếu thu nợ, khổ 58mm, máy in LAN/WiFi.
