package vn.laodai.pos;

import android.Manifest;
import android.media.MediaRecorder;
import android.os.Build;
import android.os.Handler;
import android.os.Looper;
import android.speech.tts.TextToSpeech;
import android.util.Base64;
import com.getcapacitor.JSObject;
import com.getcapacitor.PermissionState;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;
import java.io.File;
import java.io.FileInputStream;
import java.io.IOException;
import java.util.ArrayList;
import java.util.List;
import java.util.Locale;

/**
 * Gọi món bằng giọng nói (SPEC 4.12, ADR 0011): ghi âm ra file m4a rồi trả base64 cho web gửi lên Edge Function
 * `voice-order`, và đọc to kết quả bằng TTS tiếng Việt. Plugin không gọi HTTP, không giữ key nào.
 *
 * Mã lỗi (call.reject(message, code)): PERMISSION (chưa cấp quyền mic), TOO_SHORT (giữ dưới 0,4 giây / chưa ghi được
 * khung âm nào), NOT_RECORDING, NO_VI_VOICE (máy chưa có giọng đọc tiếng Việt), FAILED.
 */
@CapacitorPlugin(
    name = "LaodaiVoice",
    permissions = { @Permission(alias = "microphone", strings = { Manifest.permission.RECORD_AUDIO }) }
)
public class LaodaiVoicePlugin extends Plugin {

    private static final Locale VI = Locale.forLanguageTag("vi-VN");
    private static final int MIN_RECORD_MS = 400;
    private static final int MAX_RECORD_MS = 30_000;
    private static final int LEVEL_EVERY_MS = 150;

    private final Handler main = new Handler(Looper.getMainLooper());
    private final Object lock = new Object();
    private File audioFile;
    private MediaRecorder recorder;
    private long startedAt;
    /** MediaRecorder tự dừng khi chạm 30 giây ⇒ không gọi stop() lần nữa, file đã đủ. */
    private boolean reachedLimit;
    private long limitMs;

    private TextToSpeech tts;
    /** null = TTS đang khởi động; true / false = có / không có giọng tiếng Việt. */
    private Boolean viVoice;
    private final List<PluginCall> pendingSpeak = new ArrayList<>();

    @Override
    public void load() {
        // Ghi đè cùng một file mỗi lần nói, nằm trong cache của app.
        audioFile = new File(getContext().getCacheDir(), "voice.m4a");
        tts = new TextToSpeech(getContext(), status -> {
            List<PluginCall> waiting;
            synchronized (pendingSpeak) {
                boolean ok = false;
                if (status == TextToSpeech.SUCCESS) {
                    int r = tts.setLanguage(VI);
                    ok = r != TextToSpeech.LANG_MISSING_DATA && r != TextToSpeech.LANG_NOT_SUPPORTED;
                }
                viVoice = ok;
                waiting = new ArrayList<>(pendingSpeak);
                pendingSpeak.clear();
            }
            for (PluginCall c : waiting) speakNow(c);
        });
    }

    @Override
    protected void handleOnPause() {
        // Rời app giữa lúc giữ nút ⇒ bỏ bản ghi, không gửi.
        releaseRecorder();
    }

    @Override
    protected void handleOnDestroy() {
        releaseRecorder();
        if (tts != null) tts.shutdown();
    }

    // ===== Ghi âm =====

    @PermissionCallback
    private void startPermission(PluginCall call) {
        if (getPermissionState("microphone") == PermissionState.GRANTED) startRecording(call);
        else call.reject("Cần cấp quyền mic", "PERMISSION");
    }

    @PluginMethod
    public void startRecording(PluginCall call) {
        if (getPermissionState("microphone") != PermissionState.GRANTED) {
            requestPermissionForAlias("microphone", call, "startPermission");
            return;
        }
        // Đang đọc to (câu "Đã lưu" của điện thoại cùng quầy) mà nhân viên bấm mic ⇒ ngắt tiếng đọc, để tiếng loa không lọt vào file ghi âm.
        if (tts != null) tts.stop();
        synchronized (lock) {
            releaseRecorder();
            try {
                if (audioFile.exists()) //noinspection ResultOfMethodCallIgnored
                    audioFile.delete();
                MediaRecorder r = Build.VERSION.SDK_INT >= Build.VERSION_CODES.S ? new MediaRecorder(getContext()) : new MediaRecorder();
                r.setAudioSource(MediaRecorder.AudioSource.VOICE_RECOGNITION);
                r.setOutputFormat(MediaRecorder.OutputFormat.MPEG_4);
                r.setAudioEncoder(MediaRecorder.AudioEncoder.AAC);
                r.setAudioChannels(1);
                r.setAudioSamplingRate(16000);
                r.setAudioEncodingBitRate(32000);
                r.setMaxDuration(MAX_RECORD_MS);
                r.setOnInfoListener((mr, what, extra) -> {
                    if (what != MediaRecorder.MEDIA_RECORDER_INFO_MAX_DURATION_REACHED) return;
                    synchronized (lock) {
                        if (recorder != mr) return;
                        reachedLimit = true;
                        limitMs = System.currentTimeMillis() - startedAt;
                    }
                    notifyListeners("limit", new JSObject());
                });
                r.setOutputFile(audioFile.getAbsolutePath());
                r.prepare();
                r.start();
                recorder = r;
                reachedLimit = false;
                startedAt = System.currentTimeMillis();
            } catch (Exception e) {
                releaseRecorder();
                call.reject("Không ghi âm được: " + e.getMessage(), "FAILED");
                return;
            }
        }
        main.post(this::pollLevel);
        call.resolve();
    }

