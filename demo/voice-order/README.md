# Demo gọi món giọng nói

Demo nhỏ để thử luồng của [docs/plans/goi-mon-giong-noi.md](../../docs/plans/goi-mon-giong-noi.md). Không phải code sản phẩm: menu lấy cứng từ `supabase/seed.sql`, đơn chỉ nằm trong trang, key Jev ở phía client.

## Trên máy tính (Chrome)

```bash
TYPESAFE_API_KEY=... node demo/voice-order/server.mjs   # mở http://localhost:5199
```

## APK cài lên máy POS

```bash
cd demo/voice-order/android
TYPESAFE_API_KEY=... STT_API_KEY=... ./gradlew assembleDebug   # bỏ biến thì dán key trong app
```

APK: `demo/voice-order/android/build/outputs/apk/debug/laodai-voice-demo-debug.apk`. Gói `vn.laodai.voicedemo`, cài song song với app POS.

Luồng trong APK (không dùng `SpeechRecognizer` nữa):

1. Nhấn giữ nút ⇒ ghi âm ra file m4a (AAC, 16 kHz, mono) trong cache của app.
2. Thả nút ⇒ gửi file lên API chuyển giọng thành chữ chuẩn OpenAI `POST {base}/audio/transcriptions`
   (`language=vi`, `prompt` = tên món / topping của quầy để nghe đúng tên riêng). Quá 10 giây ⇒ báo lỗi.
3. Chữ nhận được gửi qua Jev như trước (quá 6 giây ⇒ báo lỗi), rồi đọc to bằng TTS tiếng Việt của Android.

Nhà cung cấp chọn trong app: Groq `whisper-large-v3` (mặc định) / `whisper-large-v3-turbo`, OpenAI `gpt-4o-transcribe` /
`gpt-4o-mini-transcribe`. `STT_API_KEY` là key của nhà cung cấp đang chọn (Groq `gsk_...`, OpenAI `sk-...`).
File ghi âm bị ghi đè mỗi lần nói, không lưu lại. Bản trên máy tính (Chrome) vẫn dùng Web Speech API.
