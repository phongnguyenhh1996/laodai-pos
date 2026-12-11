# Plan: Gọi món bằng giọng nói

Nhân viên quầy **nhấn giữ nút mic** trên tablet và đọc đơn ("2 xôi mặn thêm trứng, 1 cơm gà xé, tại chỗ bàn 5"). Thả nút ⇒ app hiểu câu, **tự lưu đơn** và **đọc to** kết quả. Tay đang bốc xôi / chặt gà vẫn ghi được đơn.

Làm xong mục nào thì đánh dấu `[x]`. Đổi thiết kế thì sửa SPEC trước, rồi mới sửa plan.

## Mục tiêu

- Ghi một đơn mới không cần chạm vào thực đơn: nói, thả nút, nghe app đọc lại.
- Đơn tạo bằng giọng nói đi đúng đường lưu đơn hiện có: hàng đợi, phiếu bếp, đối soát không có gì khác.

## Quyết định (đã grill 10/12, sửa theo demo 10/12)

> Demo `demo/voice-order/android` (APK v0.5) đã chạy ổn trên máy POS thật. Khác bản grill đầu: **không dùng
> `SpeechRecognizer`** nữa mà ghi âm ra file rồi gửi lên API chuyển giọng thành chữ (Whisper). Jev hiểu tiếng Việt tốt.
> Trong demo key nằm ở APK và tablet gọi thẳng API; sản phẩm thì **tablet chỉ gửi file ghi âm lên `voice-order`**,
> function gọi STT rồi Jev.

### Phạm vi

- [ ] Chỉ **tablet quầy** chạy app Android (Capacitor). Điện thoại, PWA, trình duyệt: không có nút mic.
      *(Sửa 2026-12-11: mọi máy có mic, chỉ tablet app Android đọc to — xem [goi-mon-giong-noi-moi-may.md](goi-mon-giong-noi-moi-may.md).)*
- [ ] Người dùng: nhân viên đứng quầy, khách gọi trực tiếp. Không nghe cuộc gọi điện thoại, không dùng cho chủ.
- [ ] Mic chỉ **tạo đơn mới**. Đang chọn một đơn có sẵn ⇒ nút mic mờ.
- [ ] Giọng nói điền: **món, combo, topping, số lượng, loại đơn, bàn**.

### Luồng

1. **Nhấn giữ** nút mic ở đầu giỏ ⇒ ghi âm ra file m4a (AAC, 16 kHz, mono, 32 kbps, nguồn `VOICE_RECOGNITION`) trong cache của app, ghi đè mỗi lần. Trong lúc giữ hiện **thanh âm lượng** (không có chữ chạy, vì chữ chỉ có sau khi gửi file).
2. Thả nút ⇒ giữ dưới **0,4 giây** (hoặc chưa ghi được khung âm nào) ⇒ báo "Giữ nút lâu hơn khi nói", không gửi. Quá **30 giây** ⇒ tự dừng như thả nút.
3. Tablet gửi file lên edge function **`voice-order`** (multipart). Giỏ hiện "Đang hiểu…".
4. Function đọc menu của quầy (món, combo, topping, hết món, bàn, loại đơn mặc định), rồi:
   1. gửi file lên API chuyển giọng thành chữ chuẩn OpenAI `POST {base}/audio/transcriptions`: **Groq `whisper-large-v3`**, `language=vi`, `temperature=0`, `prompt` = vài câu gọi món mẫu theo cách nhân viên nói thật (log 2026-12-10): mở bằng "Bàn số N", đuôi "mang về", mở bằng "1 đơn ship"; đúng tên món / combo / topping của quầy giữ cả giá, loại chỉ khác giá lấy một, số viết bằng chữ số; ví dụ "Bàn số 1, 2 cơm gà chiên mắm, 1 cơm đùi chiên mắm. 1 cơm trứng 25k mang về." (để nghe đúng tên riêng). Chữ cắt còn ≤ 300 ký tự; rỗng ⇒ dừng;
   2. gọi **Jev** (TypeSafe System One) **một request** với chữ nhận được.
