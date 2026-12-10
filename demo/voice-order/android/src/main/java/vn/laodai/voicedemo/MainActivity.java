package vn.laodai.voicedemo;

import android.Manifest;
import android.app.Activity;
import android.content.pm.PackageManager;
import android.media.MediaRecorder;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.speech.tts.TextToSpeech;
import android.webkit.JavascriptInterface;
import android.webkit.WebView;

import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.Locale;

/**
 * Demo gọi món giọng nói: WebView chạy index.html, cầu nối `LaodaiVoice` cho JS:
 * record/stopRecord (ghi âm ra file m4a), stt (gửi file lên API chuyển giọng thành chữ kiểu OpenAI),
 * jev (POST lên TypeSafe), speak (TTS tiếng Việt). HTTP chạy ở native nên không bị CORS.
 * Sự kiện trả về JS qua window.onNativeVoice(event) và window.onNativeHttp(id, status, body).
 */
public class MainActivity extends Activity {
    private static final Locale VI = new Locale("vi", "VN");
    private static final int MIN_RECORD_MS = 400;
    private final Handler mainHandler = new Handler(Looper.getMainLooper());
    private final Object lock = new Object();
    private WebView web;
    private TextToSpeech tts;
    private boolean ttsReady;
    private MediaRecorder recorder;
    private File audioFile;
    private long recordStartedAt;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        web = new WebView(this);
        web.getSettings().setJavaScriptEnabled(true);
        web.getSettings().setDomStorageEnabled(true);
        web.addJavascriptInterface(new Bridge(), "LaodaiVoice");
        setContentView(web);
        web.clearCache(true);
        web.loadUrl("file:///android_asset/index.html");
        audioFile = new File(getCacheDir(), "voice.m4a");

