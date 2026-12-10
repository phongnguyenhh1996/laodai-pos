import { useEffect, useRef, useState, type MouseEvent, type PointerEvent, type ReactNode } from 'react';
import { CircleAlert, LoaderCircle, Mic, MicOff, WifiOff } from 'lucide-react';
import { VOICE_FAILED, VOICE_TIMEOUT_MS, VOICE_TOO_SHORT, type VoiceOrderResult } from '@/domain/voiceOrder';
import { useVoice } from '@/lib/voice';
import { MAX_RECORD_MS, MIN_RECORD_MS, VoiceError, type VoiceDevice } from '@/voice/voice';
import { useToast, type ToastTone } from './Toast';

/** Nút mic: rảnh / đang giữ (ghi âm) / đã thả (đang hiểu). */
export type MicPhase = 'idle' | 'recording' | 'busy';

/** Dải báo trong giỏ: giữ quá ngắn (VO7, tự ẩn) / chưa cấp quyền mic (VO6). */
type MicNotice = 'too-short' | 'denied' | null;

/** Dải vàng "Giữ nút lâu hơn khi nói" tự ẩn sau bấy nhiêu. */
const NOTICE_MS = 3000;
/** Số cột của thanh âm lượng (Figma VO2). */
const BARS = 30;
/** Biên độ mic (0–32767) coi là to hết cột. */
const LEVEL_FULL = 12_000;

/** Kết quả giỏ xử lý xong: câu đọc to + có lưu được không. */
export interface VoiceSaved {
  ok: boolean;
  speech: string;
}

/** Đọc to; máy chưa có giọng tiếng Việt ⇒ báo một lần bằng toast (vẫn hiện câu trong toast kết quả). */
function say(device: VoiceDevice, text: string, toast: (t: ReactNode, tone?: ToastTone) => void) {
  device.speak(text).catch((e: unknown) => {
    if (e instanceof VoiceError && e.code === 'no-vi-voice') toast('Máy chưa có giọng đọc tiếng Việt: cài trong Cài đặt Android › Chuyển văn bản thành giọng nói', 'error');
  });
}

function withTimeout<T>(p: Promise<T>, ms: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const t = setTimeout(() => reject(new Error('timeout')), ms);
    p.then(
      (v) => {
        clearTimeout(t);
        resolve(v);
      },
      (e: unknown) => {
        clearTimeout(t);
        reject(e instanceof Error ? e : new Error(String(e)));
      },
    );
  });
}

/**
 * Gọi món bằng giọng nói trong giỏ (SPEC 4.12, Figma VO1–VO7): nhấn giữ nút mic ⇒ ghi âm; thả ⇒ gửi file lên `voice-order`,
 * `onResult` điền giỏ + lưu đơn; đọc to + toast câu kết quả. Lỗi / quá 18 giây ⇒ không lưu, đọc to câu báo lỗi.
 * Máy không có plugin giọng nói (PWA, APK cũ) ⇒ `available = false`, giỏ không vẽ gì.
 */
