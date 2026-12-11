# Plan: Gọi món bằng giọng nói trên mọi máy, chỉ tablet đọc to

Mở rộng [goi-mon-giong-noi.md](goi-mon-giong-noi.md) (đang chỉ có trên tablet chạy app Android): **điện thoại và web**
cũng có nút mic. **Đọc to chỉ ở tablet chạy app Android**, kể cả đơn do điện thoại / máy khác của cùng quầy gọi bằng giọng nói.

Làm xong mục nào thì đánh dấu `[x]`. Đổi thiết kế thì sửa SPEC trước, rồi mới sửa plan.

## Mục tiêu

- Nhân viên cầm điện thoại (app hoặc trình duyệt) gọi được đơn bằng giọng nói như trên tablet.
- Người đứng quầy nghe tablet đọc lại mọi đơn giọng nói của quầy, dù đơn gọi từ máy nào.

## Quyết định (grill 11/12)

### Ai có mic

- [x] Mọi máy có phiên `tablet` (điện thoại / tablet, app Android hoặc trình duyệt / PWA) có nút mic, cùng luật cũ:
      chỉ tạo đơn mới, mờ khi đang chọn đơn có sẵn / mất kết nối, cần ca đang mở.
- [x] **App Android** (có plugin `LaodaiVoice`): ghi âm bằng plugin như hiện nay (m4a).
- [x] **Trình duyệt / PWA / APK cũ không có plugin**: ghi âm bằng `getUserMedia` + `MediaRecorder` (Chrome: `audio/webm;codecs=opus`,
      Safari: `audio/mp4`), 32 kbps, thanh âm lượng từ `AnalyserNode` mỗi 150 ms, tự dừng 30 giây, giữ < 0,4 giây như cũ.
      Trình duyệt không có `MediaRecorder` / `getUserMedia` (hoặc không phải HTTPS) ⇒ không có nút mic.
- [x] Quyền mic trên web: trình duyệt hỏi lần đầu; bị chặn ⇒ dải đỏ VO6 với câu hướng dẫn mở quyền trong trình duyệt (khác câu Android).

### Ai đọc to

- [x] **Chỉ máy chạy app Android có plugin và đang ở bố cục tablet (`useIsTablet`)** đọc to. Điện thoại, tablet mở bằng trình duyệt: không đọc,
      chỉ hiện toast kết quả như hiện nay.
- [x] Máy gọi đơn **lưu xong** (có món, `ok`) ⇒ phát câu "Đã lưu: …" (đúng câu đang đọc, kèm phần bị bỏ) qua **Supabase Realtime broadcast**,
      kênh của quầy (`voice-said-<tablet_profile_id>`). Không đổi DB, `sync_push`, hợp đồng ghi đơn (giữ ADR 0011).
- [x] **Mọi tablet đọc-to-được của cùng quầy** đang mở màn Bán hàng nghe kênh này ⇒ đọc to + toast "Đã lưu: …". Quầy khác không nghe.
- [x] Máy gọi đơn không nhận lại tin của chính nó (broadcast `self: false`); nếu chính nó đọc-to-được thì đọc như hiện nay.
- [x] Lỗi / không ra món ("Không nhận dạng được…") **không phát**: chỉ máy đang nói biết (toast; tablet Android thì đọc như cũ).
- [x] Tablet mất mạng / đang tắt màn đúng lúc phát ⇒ bỏ lỡ, không đọc bù (chấp nhận khi grill).
- [x] Tablet **đang ghi âm / đang hiểu** khi có tin tới ⇒ giữ lại, đọc sau khi lượt của nó xong (để tiếng đọc không lọt vào file ghi âm).
- [x] Nhiều tin liền nhau ⇒ đọc lần lượt, không ngắt nhau: plugin đổi `QUEUE_FLUSH` sang `QUEUE_ADD`
      (APK mới chưa cài cho tablet thật — Ticket 3 của plan cũ chưa xong — nên đổi bây giờ không tốn thêm một lần cài lại).

### Server

- [x] `voice-order` nhận thêm `audio/webm` và `audio/ogg` (ngoài `audio/mp4`), vẫn ≤ 1 MB; đặt tên file gửi Groq theo kiểu (`.webm` / `.ogg` / `.m4a`).
- [x] Không đổi gì khác: vẫn chỉ phiên `tablet` + ca đang mở.

