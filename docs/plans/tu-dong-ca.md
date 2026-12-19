# Plan: Tự đóng ca theo giờ của quầy

SPEC: mục 3 (`tablet_profiles`, `shifts`), 4.6, 5, 6 (Telegram đóng ca), 10.
Thuật ngữ: **giờ tự đóng ca**, **ca tự đóng** (`docs/glossary.md`).
File này là danh sách việc. Làm xong mục nào thì đánh dấu `[x]`. Đổi thiết kế thì sửa SPEC trước, rồi mới sửa plan.

## Mục tiêu

Nhân viên quên đóng ca ⇒ ca mở qua đêm, sáng hôm sau ca mới không mở được và đơn / tiền dồn sai ca.
Chủ cài **giờ tự đóng ca** cho từng quầy; đến giờ đó ca nào của quầy còn mở thì server tự đóng.

## Quyết định (đã grill 14/12)

- [x] **Giờ cố định trong ngày** (vd 23:00, giờ VN), không phải "sau N giờ".
- [x] **Theo từng quầy**: cột `tablet_profiles.auto_close_at time` (null = tắt). Cài ở trang quầy của chế độ chủ, có công tắc bật / tắt.
- [x] Ca bị đóng ở **lần đầu tiên giờ tự đóng tới sau `opened_at`**. Ca mở 23:30 với giờ tự đóng 23:00 ⇒ đóng 23:00 hôm sau, không đóng ngay.
- [x] Ca tự đóng **để trống số đếm** (`close_*` = null) và không nhập bù được. Báo cáo / chi tiết ca hiện "Tự đóng – không đếm", không có chênh lệch
      cho các thứ chưa đếm. Doanh thu, đơn, khoản chi, thu nợ vẫn tính như ca thường.
- [x] Đơn mở vẫn chuyển sang ca sau như đóng ca thường (SPEC 4.6 bước 3).
- [x] Tablet đang mở ca lúc bị tự đóng ⇒ báo "Ca đã tự đóng lúc 23:00" rồi về màn mở ca. Không nhắc trước.
- [x] Telegram báo cáo ca có dòng "🔴 Tự đóng ca" thay cho "Đóng ca", ghi rõ không đếm.

## Không làm

- Chủ nhập bù số đếm cho ca tự đóng.
- Nhắc đóng ca trước giờ tự đóng.
- Giờ tự đóng khác nhau theo ngày trong tuần; giờ chung cả quán.
- Tự mở ca.

## Ticket 1 — Figma (chặn mọi ticket khác)

Chủ bỏ qua bước Figma (19/12): code thẳng, giao diện theo các thẻ / chip đang có.

- [x] Chủ: trang quầy — công tắc "Tự đóng ca" + ô chọn giờ (tắt / bật / đang sửa).
- [x] Chủ: chi tiết ca và danh sách ca — nhãn "Tự đóng – không đếm", các dòng đếm hiện "—" thay cho chênh lệch.
- [x] Tablet: thông báo "Ca đã tự đóng lúc 23:00" rồi màn mở ca.
- [x] Chủ duyệt (bỏ qua, 19/12).

## Ticket 2 — Dữ liệu + server — cửa một chiều (migration, đóng ca, công thức đối soát)

Thứ tự deploy: **migration trước, frontend sau**.

- [x] SPEC mục 3, 4.6, 6. Không cần ADR: đối soát vốn đã trả `counted` / `used` / `diff` null khi thiếu số đếm.
- [x] Migration: `tablet_profiles.auto_close_at time null`; `shifts.auto_closed boolean not null default false`.
- [x] `private.auto_close_tick()` chạy bằng pg_cron mỗi phút: đóng mọi ca `open` có quầy bật giờ tự đóng và mốc
      (lần đầu `auto_close_at` giờ VN sau `opened_at`) ≤ now. Dùng chung đường đóng ca hiện có (đối soát, Telegram, `audit_log`, chuyển đơn mở),
      `closed_at` = lúc tick chạy (trễ ≤ 1 phút so với mốc), `auto_closed = true`, số đếm null. Idempotent: ca đã đóng thì bỏ qua.
- [x] Đối soát (`reconcile_shift`): không đổi — số đếm null ⇒ đã không tính chênh lệch (từ `20261121000002_cans_counts`).
- [x] `sync_push` khi tablet gửi thao tác vào ca đã tự đóng ⇒ `shift_not_open` có sẵn ("Ca đã đóng (có thể ở máy khác).").
- [x] `public.tablet_closed_shift(shift_id)`: tablet đọc giờ đóng + cờ tự đóng của ca quầy mình (RLS không cho đọc ca đã đóng), không có số.
- [x] RLS: tablet không sửa `auto_close_at`; chỉ chủ.
- [x] Test SQL: mốc trước / sau `opened_at`, qua nửa đêm, quầy tắt, ca đã đóng, đơn mở chuyển ca, Telegram có dòng tự đóng.

## Ticket 3 — UI chủ + tablet — cửa hai chiều

- [x] Trang quầy: công tắc + chọn giờ (`entities.ts` / `SettingsPages.tsx`).
- [x] Chi tiết ca, danh sách ca, báo cáo: nhãn "Tự đóng – không đếm".
- [x] Tablet: ca đang mở biến mất khi tải lại (realtime / poll) ⇒ hỏi `tablet_closed_shift`; tự đóng ⇒ dòng báo
      "Ca trước đã tự đóng lúc HH:MM" ở màn mở ca (không dùng toast: lúc đó thường không ai nhìn máy), hết khi mở ca mới.
- [x] Unit (cài đặt quầy, store, backend, luồng tablet, nhật ký, Telegram) + test DB `tests/db/auto-close.test.ts`. Chưa thêm Cypress.

## Tiêu chí xong

- Quầy bật giờ tự đóng 23:00, ca còn mở ⇒ 23:00 ca đóng, Telegram báo, tablet về màn mở ca, đơn mở sang ca sau.
- Quầy tắt ⇒ không có gì thay đổi so với hiện nay.
- Báo cáo ca tự đóng không có số chênh lệch giả.