export function useVoiceMic({ disabled, onResult }: { disabled: boolean; onResult: (r: VoiceOrderResult) => Promise<VoiceSaved> }) {
  const { device, api } = useVoice();
  const toast = useToast();
  const [phase, setPhase] = useState<MicPhase>('idle');
  const [notice, setNotice] = useState<MicNotice>(null);
  const [levels, setLevels] = useState<number[]>([]);
  const [elapsed, setElapsed] = useState(0);
  const phaseRef = useRef<MicPhase>('idle');
  const startRef = useRef<{ at: number; p: Promise<boolean> } | null>(null);
  const resultRef = useRef(onResult);
  resultRef.current = onResult;
  const live = useRef(true);

  const go = (p: MicPhase) => {
    phaseRef.current = p;
    if (live.current) setPhase(p);
  };

  /** Thả nút / máy tự dừng ở 30 giây. */
  const finishRef = useRef<() => Promise<void>>(async () => undefined);
  finishRef.current = async () => {
    const start = startRef.current;
    if (!device || phaseRef.current !== 'recording' || !start) return;
    startRef.current = null;
    go('busy');
    if (!(await start.p)) return;
    let audio: Blob;
    try {
      const rec = await device.stopRecording();
      if (rec.ms < MIN_RECORD_MS) throw new VoiceError('too-short', VOICE_TOO_SHORT);
      audio = rec.audio;
    } catch (e) {
      go('idle');
      if (e instanceof VoiceError && e.code === 'too-short') setNotice('too-short');
      else toast(e instanceof Error ? e.message : VOICE_FAILED, 'error');
      return;
    }
    let r: VoiceOrderResult;
    try {
      r = await withTimeout(api.understand(audio), VOICE_TIMEOUT_MS);
    } catch {
      go('idle');
      toast(VOICE_FAILED, 'error');
      say(device, VOICE_FAILED, toast);
      return;
    }
    const out = await resultRef.current(r).catch(() => ({ ok: false, speech: VOICE_FAILED }));
    go('idle');
    toast(out.speech, out.ok ? 'speak' : 'error');
    say(device, out.speech, toast);
  };

  function begin() {
    if (!device || disabled || phaseRef.current !== 'idle') return;
    setNotice(null);
    setLevels([]);
    setElapsed(0);
    go('recording');
    const p = device.startRecording().then(
      () => true,
      (e: unknown) => {
        startRef.current = null;
        go('idle');
        if (e instanceof VoiceError && e.code === 'permission') setNotice('denied');
        else toast(e instanceof Error ? e.message : VOICE_FAILED, 'error');
        return false;
      },
    );
    startRef.current = { at: Date.now(), p };
  }

  function cancel() {
    const start = startRef.current;
    if (!device || phaseRef.current !== 'recording' || !start) return;
    startRef.current = null;
    go('idle');
    void start.p.then((ok) => (ok ? device.cancelRecording() : undefined)).catch(() => undefined);
  }

  // Thanh âm lượng + máy tự dừng ở 30 giây.
  useEffect(() => {
    if (!device) return;
    const offLevel = device.onLevel((l) => {
      if (phaseRef.current === 'recording') setLevels((prev) => [...prev, l].slice(-BARS));
    });
    const offLimit = device.onLimit(() => void finishRef.current());
    return () => {
      offLevel();
      offLimit();
    };
  }, [device]);

  // Đồng hồ ghi âm.
  useEffect(() => {
    if (phase !== 'recording') return;
    const t = setInterval(() => setElapsed(Date.now() - (startRef.current?.at ?? Date.now())), 250);
    return () => clearInterval(t);
  }, [phase]);

  useEffect(() => {
    if (notice !== 'too-short') return;
    const t = setTimeout(() => setNotice(null), NOTICE_MS);
    return () => clearTimeout(t);
  }, [notice]);

  // Rời giỏ giữa lúc giữ nút ⇒ bỏ bản ghi. (StrictMode chạy dọn dẹp rồi gắn lại ⇒ phải đặt lại `live`.)
  useEffect(() => {
    live.current = true;
    return () => {
      live.current = false;
      if (phaseRef.current === 'recording' && startRef.current && device) {
        startRef.current = null;
        phaseRef.current = 'idle';
        void device.cancelRecording().catch(() => undefined);
      }
    };
  }, [device]);

  return {
    available: !!device,
    phase,
    notice,
    levels,
    elapsed,
    handlers: {
      onPointerDown: (e: PointerEvent<HTMLButtonElement>) => {
        if (disabled) return;
        e.preventDefault();
        // Giữ nút: ngón tay trượt ra ngoài vẫn là "đang giữ", thả ở đâu cũng là thả nút.
        try {
          e.currentTarget.setPointerCapture?.(e.pointerId);
        } catch {
          // pointer đã nhả / không có (sự kiện tổng hợp): vẫn ghi âm, chỉ không bắt con trỏ.
        }
        begin();
      },
      onPointerUp: () => void finishRef.current(),
      onPointerCancel: cancel,
      onContextMenu: (e: MouseEvent) => e.preventDefault(),
    },
  };
}

export type VoiceMicState = ReturnType<typeof useVoiceMic>;

const MIC_LOOK = {
  idle: 'bg-[#ffeee7] text-brand',
  recording: 'bg-brand text-white shadow-[0_0_0_6px_rgba(254,78,16,0.18)]',
  busy: 'bg-[#efefef] text-[#6d6d6d]',
  off: 'bg-[#efefef] text-[#a3a3a3] opacity-60',
  denied: 'bg-[#fdecec] text-[#b91c1c]',
} as const;

/**
 * Nút mic ở đầu giỏ (Figma VO1–VO6): cao 44 bo 12, icon 20 + chữ 15. `compact` (đang chọn đơn có sẵn) ⇒ chỉ icon.
 * `offline` ⇒ mờ, "Cần có mạng".
 */
export function VoiceMicButton({ mic, disabled, offline, compact }: { mic: VoiceMicState; disabled: boolean; offline: boolean; compact: boolean }) {
  const off = disabled && mic.phase === 'idle';
  const look = off ? 'off' : mic.phase !== 'idle' ? mic.phase : mic.notice === 'denied' ? 'denied' : 'idle';
  const Icon = mic.phase === 'busy' ? LoaderCircle : off && offline ? WifiOff : look === 'denied' ? MicOff : Mic;
  const label = mic.phase === 'recording' ? 'Đang ghi âm…' : mic.phase === 'busy' ? 'Đang hiểu…' : off && offline ? 'Cần có mạng' : look === 'denied' ? 'Cấp quyền mic' : 'Giữ để nói';
  return (
    <button
      type="button"
      className={`flex h-11 shrink-0 touch-none select-none items-center gap-2 rounded-xl text-[15px] font-semibold leading-5 transition-colors duration-fast ${compact ? 'w-11 justify-center' : 'px-4'} ${MIC_LOOK[look]}`}
      aria-disabled={off || undefined}
      aria-label={compact ? `${label} (gọi món bằng giọng nói)` : undefined}
      title={label}
      data-testid="voice-mic"
      data-state={look}
      {...mic.handlers}
    >
      <Icon aria-hidden className={`h-5 w-5 ${mic.phase === 'busy' ? 'animate-spin' : ''}`} />
      {!compact && <span>{label}</span>}
    </button>
  );
}

