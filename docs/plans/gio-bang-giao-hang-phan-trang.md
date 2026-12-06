# Plan: Giỏ bớt cuộn — Bảng giao hàng + Trang giỏ

Giỏ của màn Bán hàng (cột phải tablet, sheet đáy điện thoại) phải cuộn nhiều: đơn ship có 5 hàng chọn / nhập (kiểu ship, phí,
trả shipper, khách, địa chỉ) đẩy dòng món ra khỏi tầm nhìn, đơn nhiều món cũng phải cuộn, ô nhập bị bàn phím che.
Thuật ngữ: Bảng giao hàng, Trang giỏ (`docs/glossary.md`). Làm xong mục nào thì đánh dấu `[x]`.

## Mục tiêu

Giỏ **không có thanh cuộn**: thông tin ship vào popup, dòng món chia trang bằng ▲▼. Thêm vài chạm chấp nhận được,
miễn bớt cuộn và bàn phím không che.

## Phạm vi

- Tablet và điện thoại, màn Bán hàng.
- **Bảng giao hàng** (mở rộng `ShipSheet`): thứ tự Kiểu ship → Phí ship / Phụ thu → Trả shipper (chỉ shipper ngoài) → Khách → Địa chỉ,
  chân có nút "Xong". Tablet: hộp thoại căn giữa. Điện thoại: sheet từ đáy. Cùng nội dung.
  - Thay đổi áp ngay vào đơn (tự lưu như giỏ), không có "Hủy". Đóng bằng Xong / ✕ / bấm ra ngoài, kể cả khi thiếu địa chỉ.
  - Tự mở khi bấm "Ship" mà đơn chưa có địa chỉ; đơn ship đã có địa chỉ thì không.
- **Dòng tóm tắt ship** trong giỏ (thay mọi hàng ship đang nằm trong giỏ), hai hàng + ›:
  - Hàng 1: `📍 địa chỉ · khách`. Thiếu địa chỉ ⇒ đỏ "Chưa có địa chỉ — bấm để nhập".
  - Hàng 2: `Quán giao · phí 15k` hoặc `Shipper ngoài · phụ thu 10k · trả ship 20k`. Shipper ngoài chưa chọn trả ship ⇒ đỏ "chưa chọn trả ship".
- **Trang giỏ**: mỗi trang vừa đúng số dòng lọt chiều cao còn trống (đo theo khung). Thanh `▲ 2 / 3 ▼` (nút 40, căn giữa)
  dưới dòng món cuối, ẩn khi vừa một trang. Đổi món vẫn chuyển trang được.
  - Thêm món mới ⇒ nhảy tới trang chứa dòng đó. +/− hoặc đổi món ⇒ giữ trang. Xóa dòng làm trang trống ⇒ lùi một trang.
- **Né bàn phím**: ô trong Bảng giao hàng đang được gõ ⇒ hộp thoại tablet dời lên sát mép trên (`visualViewport`), sheet điện thoại
  nằm trên bàn phím; ô nhập và nút "Xong" không bị che.
- Cửa hai chiều: chỉ UI, không đổi dữ liệu, RLS, `sync_push`, luật đơn.

## Không làm

- Phần tóm tắt cuối giỏ (Tổng, Hình thức thanh toán, Thu đủ tiền mặt, Đã ra món / Xóa đơn) giữ nguyên. Vẽ xong mà chật thì bàn sau.
- Nhãn / số bàn và Tại quán / Mang về / Ship vẫn ở trong giỏ.
- Thanh toán trong giỏ (`CartPay`), sheet Ghi nợ, `ToppingSheet`: không đổi.

## Luật chung cho các ticket code

- T2–T4 đều đụng `OrderEditor.tsx`: làm lần lượt, mỗi ticket một phiên, không song song.
- Giữ nguyên mọi `data-testid` hiện có (`order-ship-fee-*`, `order-ship-mode-*`, `order-ship-payout-*`, `order-address`, `cart-line-*`…).
  Test chỉ thêm bước mở Bảng giao hàng (helper Cypress trong `cypress/support/commands.ts`, `b-shift`, `c-sales`, `TabletFlow.test.tsx`, `TabletPrint.test.tsx`).
- So số đo với khung Figma ở 1280×800 và 390×844 (lệch ≤ 4px), xong gắn badge DONE.
- Mỗi ticket: `npm run check` + Cypress `c-sales` (và `b-shift` với T2).

## Ticket 1 — Figma (đứng đầu, chặn mọi ticket khác)

File laodai UI, trang Tablet, đặt dưới khu BH / BHP hiện có. Vẽ tablet (1280×800) và điện thoại (390×844):

- [x] Giỏ đơn ship có dòng tóm tắt: bình thường, thiếu địa chỉ, shipper ngoài thiếu trả ship.
- [x] Bảng giao hàng: quán giao, shipper ngoài, đang gõ (bàn phím mở).
- [x] Trang giỏ: nhiều món vừa 1 trang (không có ▲▼), nhiều trang (trang 1 và trang cuối), đang đổi món ở trang 2.

Đã vẽ (6/12): trang Tablet, dưới khu BHP, tiêu đề "Giỏ bớt cuộn" ở y=45600. Tablet GB1–GB10 (1280×800), điện thoại GBP1–GBP10 (390×844).
Cần chốt khi duyệt: giữ nguyên phần tóm tắt cuối giỏ thì ở 1280×800 vùng dòng món chỉ còn 254px với đơn thường (vừa 3 dòng, 2 dòng/trang khi có ▲▼)
và 162px với đơn ship (vừa 2 dòng, 1 dòng/trang khi có ▲▼). Điện thoại: 3 dòng/trang, đơn ship 2.

