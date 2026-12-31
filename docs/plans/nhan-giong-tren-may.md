# Plan: Nhận dạng giọng trên máy bằng TinyASR

Thay bước chuyển giọng thành chữ của gọi món bằng giọng nói ([goi-mon-giong-noi.md](goi-mon-giong-noi.md),
[goi-mon-giong-noi-moi-may.md](goi-mon-giong-noi-moi-may.md)): đang dùng Groq Whisper trên server, chuyển sang
**TinyASR chạy trên máy** (WebAssembly, gói tiếng Việt). Groq chỉ còn làm dự phòng.
Quyết định: [ADR 0013](../adr/0013-nhan-giong-tren-may-tinyasr.md). Chủ bỏ bước đo trước trên tablet (30/12): đo luôn lúc thử thật
(Ticket 5), tablet chậm thì đường dự phòng Groq đỡ.

Làm xong mục nào thì đánh dấu `[x]`. Đổi thiết kế thì sửa SPEC trước, rồi mới sửa plan.

## Mục tiêu

- Phần lớn lượt nói không gọi Groq; file ghi âm ở lại trên máy.
- Gọi món bằng giọng nói đúng ít nhất như bây giờ (nhân viên không thấy khác) và không chậm hơn rõ rệt.
- Không phải cài lại APK, không đổi giao diện.

## Mặc định của plan (đổi thì báo)

- **Chế độ file, không liên tục**: thả nút mới nhận dạng cả đoạn. Không hiện chữ tạm trong lúc nói.
- **Ghi âm giữ nguyên** (plugin m4a / `MediaRecorder`). Lớp web giải mã bằng `AudioContext.decodeAudioData`, đổi sang
  16 kHz mono float32 bằng `OfflineAudioContext`.
- **Ưu tiên tên món**: `set_context` lấy tên món / combo / topping / bàn của quầy từ menu đã có trên máy, dùng lại
  `sttPrompt` của `supabase/functions/_shared/voice-order.ts` (`src/domain/voiceOrder.ts` đã import từ file này).
- **Bản wasm đơn luồng** (`tinyasr.wasm` / `tinyasr-relaxed.wasm`): WebView của Capacitor và Vercel không bật
  cross-origin isolation, nên không dùng bản đa luồng.
- **Lấy file wasm đã build sẵn** từ repo `dkaraush/tinyasr`, ghim đúng commit, kèm SHA-256 và giấy phép Apache-2.0.
  Lớp JS gọi wasm thì tự viết (`src/voice/asr/`), không có gói npm.
- **Mô hình** `vi.tzf.gz` đặt ở `public/asr/` (ghim phiên bản, kiểm SHA-256), không đưa vào precache của Workbox.
  Vercel cho cache lâu (immutable). Máy có mic **tải nền khi mở màn Bán hàng**, giữ lại trong Cache Storage.
  Cần thêm Silero VAD (`silero_vad.onnx.gz`, ~2 MB): `tinyasr_load` bắt buộc có. Không cần tinylid / tinypar.
- **Dự phòng Groq** khi: không có WASM SIMD; mô hình chưa sẵn sàng; TinyASR lỗi, chữ rỗng, hoặc chạy quá
  `ASR_TIMEOUT_MS` (mặc định 5 giây). Hai hằng số: `ASR_ON_DEVICE = true` (tắt ⇒ mọi máy đi Groq như cũ),
  `ASR_FALLBACK = true` (tắt ⇒ không có đường Groq).
- **`voice-order`** nhận JSON `{ text }` ngoài multipart `audio`. Có `text` thì bỏ qua STT, chạy Jev như cũ; trả thêm
  `stt: 'device' | 'groq'` để log / debug.
- Chạy TinyASR trong **Web Worker** để màn hình không đứng hình lúc nhận dạng.
- **Yêu cầu Chrome giữ "90+"** trong SPEC: máy không có WASM SIMD (Chrome / WebView dưới 91) vẫn đi Groq.

## Không làm

- Hiện chữ tạm / nhận dạng liên tục trong lúc giữ nút (cần Figma và phải đổi plugin sang PCM).
- Chạy TinyASR native qua JNI / plugin.
- Bỏ hẳn Groq (cần ADR mới, sau khi có số liệu dùng thật).
- Tự nhận ra ngôn ngữ, nhận giọng ngôn ngữ khác ngoài tiếng Việt.
- Đổi Jev, cách tự lưu đơn, giao diện mic, kênh báo của quầy.
- Fine-tune mô hình bằng giọng của quán.