5. Function trả về giỏ có cấu trúc + danh sách phần bị bỏ + chữ nghe được (chỉ để hiện trong toast, không lưu). Tablet điền giỏ và **lưu ngay** bằng đúng hàm lưu hiện có (`open`, vào hàng đợi, in phiếu bếp nếu quầy bật in). Không đếm ngược, không bấm xác nhận.
6. **Đọc to** bằng TTS native: "Đã lưu: 2 xôi mặn, 1 cơm gà, bàn 5", kèm câu báo phần bị bỏ.

Nhà cung cấp STT (base URL + model) là hằng số trong function. Demo đã thử Groq `whisper-large-v3` / `-turbo` và OpenAI `gpt-4o-transcribe` / `-mini`; chốt Groq `whisper-large-v3` (mặc định của demo). Đổi sang nhà cung cấp chuẩn OpenAI khác chỉ cần đổi hằng số + secret.

### Request Jev

Dựng đúng như `buildRequest` / `toOrder` trong `demo/voice-order/index.html` (đã chạy ổn):

- [ ] `model: jev-latest`, `state`:
  - `cau_khach_goi`: chữ nghe được;
  - `thuc_don`: `mon` (tên món), `combo` (`{ ten, gom: [món, ...topping] }`), `topping` (tên topping);
  - `ban`: nhãn "Bàn N" của bàn đang `active`.