const clock = (ms: number) => {
  const s = Math.min(Math.floor(ms / 1000), MAX_RECORD_MS / 1000);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
};

/** Tấm phủ thân giỏ khi đang ghi âm (VO2: thanh âm lượng + đồng hồ) / đang hiểu (VO3). */
export function VoicePanel({ mic }: { mic: VoiceMicState }) {
  if (mic.phase === 'idle') return null;
  const rec = mic.phase === 'recording';
  return (
    <div className="absolute inset-0 z-10 flex flex-col gap-4 bg-white px-4 pt-6" data-testid="voice-panel">
      <div
        className={`flex flex-col items-center gap-4 rounded-2xl border px-5 py-6 ${rec ? 'border-[#ffd5c4] bg-[#ffeee7]' : 'border-line bg-[#f8f8f8]'}`}
        data-testid={rec ? undefined : 'voice-busy'}
      >
        {rec ? (
          <>
            <span className="flex items-center gap-2 text-sm font-semibold leading-[18px] text-[#c2380a]">
              <span aria-hidden className="h-2.5 w-2.5 rounded-full bg-[#dc2626]" />
              Đang ghi âm — thả tay để gửi
            </span>
            <span className="flex h-12 items-center gap-1" data-testid="voice-level" data-count={mic.levels.length} aria-hidden>
              {Array.from({ length: BARS }, (_, i) => {
                const l = mic.levels[i];
                const h = l === undefined ? 6 : 6 + Math.round((Math.min(l, LEVEL_FULL) / LEVEL_FULL) * 38);
                return <span key={i} className={`w-1.5 rounded-[3px] bg-brand ${l === undefined ? 'opacity-30' : ''}`} style={{ height: h }} />;
              })}
            </span>
            <span className="num text-[22px] font-semibold leading-7 text-[#111]" data-testid="voice-clock">
              {clock(mic.elapsed)} / {clock(MAX_RECORD_MS)}
            </span>
          </>
        ) : (
          <>
            <span className="flex items-center gap-2 text-sm font-semibold leading-[18px] text-[#6d6d6d]">
              <LoaderCircle aria-hidden className="h-[18px] w-[18px] animate-spin" />
              Đang hiểu…
            </span>
            <span className="text-center text-base font-medium leading-[22px] text-[#6d6d6d]">Đang chuyển giọng thành chữ và hiểu đơn</span>
          </>
        )}
      </div>
      <p className="whitespace-pre-line text-center text-[13px] leading-[19px] text-[#888]">
        {rec ? 'Đọc: số lượng + món + topping, loại đơn, bàn.\nVí dụ: “2 xôi gà thêm trứng, mang về”.' : 'Đơn sẽ tự lưu và đọc to kết quả.'}
      </p>
    </div>
  );
}

/** Dải báo đầu thân giỏ: giữ quá ngắn (VO7, vàng) / chưa cấp quyền mic (VO6, đỏ). */
export function VoiceNotice({ mic }: { mic: VoiceMicState }) {
  if (mic.notice === 'too-short')
    return (
      <div role="status" className="flex shrink-0 items-center gap-2.5 rounded-xl bg-[#fef5e1] px-3.5 py-3 text-sm font-semibold leading-[18px] text-[#a16207]" data-testid="voice-too-short">
        <CircleAlert aria-hidden className="h-[18px] w-[18px] shrink-0" />
        {VOICE_TOO_SHORT}
      </div>
    );
  if (mic.notice === 'denied')
    return (
      <div role="alert" className="flex shrink-0 gap-2.5 rounded-xl bg-[#fdecec] px-3.5 py-3" data-testid="voice-denied">
        <CircleAlert aria-hidden className="h-[18px] w-[18px] shrink-0 text-[#b91c1c]" />
        <span className="flex min-w-0 flex-col gap-0.5">
          <span className="text-sm font-semibold leading-[18px] text-[#b91c1c]">Chưa cấp quyền micro</span>
          <span className="text-[13px] leading-[18px] text-[#7f1d1d]">Bấm “Cấp quyền mic” rồi chọn Cho phép. Đã chặn hẳn thì vào Cài đặt Android › Ứng dụng › Laodai › Quyền › Micro.</span>
        </span>
      </div>
    );
  return null;
}