## Rủi ro chấp nhận

- Máy dùng thêm khoảng 100 MB RAM lúc nhận dạng; tablet cũ ít RAM có thể bị Android đóng WebView.
- Nhận dạng chậm hơn trên tablet cũ ⇒ cả lượt lâu hơn, nhưng bớt được hai chặng gửi file.
- Có hai đường nhận giọng ⇒ lỗi có thể chỉ xảy ra ở một đường. Log `stt` để biết lượt nào đi đường nào.
- Mô hình là code của bên ngoài chạy trong app ⇒ ghim phiên bản + SHA-256, chỉ tải từ site của ta.

## Ticket 1 — Tài liệu — cửa hai chiều

- [x] SPEC 4.12: chuyển giọng thành chữ trên máy, Groq dự phòng; mục 1 (Thiết bị) ghi
      Chrome 91+ mới nhận giọng trên máy.
- [x] ADR 0011: dòng trạng thái ghi "Nhận dạng giọng: bị thay bởi 0013" (không sửa nội dung). Mục lục ADR.
- [x] Glossary: sửa dòng "Gọi món bằng giọng nói", thêm "Nhận giọng trên máy".
- [x] README: cách cập nhật mô hình / wasm (ghim phiên bản, SHA-256), giấy phép.

## Ticket 2 — `voice-order` nhận chữ — cửa hai chiều

- [x] Handler: body JSON `{ text }` (chuỗi, cắt `MAX_TEXT`, rỗng ⇒ `empty_transcript`) ⇒ bỏ qua STT. Multipart `audio`
      giữ nguyên. Trả thêm `stt`.
- [x] Không log chữ, trừ khi bật `debug` (như cũ).
- [x] Test handler: text ⇒ không gọi Groq; text rỗng / quá dài / sai kiểu; audio vẫn chạy như cũ.

## Ticket 3 — TinyASR trong lớp web — cửa hai chiều

- [x] `public/asr/`: `vi`, `silero_vad` (bắt buộc với `tinyasr_load`), `tinyasr.wasm`, `tinyasr-relaxed.wasm`, tên file có
      commit `c2e03f2`, SHA-256 (cả bản giải nén của `.gz`) trong `files.ts`. Workbox bỏ qua `asr/`; `vercel.json` cho
      `/asr/*` cache immutable.
- [x] `src/voice/asr/`: Worker nạp wasm + mô hình (kiểm SHA-256, gunzip bằng `DecompressionStream`), API
      `transcribe(pcm16k, context): Promise<string>`. Có bản giả (`FakeAsr`) cho test.
- [x] `src/voice/asr/audio.ts`: Blob (m4a / webm / mp4 / ogg) ⇒ Float32 16 kHz mono.
- [x] Tải nền + Cache Storage + trạng thái `idle | loading | ready | unsupported | failed`; có thể kiểm WASM SIMD.
- [x] Unit test: chọn bản wasm, kiểm SHA-256 sai ⇒ `failed`, trạng thái tải, đổi mẫu âm thanh (độ dài đúng 16 kHz).
      Thêm `tests/asr/`: file trong `public/asr/` khớp SHA-256, wasm + mô hình thật nạp và chạy được trong Node.

Ghi chú lúc làm (30/12): thử trong Chrome trên Mac (dev server) với câu giọng máy 4,6 giây (m4a): tải + nạp lần đầu
~0,35 s (mạng local), lần sau từ Cache Storage ~0,14 s; nhận dạng ~0,3 s. "pate" ra "cà tê" dù có `set_context`
⇒ Ticket 5 đo kỹ trên giọng thật. Worker chỉ vào bundle khi Ticket 4 import `asr.ts`: kiểm lại `npm run build` lúc đó.

## Ticket 4 — Nối vào luồng gọi món — cửa hai chiều

- [x] `VoiceApi.understand(audio, menu)`: TinyASR `ready` ⇒ nhận dạng trên máy ⇒ gửi `{ text }`; nếu không ⇒ gửi audio
      (khi `ASR_FALLBACK`). TinyASR lỗi / rỗng / quá `ASR_TIMEOUT_MS` ⇒ gửi audio.