        tts = new TextToSpeech(this, status -> {
            if (status == TextToSpeech.SUCCESS) {
                int r = tts.setLanguage(VI);
                ttsReady = r != TextToSpeech.LANG_MISSING_DATA && r != TextToSpeech.LANG_NOT_SUPPORTED;
                if (!ttsReady) emit("log", "Máy chưa có giọng đọc tiếng Việt (cài trong Cài đặt → Chuyển văn bản thành giọng nói)");
            }
        });
    }

    @Override
    protected void onDestroy() {
        releaseRecorder();
        if (tts != null) tts.shutdown();
        super.onDestroy();
    }

    private void emit(String type, String text) {
        try {
            JSONObject o = new JSONObject();
            o.put("type", type);
            o.put("text", text);
            String js = "window.onNativeVoice && window.onNativeVoice(" + o + ")";
            runOnUiThread(() -> web.evaluateJavascript(js, null));
        } catch (Exception ignored) {
        }
    }

    private void reply(String id, int status, String body) {
        String js = "window.onNativeHttp && window.onNativeHttp(" + JSONObject.quote(id) + "," + status + "," + JSONObject.quote(body) + ")";
        runOnUiThread(() -> web.evaluateJavascript(js, null));
    }

    private static String result(boolean ok, String error, long ms, long bytes) {
        try {
            JSONObject o = new JSONObject();
            o.put("ok", ok);
            if (error != null) o.put("error", error);
            o.put("ms", ms);
            o.put("bytes", bytes);
            return o.toString();
        } catch (Exception e) {
            return "{\"ok\":false}";
        }
    }

    // ===== Ghi âm =====

    private String startRecording() {
        if (checkSelfPermission(Manifest.permission.RECORD_AUDIO) != PackageManager.PERMISSION_GRANTED) {
            runOnUiThread(() -> requestPermissions(new String[]{Manifest.permission.RECORD_AUDIO}, 1));
            return result(false, "Cần cấp quyền mic: cho phép rồi nhấn giữ lại", 0, 0);
        }
        synchronized (lock) {
            releaseRecorder();
            try {
                if (audioFile.exists()) audioFile.delete();
                MediaRecorder r = Build.VERSION.SDK_INT >= 31 ? new MediaRecorder(this) : new MediaRecorder();
                r.setAudioSource(MediaRecorder.AudioSource.VOICE_RECOGNITION);
                r.setOutputFormat(MediaRecorder.OutputFormat.MPEG_4);
                r.setAudioEncoder(MediaRecorder.AudioEncoder.AAC);
                r.setAudioChannels(1);
                r.setAudioSamplingRate(16000);
                r.setAudioEncodingBitRate(32000);
                r.setOutputFile(audioFile.getAbsolutePath());
                r.prepare();
                r.start();
                recorder = r;
                recordStartedAt = System.currentTimeMillis();
            } catch (Exception e) {
                releaseRecorder();
                return result(false, "Không ghi âm được: " + e.getMessage(), 0, 0);
            }
        }
        mainHandler.post(this::pollLevel);
        return result(true, null, 0, 0);
    }

    private String stopRecording() {
        synchronized (lock) {
            if (recorder == null) return result(false, "Chưa ghi âm", 0, 0);
            long ms = System.currentTimeMillis() - recordStartedAt;
            boolean ok = true;
            try {
                recorder.stop();
            } catch (RuntimeException e) {
                ok = false; // stop() ném lỗi khi chưa ghi được khung âm nào (giữ quá ngắn)
            }
            releaseRecorder();
            if (!ok || ms < MIN_RECORD_MS) return result(false, "Giữ nút lâu hơn khi nói", ms, 0);
            return result(true, null, ms, audioFile.length());
        }
    }

    private void releaseRecorder() {
        synchronized (lock) {
            if (recorder == null) return;
            try { recorder.release(); } catch (Exception ignored) { }
            recorder = null;
        }
    }

    // Thanh âm lượng: đọc biên độ lớn nhất mỗi 150 ms trong lúc ghi.
    private void pollLevel() {
        int amp;
        synchronized (lock) {
            if (recorder == null) return;
            try { amp = recorder.getMaxAmplitude(); } catch (Exception e) { return; }
        }
        emit("level", String.valueOf(amp));
        mainHandler.postDelayed(this::pollLevel, 150);
    }

    // ===== HTTP =====

    private static String readBody(HttpURLConnection c, int status) throws Exception {
        InputStream is = status >= 400 ? c.getErrorStream() : c.getInputStream();
        ByteArrayOutputStream buf = new ByteArrayOutputStream();
        if (is != null) {
            byte[] b = new byte[8192];
            int n;
            while ((n = is.read(b)) > 0) buf.write(b, 0, n);
        }
        return buf.toString("UTF-8");
    }

    private static String errorJson(Exception e) {
        return "{\"error\":" + JSONObject.quote(String.valueOf(e)) + "}";
    }

    /** POST multipart lên {baseUrl}/audio/transcriptions (chuẩn OpenAI: OpenAI, Groq, …). */
    private void transcribe(String id, String baseUrl, String key, String model, String language, String prompt) {
        new Thread(() -> {
            int status = 0;
            String out;
            try {
                if (!audioFile.exists() || audioFile.length() == 0) throw new IllegalStateException("Chưa có file ghi âm");
                String boundary = "----laodai" + System.nanoTime();
                String url = baseUrl.replaceAll("/+$", "") + "/audio/transcriptions";
                HttpURLConnection c = (HttpURLConnection) new URL(url).openConnection();
                c.setConnectTimeout(8000);
                c.setReadTimeout(15000);
                c.setRequestMethod("POST");
                c.setDoOutput(true);
                c.setRequestProperty("content-type", "multipart/form-data; boundary=" + boundary);
                c.setRequestProperty("authorization", "Bearer " + key);
                try (OutputStream os = c.getOutputStream()) {
                    field(os, boundary, "model", model);
                    field(os, boundary, "response_format", "json");
                    field(os, boundary, "temperature", "0");
                    if (language != null && !language.isEmpty()) field(os, boundary, "language", language);
                    if (prompt != null && !prompt.isEmpty()) field(os, boundary, "prompt", prompt);
                    String head = "--" + boundary + "\r\ncontent-disposition: form-data; name=\"file\"; filename=\"voice.m4a\"\r\n"
                            + "content-type: audio/mp4\r\n\r\n";
                    os.write(head.getBytes(StandardCharsets.UTF_8));
                    try (FileInputStream in = new FileInputStream(audioFile)) {
                        byte[] b = new byte[8192];
                        int n;
                        while ((n = in.read(b)) > 0) os.write(b, 0, n);
                    }
                    os.write(("\r\n--" + boundary + "--\r\n").getBytes(StandardCharsets.UTF_8));
                }
                status = c.getResponseCode();
                out = readBody(c, status);
            } catch (Exception e) {
                out = errorJson(e);
            }
            reply(id, status, out);
        }).start();
    }

    private static void field(OutputStream os, String boundary, String name, String value) throws Exception {
        String s = "--" + boundary + "\r\ncontent-disposition: form-data; name=\"" + name + "\"\r\n\r\n" + value + "\r\n";
        os.write(s.getBytes(StandardCharsets.UTF_8));
    }

    private void postJev(String id, String key, String body) {
        new Thread(() -> {
            int status = 0;
            String out;
            try {
                HttpURLConnection c = (HttpURLConnection) new URL("https://api.typesafe.ai/v1/systemone").openConnection();
                c.setConnectTimeout(8000);
                c.setReadTimeout(8000);
                c.setRequestMethod("POST");
                c.setDoOutput(true);
                c.setRequestProperty("content-type", "application/json");
                c.setRequestProperty("authorization", "Bearer " + key);
                try (OutputStream os = c.getOutputStream()) { os.write(body.getBytes(StandardCharsets.UTF_8)); }
                status = c.getResponseCode();
                out = readBody(c, status);
            } catch (Exception e) {
                out = errorJson(e);
            }
            reply(id, status, out);
        }).start();
    }

    private String deviceInfo() {
        return Build.MANUFACTURER + ' ' + Build.MODEL + " · Android " + Build.VERSION.RELEASE + " (API " + Build.VERSION.SDK_INT + ")\n"
                + "Quyền mic: " + (checkSelfPermission(Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED ? "đã cấp" : "chưa cấp")
                + " · Giọng đọc tiếng Việt: " + (ttsReady ? "có" : "chưa sẵn sàng / không có");
    }

    private class Bridge {
        @JavascriptInterface public String defaultKey() { return BuildConfig.JEV_KEY; }

        @JavascriptInterface public String defaultSttKey() { return BuildConfig.STT_KEY; }

        @JavascriptInterface public String info() { return deviceInfo(); }

        @JavascriptInterface public String record() { return startRecording(); }

        @JavascriptInterface public String stopRecord() { return stopRecording(); }

        @JavascriptInterface public void stt(String id, String baseUrl, String key, String model, String language, String prompt) {
            transcribe(id, baseUrl, key, model, language, prompt);
        }

        @JavascriptInterface public void jev(String id, String key, String body) { postJev(id, key, body); }

        @JavascriptInterface public void speak(String text) {
            if (ttsReady) tts.speak(text, TextToSpeech.QUEUE_FLUSH, null, "say");
        }
    }
}