### Bổ sung 11/12 (chủ)

- [x] **Điện thoại gọi món không được ảnh hưởng việc gọi món trên tablet**: tin chỉ kêu / đọc / toast, không đổi giỏ / đơn đang chọn;
      tablet đang ghi / đang hiểu ⇒ để dành; tablet bấm mic ⇒ ngắt tiếng kêu (JS) và tiếng đọc (plugin `tts.stop()` khi bắt đầu ghi).
- [x] **Điện thoại tạo bất kỳ đơn nào** (bấm tay, giọng nói, thu tiền ngay) ⇒ tablet app Android cùng quầy toast "Điện thoại vừa tạo đơn mới"
      + kêu âm `order-created.mp3` **3 lần** liền (chờ lần trước hết). Đơn giọng nói: kêu xong mới đọc "Đã lưu: …".
      Kênh đổi tên thành kênh báo của quầy `counter-announce-<quầy>`, tin `created` / `said`.

## Mặc định của plan (đổi thì báo)

- Tin phát qua kênh **public** của Realtime (chỉ là câu tóm tắt đơn, không có tiền / khách). Không bật kênh private / RLS cho `realtime.messages`.
- Tablet nhận tin vẫn hiện toast giống toast của chính nó, không ghi "từ máy khác".
- Web không có giọng đọc (`speechSynthesis`) ở bất cứ đâu, kể cả tablet mở bằng trình duyệt.

## Không làm

- Đọc to trên điện thoại, trên trình duyệt.
- Đọc bù tin đã lỡ, đánh dấu đơn giọng nói trong DB.
- Chọn tablet nào đọc (mọi tablet Android cùng quầy đều đọc).
- Phát tin sang quầy khác.
- Mọi thứ trong mục "Không làm" của plan cũ (sửa đơn có sẵn, ship / thanh toán / nhãn bằng giọng nói, luôn nghe…).

## Rủi ro chấp nhận

- Âm thanh từ điện thoại / trình duyệt chất lượng khác mic tablet ⇒ Whisper có thể nghe kém hơn.
- Tablet đọc đơn của điện thoại mà người cầm điện thoại không nghe được kết quả ⇒ dựa vào toast trên điện thoại.
- Tin realtime có thể lỡ (mất mạng, kênh đang nối lại).
- Thêm lượt gọi Groq / Jev (chi phí theo lượt) vì nhiều máy dùng được mic.
- Đổi plugin native (`QUEUE_ADD`) ⇒ thuộc cửa một chiều (cài lại APK), gộp chung lần cài APK của plan cũ.

## Ticket 1 — Figma (chặn mọi ticket khác)

> **Bỏ qua theo lời chủ 11/12 ("code luôn").** UI điện thoại code thẳng, dùng lại kiểu VO1–VO7: nút mic chỉ icon cạnh hàng tóm tắt giỏ
> (chỉ khi giỏ là đơn mới), tấm ghi âm / đang hiểu hiện từ đáy màn, dải báo VO6 / VO7 trong giỏ. Vẽ bù frame nếu chủ muốn.

Vẽ trên trang Tablet của file laodai, qua trình duyệt (`figma` global). Clone frame điện thoại của màn Bán hàng (CDP1…) và VO1–VO7.

- [ ] Điện thoại 390×844, giỏ đơn mới: nút mic (giỏ thu gọn + giỏ mở), đang giữ (thanh âm lượng + đồng hồ), đang hiểu,
      vừa lưu (toast, không đọc to), mờ (đang chọn đơn / mất mạng), chưa cấp quyền (câu trình duyệt + câu Android), giữ quá ngắn.
- [ ] Tablet: nhận đơn giọng nói của máy khác (toast "Đã lưu: …" + đơn mới hiện trong cột đơn, không đổi giỏ đang làm).
- [ ] Tablet mở bằng trình duyệt: VO6 với câu hướng dẫn quyền mic của trình duyệt.
- [ ] Chủ duyệt.

## Ticket 2 — Tài liệu — cửa hai chiều