    @PluginMethod
    public void stopRecording(PluginCall call) {
        long ms;
        boolean ok = true;
        synchronized (lock) {
            if (recorder == null) {
                call.reject("Chưa ghi âm", "NOT_RECORDING");
                return;
            }
            if (reachedLimit) {
                ms = limitMs;
            } else {
                ms = System.currentTimeMillis() - startedAt;
                try {
                    recorder.stop();
                } catch (RuntimeException e) {
                    ok = false; // stop() ném lỗi khi chưa ghi được khung âm nào (giữ quá ngắn)
                }
            }
            releaseRecorder();
        }
        if (!ok || ms < MIN_RECORD_MS || audioFile.length() == 0) {
            call.reject("Giữ nút lâu hơn khi nói", "TOO_SHORT");
            return;
        }
        byte[] bytes;
        try {
            bytes = readFile(audioFile);
        } catch (IOException e) {
            call.reject("Không đọc được file ghi âm: " + e.getMessage(), "FAILED");
            return;
        }
        JSObject r = new JSObject();
        r.put("ms", ms);
        r.put("bytes", bytes.length);
        r.put("audio", Base64.encodeToString(bytes, Base64.NO_WRAP));
        call.resolve(r);
    }

    /** Bỏ bản ghi đang dở (thả nút ngoài vùng, rời màn hình). Không ghi thì không làm gì. */
    @PluginMethod
    public void cancelRecording(PluginCall call) {
        releaseRecorder();
        call.resolve();
    }

    private void releaseRecorder() {
        synchronized (lock) {
            if (recorder == null) return;
            try {
                recorder.release();
            } catch (Exception ignored) {}
            recorder = null;
            reachedLimit = false;
        }
    }

    /** Thanh âm lượng: biên độ lớn nhất (0–32767) từ lần đọc trước, mỗi 150 ms trong lúc ghi. */
    private void pollLevel() {
        int amp;
        synchronized (lock) {
            if (recorder == null || reachedLimit) return;
            try {
                amp = recorder.getMaxAmplitude();
            } catch (Exception e) {
                return;
            }
        }
        JSObject o = new JSObject();
        o.put("level", amp);
        notifyListeners("level", o);
        main.postDelayed(this::pollLevel, LEVEL_EVERY_MS);
    }

    private static byte[] readFile(File f) throws IOException {
        byte[] out = new byte[(int) f.length()];
        try (FileInputStream in = new FileInputStream(f)) {
            int off = 0;
            while (off < out.length) {
                int n = in.read(out, off, out.length - off);
                if (n < 0) break;
                off += n;
            }
        }
        return out;
    }

    // ===== Đọc to =====

    @PluginMethod
    public void speak(PluginCall call) {
        String text = call.getString("text");
        if (text == null || text.trim().isEmpty()) {
            call.reject("Thiếu câu cần đọc", "FAILED");
            return;
        }
        synchronized (pendingSpeak) {
            if (viVoice == null) {
                pendingSpeak.add(call); // TTS chưa khởi động xong: đọc ngay khi xong
                return;
            }
        }
        speakNow(call);
    }

    /**
     * Đưa vào hàng đọc, nối sau câu đang đọc (không ngắt: tablet đọc cả câu "Đã lưu" của điện thoại cùng quầy, hai đơn liền nhau phải nghe đủ).
     * Resolve khi đã đưa vào hàng đọc (không chờ đọc xong).
     */
    private void speakNow(PluginCall call) {
        if (!Boolean.TRUE.equals(viVoice)) {
            call.reject("Máy chưa có giọng đọc tiếng Việt", "NO_VI_VOICE");
            return;
        }
        int r = tts.speak(call.getString("text"), TextToSpeech.QUEUE_ADD, null, "laodai-voice");
        if (r == TextToSpeech.SUCCESS) call.resolve();
        else call.reject("Không đọc được", "FAILED");
    }
}