- [ ] Câu hỏi (chạy song song trong một request), `instructions` nhắc tên trường state trong dấu `` ` ``:
  - với mỗi món / combo thứ k trong menu quầy: `goi_k` `noul` (khách có gọi món này không; tiêu chí "không" nêu món có tên chứa tên này, vd "Cơm gà" ⇒ "Cơm gà đùi"); `sl_k` `choice` 1–10; `topping_k_<j>` `noul` cho từng topping;
  - *(Sửa 2026-12-10: bản đầu hỏi theo ô "món thứ i" + `so_mon`; bỏ vì Jev không đếm tin cậy và các câu hỏi của cùng một ô không thấy nhau.)*
  - `loai_don`: `choice` Tại chỗ / Mang về / Ship / "không nói", mỗi lựa chọn có criteria mô tả;
  - `ban`: `choice` trong nhãn bàn, thêm "không nói".
- [ ] `goi_k` < 0,3 ⇒ không gọi; 0,3 đến dưới 0,5 ⇒ không rõ; ≥ 0,5 ⇒ thêm dòng, đọc `sl_k` / `topping_k_*`.
- [ ] Topping lấy khi `noul` ≥ **0,5**; topping đã có sẵn trong combo thì không thêm lần nữa.
- [ ] Danh sách bàn ≤ 255 (giới hạn `choice`). Dài hơn ⇒ báo lỗi cấu hình. Menu không giới hạn (Jev không giới hạn số câu hỏi, tính tiền theo token đầu vào).

### Trường hợp biên

| Trường hợp | Xử lý | Đọc to |
|---|---|---|
| `goi_k` từ **0,3** đến dưới **0,5** | Bỏ dòng đó, lưu các dòng còn lại | — (không đọc) |
| Không ra được món nào | Không lưu | "Không nhận dạng được giọng nói, vui lòng thử lại sau" |
| Món / topping đang **hết món** | Bỏ dòng đó (topping hết thì bỏ topping), lưu phần còn lại | "Đã hết món X" |
| Không nói loại đơn | Loại đơn mặc định của quầy | — |
| Tại chỗ, không nói bàn hoặc bàn không có | Tự gán bàn trống đầu tiên (luật giỏ hiện có). Hết bàn trống ⇒ gán bàn đầu tiên | — |
| Nói bàn đang có khách | Vẫn gán bàn đó | — |
| Giữ nút < 0,4 giây | Không gửi | Không đọc; giỏ báo "Giữ nút lâu hơn khi nói" |
| STT trả chữ rỗng | Không gọi Jev, không lưu | "Không nhận dạng được giọng nói, vui lòng thử lại sau" |
| Lỗi mạng, lỗi STT / Jev, STT quá **10 giây**, Jev quá **6 giây** | Không lưu | "Không nhận dạng được giọng nói, vui lòng thử lại sau" |
| Đơn sai | Nhân viên tự mở đơn sửa khi rảnh. Không xử lý gì thêm | — |

Ngưỡng 0,5 / 0,3 (món) / 0,5 (topping), thời gian giữ tối thiểu 0,4 giây, ghi tối đa 30 giây, chờ STT 10 giây, chờ Jev 6 giây (tablet chờ cả lượt tối đa **18 giây**) là hằng số trong code, chỉnh sau khi dùng thật.

### Bảo mật và chi phí

- [ ] Key Jev là secret Supabase `TYPESAFE_API_KEY`, key STT (Groq `gsk_...`) là secret `STT_API_KEY`; chỉ edge function đọc. Web và APK không bao giờ thấy key (khác demo: demo nhúng key vào APK).
- [ ] `voice-order` chỉ nhận phiên vai trò `tablet` có **ca đang mở**; menu lấy theo quầy của phiên, không tin dữ liệu menu tablet gửi lên.
- [ ] File gửi lên ≤ **1 MB** (30 giây ở 32 kbps ≈ 120 KB), kiểu `audio/mp4`; chữ STT trả về cắt còn ≤ 300 ký tự.
- [ ] Không lưu file ghi âm ở server (chỉ chuyển tiếp sang STT); tablet ghi đè file trong cache mỗi lần nói.
- [ ] Giới hạn tần suất: đặt rate limit của tổ chức trong console TypeSafe và Groq. Không thêm bảng đếm (xem Câu hỏi mở).

### Native

- [ ] Plugin Capacitor mới (cạnh `LaodaiPrinterPlugin.java`), lấy code từ `MainActivity.java` của demo:
  - `startRecording()` / `stopRecording()` ⇒ `{ ms, bytes, audio }` (`audio` là base64 của file m4a; lỗi "Giữ nút lâu hơn khi nói");
  - sự kiện `level` (biên độ lớn nhất mỗi 150 ms) cho thanh âm lượng;
  - `speak(text)` TTS `Locale("vi", "VN")`; báo khi máy chưa có giọng đọc tiếng Việt.
  - Plugin **không gọi HTTP**: web gửi file lên `voice-order` bằng phiên Supabase (khác demo: demo gọi STT / Jev ở native để tránh CORS).
- [ ] Thêm quyền `RECORD_AUDIO` (và `<queries>` cho `TTS_SERVICE`), xin quyền lần đầu bấm mic. Bị từ chối ⇒ báo cần cấp quyền mic.
- [ ] Web nhận biết bằng `Capacitor.isPluginAvailable(...)`; không có plugin (APK cũ, PWA) ⇒ ẩn nút mic. APK cũ vẫn chạy bình thường.

## Không làm

- Sửa hoặc bớt món của đơn có sẵn bằng giọng nói.
- Ship (địa chỉ, phí, kiểu ship), hình thức thanh toán, nhãn bằng giọng nói.
- Mic trên điện thoại / PWA (Web Speech API; bản trình duyệt của demo chỉ để thử trên máy tính).
- `SpeechRecognizer` của Android, chữ chạy trong lúc giữ nút.
- Cho nhân viên chọn nhà cung cấp STT / dán key trong app (demo có, sản phẩm không).
- Cột "tên gọi khác" cho món: Jev tự hiểu tên lóng từ ngữ cảnh.
- Đếm ngược / xác nhận trước khi lưu, thẻ kết quả trên màn hình.
- Lưu câu nói vào đơn, đánh dấu đơn tạo bằng giọng nói, sửa `sync_push` hay hợp đồng ghi đơn.
- Luôn nghe / từ khóa đánh thức.
- Phương án dự phòng khi Jev lỗi (khớp tên bằng luật).
- Màn thống kê chi phí Jev.

## Rủi ro chấp nhận

- ~~Chưa xác nhận Jev hiểu tiếng Việt~~: demo trên máy POS thật đã hiểu tốt. Nếu kém khi dùng thật thì tắt nút mic, không ảnh hưởng luồng bấm tay.
- Thêm một dịch vụ ngoài trả phí (Groq STT, tính theo giây âm thanh) và độ trễ: một lượt = tải file lên + STT + Jev.
- Tự lưu không xác nhận ⇒ có thể có đơn sai trong hàng đợi / phiếu bếp. Nhân viên sửa hoặc xóa đơn như bình thường (có nhật ký).
- Quán ồn ⇒ nhận dạng giọng kém hơn.
- **File ghi âm** giọng nói được gửi ra dịch vụ ngoài (Groq cho chuyển giọng thành chữ), chữ và tên món gửi cho TypeSafe (Jev).
- Plugin native ⇒ **mọi tablet phải cài lại APK** (cửa một chiều theo CLAUDE.md).

## Câu hỏi mở

- Giới hạn "~30 lần / phút / quầy" khi grill: plan dùng rate limit của console TypeSafe (theo tổ chức) để khỏi thêm bảng / migration. Cần giới hạn theo từng quầy thì thêm bảng đếm ở ticket 4.

## Ticket 1 — Figma (chặn mọi ticket khác)

Vẽ trên trang Tablet của file laodai, qua trình duyệt (`figma` global). Clone frame giỏ của màn Bán hàng hiện có (CD1…).

- [x] Tablet 1280×800, giỏ đơn mới:
  1. Nút mic bình thường ở đầu giỏ.
  2. Đang giữ: nút đổi trạng thái + chữ đang nghe được.
  3. Đã thả: "Đang hiểu…".
  4. Vừa lưu xong: đơn mới trong cột đơn (không có thẻ kết quả riêng).
  5. Nút mờ: đang chọn đơn có sẵn / chưa mở ca / mất kết nối.
  6. Chưa cấp quyền mic.
- [x] Chủ duyệt (10/12). Frame VO1–VO6 trên trang Tablet (y=83000). Không vẽ "chưa mở ca": chưa mở ca thì không có giỏ. VO4 có dải toast "Đã lưu: …" lúc loa đọc; khi đang chọn đơn, nút mic chỉ còn icon.
- [x] Sửa theo demo (10/12): VO2 thay chữ đang nghe được bằng **thanh âm lượng** + đồng hồ `0:04 / 0:30`; VO3 "Đang hiểu…" không còn chữ nghe được; thêm **VO7** "Giữ nút lâu hơn khi nói" (dải vàng, không gửi, không đọc to).
- [x] Chủ duyệt lại VO2 / VO3 / VO7 (10/12).

## Ticket 2 — Tài liệu — cửa hai chiều

- [x] Glossary: thêm **"Gọi món bằng giọng nói"** (`voice-order`), nhắc Jev / TypeSafe.
- [x] ADR 0011: phụ thuộc Jev (dịch vụ ngoài, trả phí) + tự lưu đơn không xác nhận, lý do chấp nhận đơn có thể sai.
- [x] SPEC: mục màn Bán hàng (nút mic), mục app native (plugin giọng nói, quyền mic), mục bảo mật (secret Jev).
- [x] Sửa SPEC 4.12 / app native / bảo mật, ADR 0011, glossary theo demo (ghi âm + STT ở function, secret `STT_API_KEY`).
- [x] Cài skill chính thức `typesafe-ai` cho dự án (`npx skills add typesafe-ai/skills --skill typesafe-ai`).

## Ticket 3 — Plugin native nghe + đọc — cửa một chiều (cài lại APK)

- [x] Plugin Java chuyển từ `MainActivity.java` của demo: `startRecording` / `stopRecording` (m4a, trả base64), sự kiện `level`, `speak(text)` với `Locale("vi", "VN")`. Bỏ phần HTTP, `BuildConfig` key, WebView.
- [x] `RECORD_AUDIO` + `<queries>` `TTS_SERVICE` trong manifest, xin quyền lúc chạy.
- [x] Cầu nối TS `src/voice/native.ts` (giống `src/print/native.ts`), có bản giả cho test / trình duyệt.
  Plugin `LaodaiVoice` (`LaodaiVoicePlugin.java`); interface `VoiceDevice` + `FakeVoice` ở `src/voice/voice.ts`. Thêm so với plan:
  `cancelRecording()` (rời app / thả ngoài nút), sự kiện `limit` (máy tự dừng ở 30 giây, web xử lý như thả nút).
  Mã lỗi `permission` / `too-short` / `not-recording` / `no-vi-voice` / `failed`.
- [ ] Build APK, cài thử trên tablet thật: ghi âm, giữ quá ngắn, đọc tiếng Việt, từ chối quyền.

## Ticket 4 — Edge function `voice-order` — cửa hai chiều

- [x] `supabase/functions/voice-order/index.ts`: nhận multipart (file m4a), xác thực phiên `tablet` + ca đang mở, đọc menu quầy, gọi STT (10 giây) rồi Jev (6 giây), trả kết quả + chữ nghe được.
- [x] Phần thuần tách riêng (`_shared/voice-order.ts`, HTTP ở `_shared/voice-order-handler.ts`), có unit test (chuyển từ `buildRequest` / `toOrder` / `sttPrompt` của demo):
  - dựng `prompt` STT từ menu;
  - dựng `state` + `questions` từ menu (món + combo, topping, bàn, giới hạn 255);
  - đọc `answers` ⇒ dòng giỏ + phần bị bỏ (ngưỡng 0,5 / 0,3 / 0,5, topping trùng combo, hết món).
- [x] Không log chữ nghe được kèm thông tin nhân viên; không lưu file ghi âm.
- [x] Secret `TYPESAFE_API_KEY`, `STT_API_KEY` trên Supabase cloud (chủ đã đặt 10/12); README ghi cách đặt ở local.
- [x] Test: unit cho phần thuần; test gọi function với STT + Jev giả (từ chối anon, ca đóng, file quá 1 MB, STT trả rỗng, STT / Jev quá giờ).

## Ticket 5 — Mic trong giỏ + tự lưu + đọc to — cửa hai chiều

- [x] Phần domain thuần `src/domain/voiceOrder.ts`: kết quả function + catalog ⇒ giỏ (loại đơn mặc định, tự gán bàn) + câu đọc to. Có unit test cho mọi dòng bảng Trường hợp biên.
  Thêm so với plan: nói bàn mà không nói loại đơn ⇒ Tại chỗ ở bàn đó; món đã bấm tay trong đơn mới được giữ, dòng giọng nói thêm vào sau;
  tablet kiểm lại hết món / ngừng bán theo danh mục trên máy (server có thể chưa thấy món vừa báo hết).
- [x] Nút mic ở đầu giỏ (theo Figma), nhấn giữ (pointer capture), thanh âm lượng, "Đang hiểu…", các trạng thái mờ. Gửi file lên `voice-order`, chờ tối đa 18 giây.
  `src/tablet/VoiceMic.tsx` + `src/lib/voice.ts` (`setVoice` cho test). Toast "Đã lưu: …" dùng chồng toast hiện có (giữa trên cột thực đơn, icon loa), không phải dải dưới đáy như VO4.
- [x] Gọi đúng hàm lưu đơn hiện có; lưu xong giỏ về đơn mới.
- [x] `data-testid`: `voice-mic`, `voice-level`, `voice-busy` (thêm `voice-panel`, `voice-too-short`, `voice-denied`).
- [x] Test: unit, `TabletFlow.test.tsx` với plugin giả + function giả (lưu đúng, bỏ dòng confidence thấp, hết món, giữ quá ngắn, lỗi / timeout không lưu, mic mờ khi chọn đơn; thêm: chưa cấp quyền, không có plugin, StrictMode).
- [ ] Badge DONE cho VO1–VO7 trên Figma.

## Tiêu chí xong

- `npm run check` xanh. `npm run test:e2e` xanh (không có plugin ⇒ không có nút mic, luồng cũ không đổi).
- Trên tablet thật đã cài APK mới: nói "2 xôi mặn thêm trứng, 1 cơm gà, tại chỗ bàn 5" ⇒ đơn đúng vào cột đơn, in phiếu bếp, app đọc lại.
- Món hết / câu lèm bèm / giữ quá ngắn / tắt mạng: xử lý và đọc to đúng bảng Trường hợp biên.
- Không còn key nào trong APK / web (`grep` bản build không thấy `gsk_` / `ts_`).
- APK cũ và PWA chạy như trước, không thấy nút mic.
- Mọi frame Ticket 1 có badge DONE.