- [x] SPEC 4.12: mọi máy có mic, ghi âm trên web, chỉ tablet Android đọc to, phát qua Realtime. Mục 1 (Thiết bị / bảo mật) nếu cần.
- [x] ADR 0011: thêm đoạn sửa đổi (mic mọi máy, đọc to tập trung ở tablet qua broadcast, vẫn không đánh dấu đơn).
- [x] Glossary: sửa dòng "Gọi món bằng giọng nói"; thêm "Đọc to" nếu cần một tên chung (máy đọc-to-được).
- [x] Plan cũ: trỏ sang plan này ở dòng phạm vi.

## Ticket 3 — Ghi âm trên web — cửa hai chiều

- [x] `src/voice/web.ts`: `VoiceDevice` bằng `MediaRecorder` (start / stop / cancel, `onLevel`, `onLimit`, lỗi `permission` / `too-short`),
      `speak` ném lỗi (web không đọc). Có bản giả cho test.
- [x] `src/lib/voice.ts`: chọn plugin native nếu có, không thì web nếu trình duyệt hỗ trợ, không thì `null`. Thêm cờ `canSpeak` (native + `useIsTablet`).
- [x] `supabaseVoiceApi` gửi đúng kiểu / tên file theo bản ghi.
- [x] Unit test chọn thiết bị, ghi âm web với `MediaRecorder` giả.

## Ticket 4 — `voice-order` nhận webm / ogg — cửa hai chiều

- [x] `AUDIO_TYPE` thành danh sách; tên file gửi STT theo kiểu; test handler cho webm / ogg / kiểu lạ (415).

## Ticket 5 — Mic trên điện thoại — cửa hai chiều

- [x] Theo Figma Ticket 1: nút mic + tấm ghi âm / đang hiểu + dải báo trên điện thoại (bỏ điều kiện `isTablet` trong `OrderEditor`).
- [x] Không đọc to khi không `canSpeak`; vẫn toast.
- [x] Test `TabletFlow` ở bố cục điện thoại với plugin giả + function giả: lưu đúng, không gọi `speak`.
  Thêm: tablet mở bằng trình duyệt (có mic, không đọc, không nghe kênh).

## Ticket 6 — Phát và nghe "Đã lưu" theo quầy — cửa hai chiều (+ một dòng native)

- [x] `src/voice/announce.ts`: `announce(profileId, text)` (gửi broadcast) + `onAnnounce(profileId, fn)` (nghe), có bản giả.
- [x] Máy gọi đơn: lưu xong (`ok`) ⇒ `announce` (REST `httpSend`; tin mang mã trang để máy phát bỏ tin của chính nó). Tablet `canSpeak` trên màn Bán hàng: nghe ⇒ toast + đọc; đang ghi / đang hiểu ⇒ để dành, đọc sau.
- [x] Plugin: `QUEUE_FLUSH` ⇒ `QUEUE_ADD` (cửa một chiều, cài lại APK cùng lần với plan cũ).
- [x] Test: điện thoại lưu ⇒ tablet giả cùng quầy đọc đúng câu, quầy khác không; lỗi không phát; đang ghi âm thì đọc sau.
  Lưu đơn xong giỏ có thể dựng lại ⇒ câu để dành nằm ngoài component; thứ tự đọc câu mình / câu để dành không cố định.
- [ ] Cài APK mới trên tablet thật (gộp với Ticket 3 của plan cũ), thử: điện thoại gọi ⇒ tablet đọc; hai điện thoại gọi liền ⇒ đọc đủ hai câu.
- [ ] Thử ghi âm thật trên Chrome Android, Safari iPhone, Chrome máy tính (Groq nhận webm / mp4).
- [ ] Badge DONE trên Figma.

## Tiêu chí xong

- `npm run check` xanh, `npm run test:e2e` xanh.
- Điện thoại (app + Chrome Android) và laptop (Chrome) gọi được đơn bằng giọng nói; đơn vào cột đơn của tablet, tablet Android cùng quầy đọc to.
- Điện thoại và trình duyệt không bao giờ phát tiếng.
- Hai điện thoại gọi liền nhau ⇒ tablet đọc đủ cả hai câu.
- Mọi frame Ticket 1 có badge DONE.
