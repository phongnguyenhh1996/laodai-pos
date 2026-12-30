# 0013. Nhận dạng giọng trên máy bằng TinyASR, Groq Whisper chỉ là dự phòng

- Ngày: 2026-12-30
- Trạng thái: Đã chốt (chủ chốt ngày 30/12, không đo trước trên tablet; kế hoạch:
  [docs/plans/nhan-giong-tren-may.md](../plans/nhan-giong-tren-may.md))

## Bối cảnh
Gọi món bằng giọng nói ([ADR 0011](0011-goi-mon-giong-noi-qua-jev.md)) đang gửi file ghi âm lên edge function `voice-order`,
function gửi tiếp sang **Groq `whisper-large-v3`** để chuyển thành chữ, rồi mới hỏi Jev. Điều này có cái giá:
- Thêm một dịch vụ ngoài: tính tiền theo lượt, có hạn mức, và lỗi thì mic hỏng theo.
- File ghi âm (giọng nhân viên, giọng khách) đi ra khỏi quán.
- File phải đi hai chặng mạng (máy ⇒ Supabase ⇒ Groq) trước khi Jev bắt đầu.

[TinyASR](https://huggingface.co/TelegramMessenger/TinyASR) (Telegram, Apache-2.0) là mô hình Zipformer INT4, có gói
tiếng Việt riêng (`vi.tzf.gz`, khoảng 37 MB, cần khoảng 100 MB RAM). Nó chạy trong trình duyệt bằng WebAssembly (SIMD128)
và có cách ưu tiên từ cho trước (`set_context`), tương tự cách ta đang gửi tên món làm `prompt` cho Whisper.
Thử ngày 30/12 qua bản demo web với 4 câu gọi món giọng máy (macOS "Linh"): 3 câu đúng hết, 1 câu sai tên món
("pate" ra "cate", "thập cẩm" ra "thật cầm"; lúc đó chưa truyền tên món). Trên Mac nó chạy nhanh hơn thời gian thực 15,6 lần.
Theo bảng của tác giả, WER tiếng Việt là 6,8 trên FLEURS và 6,2 trên Common Voice 17 (bảng không so với Whisper,
ta chưa tự đo).

ADR 0011 đã loại "mô hình chạy trên máy" vì tablet cũ không đủ sức và APK sẽ nặng. Lúc đó mới nghĩ tới mô hình cỡ Whisper
(vài trăm MB, chậm). TinyASR nhỏ hơn khoảng 10 lần, nên cần đo lại thay vì giữ kết luận cũ.

## Quyết định
- **Chuyển giọng thành chữ ngay trên máy** bằng TinyASR (bản WebAssembly, gói `vi`), trong lớp web, chạy chung cho cả
  app Android lẫn trình duyệt. Ghi âm giữ nguyên (plugin `LaodaiVoice` ra m4a, hoặc `MediaRecorder` trên trình duyệt).
  Thả nút ⇒ giải mã file ⇒ đổi sang 16 kHz mono ⇒ TinyASR ở chế độ file, `set_context` là tên món / combo / topping / bàn
  của quầy lấy từ menu đã có trên máy ⇒ ra chữ.
- **`voice-order` nhận thêm chữ** (`{ text }`). Có chữ thì bỏ qua bước STT và hỏi thẳng Jev. Menu, quyền, ca vẫn do
  server đọc như ADR 0011. Chữ vẫn bị cắt còn `MAX_TEXT` và không được lưu.
- **Groq chỉ là dự phòng**, dùng khi máy không chạy được TinyASR: không có WASM SIMD, mô hình chưa tải xong / tải lỗi,
  hoặc TinyASR lỗi, ra chữ rỗng hay chạy quá `ASR_TIMEOUT_MS`. Khi đó máy gửi file ghi âm như hiện nay. Hằng số
  `ASR_ON_DEVICE` tắt đường trên máy, `ASR_FALLBACK` tắt dự phòng.
- **Mô hình tự host** trên Vercel (`/asr/`, ghim đúng phiên bản và kiểm SHA-256), không đưa vào precache của service worker,
  không nhét vào APK. Máy có mic tải nền khi mở màn Bán hàng và giữ lại trong Cache Storage.
- **Không đổi**: plugin native (không phải cài lại APK), giao diện mic, `sync_push`, schema đơn, cách tự lưu đơn
  không xác nhận, Jev.

## Hệ quả
- Phần lớn lượt nói không còn gọi Groq: bớt phí và bớt phụ thuộc. File ghi âm không ra khỏi máy, trừ khi phải dùng dự phòng.
- Mỗi máy có mic tải thêm khoảng 40 MB (mô hình + wasm) một lần. Máy dùng thêm khoảng 100 MB RAM và tốn CPU vài trăm ms
  đến vài giây mỗi lượt nói, tùy máy. Thời gian này cộng vào hạn `VOICE_TIMEOUT_MS` của cả lượt.
- WebView / Chrome phải có WASM SIMD (Chrome 91+). SPEC vẫn giữ "Chrome 90+": máy nào không có thì đi Groq.
- Có **hai đường** nhận giọng (trên máy, Groq). ADR 0011 từng muốn chỉ một đường; ở đây chấp nhận vì đường Groq đã có
  sẵn và đã chạy ổn. Muốn bỏ Groq hẳn thì cần ADR mới, sau khi có số liệu dùng thật.
- Tiếng Việt khó (dấu, tên lóng). Nếu TinyASR nghe tên món kém hơn Whisper, Jev sẽ hiểu sai nhiều hơn.
- **Chưa đo trên tablet thật** trước khi chốt (chủ quyết). Tablet chậm thì lượt nói quá `ASR_TIMEOUT_MS` và tự đi Groq,
  nên mic không hỏng. Đo lúc thử thật; kém thì tắt hằng số `ASR_ON_DEVICE` (mọi máy về Groq như cũ) và ghi kết quả vào đây.
- Agent **không được**: đưa key Groq / Jev xuống máy (vẫn như ADR 0011); nhét mô hình vào APK hoặc precache; tải mô hình
  từ Hugging Face / GitHub lúc chạy (chỉ từ chính site của ta); lưu file ghi âm hay chữ nghe được trên máy; bỏ đường Groq
  khi chưa có ADR mới.

## Phương án đã loại
- **Giữ Groq làm đường chính**: vẫn tốn phí, vẫn gửi giọng ra ngoài; trong khi TinyASR thử đã đúng phần lớn câu.
- **Chạy TinyASR trên server (Supabase Edge Function)**: mỗi lần khởi động lạnh phải nạp mô hình 37 MB, và edge
  function bị giới hạn bộ nhớ lẫn CPU. Ta lại tự gánh việc vận hành mô hình mà vẫn gửi giọng ra khỏi máy.
- **Thư viện Rust gọi qua plugin native (JNI)**: chạy nhanh hơn WASM, nhưng phải cài lại APK, trình duyệt / điện thoại
  không có, và phải giữ hai bản code. Xem lại nếu WASM quá chậm trên tablet.
- **Nhận dạng liên tục trong lúc giữ nút (hiện chữ tạm)**: đổi giao diện (phải vẽ Figma) và phải đổi cách ghi âm của
  plugin sang PCM. Để làm sau, khi đường file đã ổn.
- **Web Speech API / `SpeechRecognizer` của Android**: đã loại ở ADR 0011, lý do giữ nguyên.
- **Tải mô hình thẳng từ Hugging Face**: phụ thuộc site ngoài lúc chạy, khó ghim phiên bản.