- [x] Máy dựng `set_context` bằng `sttPrompt` của `_shared` (dùng chung với server), từ menu trên máy đổi sang `VoiceMenu`.
- [x] Bắt đầu tải nền khi màn Bán hàng mở trên máy có mic.
- [x] Test `TabletFlow`: ASR giả `ready` ⇒ gửi chữ; `unsupported` / lỗi ⇒ gửi audio; lưu đơn, đọc to như cũ.

Ghi chú lúc làm (30/12): `src/voice/understand.ts` (`deviceVoiceApi`) ghép TinyASR với `VoiceServer` (`text` / `audio`);
`voiceMenu` ở `src/domain/voiceOrder.ts`. TinyASR chưa `ready` lúc thả nút ⇒ lượt đó đi Groq và thử tải lại nền cho lượt sau.
Hạn 18 giây của cả lượt giữ nguyên (gồm cả 5 giây TinyASR, như SPEC). `npm run build` có `worker-*.js`. Thử trong Chrome
trên Mac (dev server, Supabase local): mở ca ⇒ giỏ tải mô hình (`ready` từ Cache Storage); câu giọng máy "Hai xôi gà, một
xôi xéo, mang về" ⇒ đúng nguyên câu, giải mã + nhận dạng ~0,2 s, gửi đường chữ. Chưa chạy qua `voice-order` thật (edge
function không chạy local) ⇒ Ticket 5.

## Ticket 5 — Thử thật

- [ ] Deploy, mở trên tablet (app Android, không cài lại APK) và điện thoại (Chrome): mô hình tải nền, lượt đầu đi
      đường trên máy (`stt: 'device'` trong log).
- [ ] Ghi phiên bản Chrome / WebView của từng máy đang dùng; máy nào đi Groq vì không có SIMD.
- [ ] Trên tablet chậm nhất: gọi khoảng 20 câu thật (tên lóng, số lượng, bàn, mang về / ship), ghi thời gian nhận dạng
      trên máy và chữ nghe ra; đọc lại các câu đó qua Groq (tạm tắt `ASR_ON_DEVICE`, bật `debug`) để so tên món / số lượng.
- [ ] Nhận dạng thường xuyên quá `ASR_TIMEOUT_MS` hoặc nghe sai tên món nhiều hơn Groq rõ rệt ⇒ báo chủ, cân nhắc tắt
      `ASR_ON_DEVICE` và ghi kết quả vào ADR 0013.
- [ ] Tắt mạng lúc tải mô hình ⇒ lượt nói đi Groq, mic vẫn chạy; có mạng lại ⇒ tự tải tiếp.
- [x] Tải mô hình hỏng ⇒ tự thử lại (`ASR_RETRY_MS` 5 / 20 / 60 giây, có mạng lại thì thử ngay), không chờ lượt nói.

Ghi chú lúc thử (30–31/12, tablet Honor MRK-NX1, Android 16, WebView Chrome 159, 4 GB RAM): đủ WASM SIMD. Hai lần tải
`vi.tzf.gz` đầu bị đứt giữa chừng (`ERR_CONNECTION_ABORTED` ở 31 / 24 MB), TinyASR `failed` và chỉ thử lại khi có lượt nói
⇒ hai lượt đầu đi Groq. Lần tải thứ ba xong (~52 s); lượt sau đi đường trên máy (body 42 byte, `voice-order` 1,7 s).
Đã thêm tự thử lại. Chưa làm tải tiếp phần còn thiếu (Range): xem lại nếu mạng quán hay đứt.
- [ ] Theo dõi một tuần: tỉ lệ lượt `device` / `groq`, đơn bị sửa / xóa ngay sau khi gọi bằng giọng nói.

## Tiêu chí xong

- `npm run check` xanh, `npm run test:e2e` xanh.
- Tablet và điện thoại đang dùng gọi món bằng giọng nói được mà không gọi Groq (trừ máy không có SIMD).
- Tablet chậm nhất: từ lúc thả nút đến lúc đọc "Đã lưu" không chậm hơn đường Groq quá 1 giây.
- Máy không chạy được TinyASR vẫn gọi món bằng giọng nói được qua Groq.
- SPEC / glossary / README / ADR 0011 đã cập nhật.