- [x] Chủ duyệt (06/12).

## Ticket 2 — Bảng giao hàng + dòng tóm tắt

- [x] Mở rộng `ShipSheet` thành Bảng giao hàng (thêm kiểu ship, phí, trả shipper), hộp thoại giữa màn trên tablet, sheet trên điện thoại.
- [x] Bỏ các hàng ship trong giỏ (`shipFields`, `ShipCustomerPicker`, ô địa chỉ), thay bằng dòng tóm tắt hai hàng.
- [x] Tự mở khi bấm Ship mà chưa có địa chỉ.
- [x] Sửa test theo luật chung (thêm bước mở bảng, không đổi ý test).

Ghi chú T2: bảng mở thì tự lưu vẫn chạy (chỉ dừng lúc đang gõ địa chỉ). Dòng phụ đầu bảng còn "Đơn mới · tổng X" (bỏ phí / trả shipper vì đã thấy ngay trong bảng).
Test id mới: `order-ship-summary-mode` (hàng 2), `ship-summary-payout-missing`, `ship-sheet-address-missing`. "Xong" không còn bị khóa khi thiếu địa chỉ.
Hàng 2 thiếu chỗ thì cắt phần xám, giữ chữ đỏ "chưa chọn trả ship". Badge DONE (06/12) đã gắn trên GB1–GB5, GBP1–GBP5 (368:2…368:29).

## Ticket 3 — Trang giỏ

- [x] Hàm thuần chia trang (số dòng / trang từ chiều cao, trang sau khi thêm / xóa / +/−) trong `src/domain/` hoặc cạnh `OrderEditor`, có unit test.
- [x] Đo chiều cao vùng dòng món (ResizeObserver); không đo được (jsdom) ⇒ hiện hết, không chia trang.
- [x] Thanh `▲ n / N ▼`, ẩn khi một trang.
- [x] Cypress 1280×800: đơn nhiều món hiện ▲▼, thêm món nhảy tới trang cuối.

Ghi chú T3: `src/tablet/cartPages.ts`. Trang giữ bằng "dòng neo" (chỉ số một dòng trên trang đang xem) thay vì số trang: khung co / giãn
(bật Ship, xoay máy) vẫn ở đúng các dòng đang xem; neo quá cuối (xóa dòng) ⇒ trang cuối. Chia trang tham lam theo chiều cao từng dòng
(hằng số theo class CSS: tablet 77 / 80 có topping, điện thoại 61 / 72), chỉ chiều cao khung là đo. Thêm món trùng dòng cũ (cộng số lượng)
cũng nhảy tới dòng đó. Điện thoại thu gọn giỏ giữ số đo cũ ⇒ mở lại vẫn ở trang cũ (GBP10). Cypress C24 chạy cả 1280×800 và 390×844.
Số đo so Figma GB8 / GBP8: khung dòng món 256 (Figma 254), thanh ▲▼ lệch ≤ 2px. Badge DONE 370:2…370:23 trên GB7–GB10, GBP7–GBP10
(GB6 / GBP6 bàn phím thuộc T4).

## Ticket 4 — Né bàn phím

- [x] Hộp thoại Bảng giao hàng trên tablet dời lên theo `visualViewport` khi gõ; sheet điện thoại nằm trên bàn phím.
- [ ] Thử trên APK Android thật (bàn phím hệ thống), ghi lại kết quả ở đây.

Ghi chú T4: `Sheet` (src/tablet/parts.tsx) có thêm `footer` (chân cố định, chỉ thân giữa cuộn) và `avoidKeyboard`; chỉ Bảng giao hàng bật.
Khung nền bám `visualViewport` (`src/app/useVisualViewport.ts`). "Bàn phím mở" = khung nhìn thấp hơn lúc cao nhất (cùng bề rộng) > 120px,
không so với `innerHeight` vì APK dùng `adjustResize` và PWA có `interactive-widget=resizes-content` nên layout viewport co theo.
Dời hộp chỉ khi bàn phím mở **và** ô đang focus là ô gõ trong bảng: ô khách tự focus lúc mở bảng mà không có bàn phím ⇒ vẫn giữa màn (GB4).
Đang gõ: tablet hộp cách mép trên / dưới 12 (GB6), điện thoại sheet sát trên bàn phím, cao tối đa = khung − 72 (GBP6); thân cuộn tới cả
`<label>` của ô (ô + dòng báo đỏ), "Xong" luôn thấy. Thử ở Browser pane bằng cách co khung (giống `adjustResize`): 1280×470 hộp 12→458,
ô địa chỉ + dòng báo trong thân, Xong 384–434 (cả shipper ngoài, thân cuộn 108); 390×554 sheet đáy 554, top 88. Badge DONE 371:2 / 371:5 trên GB6 / GBP6.

## Tiêu chí xong

- Đơn ship và đơn ≥ 10 món ở 1280×800 và 390×844: giỏ không có thanh cuộn, mọi dòng món tới được bằng ▲▼.
- Nhập địa chỉ trên tablet thật: ô nhập và nút "Xong" không bị bàn phím che.
- `npm run check` và Cypress liên quan xanh.
