# Plan: Nhận dạng giọng trên máy bằng TinyASR

Thay bước chuyển giọng thành chữ của gọi món bằng giọng nói ([goi-mon-giong-noi.md](goi-mon-giong-noi.md),
[goi-mon-giong-noi-moi-may.md](goi-mon-giong-noi-moi-may.md)): đang dùng Groq Whisper trên server, chuyển sang
**TinyASR chạy trên máy** (WebAssembly, gói tiếng Việt). Groq chỉ còn làm dự phòng.
Quyết định: [ADR 0013](../adr/0013-nhan-giong-tren-may-tinyasr.md) (đang là Đề xuất).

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
  Không cần VAD / tinylid / tinypar.
- **Dự phòng Groq** khi: không có WASM SIMD; mô hình chưa sẵn sàng; TinyASR lỗi, chữ rỗng, hoặc chạy quá
  `ASR_TIMEOUT_MS` (mặc định 5 giây). Có hằng số `ASR_FALLBACK = true` để tắt.
- **`voice-order`** nhận JSON `{ text }` ngoài multipart `audio`. Có `text` thì bỏ qua STT, chạy Jev như cũ; trả thêm
  `stt: 'device' | 'groq'` để log / debug.
- Chạy TinyASR trong **Web Worker** để màn hình không đứng hình lúc nhận dạng.

## Câu hỏi còn mở (hỏi chủ trước Ticket 2)

- Ngưỡng đạt ở Ticket 1 có hợp lý không (xem dưới)?
- Có muốn đổi "Chrome 90+" trong SPEC thành "Chrome 91+" không, hay cứ để máy cũ đi Groq?
- Tải nền khoảng 40 MB khi mở màn Bán hàng có ổn với mạng của quán không (4G hay wifi)?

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

## Ticket 1 — Đo trên tablet thật (cổng chặn mọi ticket khác)

Không cần Figma: plan này không đổi giao diện. Ticket này chỉ đo, không sửa code của app.

- [ ] Ghi phiên bản Chrome / Android System WebView của từng tablet và điện thoại đang dùng. Mở
      https://dkaraush.github.io/tinyasr/web/ trên từng máy: chạy được không (cần WASM SIMD)?
- [ ] Trên tablet chậm nhất: chọn Vietnamese, gọi khoảng 20 câu thật như lúc đông khách (có tên lóng, số lượng, bàn,
      mang về / ship). Ghi lại số "× faster than real time" và chữ nghe ra.
- [ ] Đọc lại 20 câu đó qua mic hiện tại (Groq) với `debug` bật để có chữ của Whisper. So sánh tên món và số lượng
      nghe sai ở hai bên. (Demo không có `set_context` nên TinyASR đang bị thiệt; ghi chú lại khi so.)
- [ ] **Đạt** khi: tablet chậm nhất ≥ 3× thời gian thực (câu 5 giây nhận dạng trong ≤ 1,7 giây), và TinyASR không sai tên
      món / số lượng nhiều hơn Whisper quá 2/20 câu. Không đạt ⇒ ghi kết quả vào ADR 0013, đổi trạng thái thành
      "Bị loại", dừng plan.
- [ ] Đạt ⇒ chủ trả lời các câu hỏi còn mở, ADR 0013 chuyển "Đã chốt".

## Ticket 2 — Tài liệu — cửa hai chiều

- [ ] SPEC 4.12: chuyển giọng thành chữ trên máy, Groq dự phòng; mục 1 (Thiết bị) nếu đổi yêu cầu Chrome.
- [ ] ADR 0011: dòng trạng thái ghi "Nhận dạng giọng: bị thay bởi 0013" (không sửa nội dung). Mục lục ADR.
- [ ] Glossary: sửa dòng "Gọi món bằng giọng nói", thêm "Nhận giọng trên máy".
- [ ] README: cách cập nhật mô hình / wasm (ghim phiên bản, SHA-256), giấy phép.

## Ticket 3 — `voice-order` nhận chữ — cửa hai chiều

- [ ] Handler: body JSON `{ text }` (chuỗi, cắt `MAX_TEXT`, rỗng ⇒ `empty_transcript`) ⇒ bỏ qua STT. Multipart `audio`
      giữ nguyên. Trả thêm `stt`.
- [ ] Không log chữ, trừ khi bật `debug` (như cũ).
- [ ] Test handler: text ⇒ không gọi Groq; text rỗng / quá dài / sai kiểu; audio vẫn chạy như cũ.

## Ticket 4 — TinyASR trong lớp web — cửa hai chiều

- [ ] `public/asr/`: `vi.tzf.gz`, `tinyasr.wasm`, `tinyasr-relaxed.wasm` (ghim commit, SHA-256 trong code). Workbox bỏ qua
      `asr/`; `vercel.json` cho `/asr/*` cache immutable.
- [ ] `src/voice/asr/`: Worker nạp wasm + mô hình (kiểm SHA-256, gunzip bằng `DecompressionStream`), API
      `transcribe(pcm16k, context): Promise<string>`. Có bản giả cho test.
- [ ] `src/voice/asr/audio.ts`: Blob (m4a / webm / mp4 / ogg) ⇒ Float32 16 kHz mono.
- [ ] Tải nền + Cache Storage + trạng thái `idle | loading | ready | unsupported | failed`; có thể kiểm WASM SIMD.
- [ ] Unit test: chọn bản wasm, kiểm SHA-256 sai ⇒ `failed`, trạng thái tải, đổi mẫu âm thanh (độ dài đúng 16 kHz).

## Ticket 5 — Nối vào luồng gọi món — cửa hai chiều

- [ ] `VoiceApi.understand(audio, menu)`: TinyASR `ready` ⇒ nhận dạng trên máy ⇒ gửi `{ text }`; nếu không ⇒ gửi audio
      (khi `ASR_FALLBACK`). TinyASR lỗi / rỗng / quá `ASR_TIMEOUT_MS` ⇒ gửi audio.
- [ ] Máy dựng `set_context` bằng `sttPrompt` của `_shared` (dùng chung với server), từ menu trên máy đổi sang `VoiceMenu`.
- [ ] Bắt đầu tải nền khi màn Bán hàng mở trên máy có mic.
- [ ] Test `TabletFlow`: ASR giả `ready` ⇒ gửi chữ; `unsupported` / lỗi ⇒ gửi audio; lưu đơn, đọc to như cũ.

## Ticket 6 — Thử thật

- [ ] Deploy, mở trên tablet (app Android, không cài lại APK) và điện thoại (Chrome): mô hình tải nền, lượt đầu đi
      đường trên máy (`stt: 'device'` trong log).
- [ ] Gọi lại 20 câu của Ticket 1: so với Groq, lần này có `set_context`.
- [ ] Tắt mạng lúc tải mô hình ⇒ lượt nói đi Groq, mic vẫn chạy.
- [ ] Theo dõi một tuần: tỉ lệ lượt `device` / `groq`, đơn bị sửa / xóa ngay sau khi gọi bằng giọng nói.

## Tiêu chí xong

- `npm run check` xanh, `npm run test:e2e` xanh.
- Tablet và điện thoại đang dùng gọi món bằng giọng nói được mà không gọi Groq (trừ máy không có SIMD).
- Tablet chậm nhất: từ lúc thả nút đến lúc đọc "Đã lưu" không chậm hơn đường Groq quá 1 giây.
- Máy không chạy được TinyASR vẫn gọi món bằng giọng nói được qua Groq.
- ADR 0013 "Đã chốt", SPEC / glossary / README đã cập nhật.
