// Thẻ "Ảnh món" ở form sửa món + bước căn khung 4:3 (Figma AM3–AM9 / AMP3–AMP9, khung 4:3 theo TMB2–3 / TMBP2–3, docs/plans/anh-mon.md).
import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';
import { Camera, CircleAlert, ImagePlus, LoaderCircle, Move, Trash2, X } from 'lucide-react';
import { errorMessage } from '@/app/ui';
import { IMAGE_ASPECT, checkImageInput, coverSize, panFraction } from '@/domain/imageCrop';
import { btn } from '../ui';
import { loadImage, renderCrop, type LoadedImage } from './imageFile';
import type { ImageDraft } from './productImage';

const PREVIEW = 'relative aspect-[4/3] w-full overflow-hidden rounded-xl';

/**
 * `currentUrl` = ảnh đang lưu của món (null = chưa có). `draft` = thay đổi chưa lưu, chỉ tải lên khi bấm Lưu món.
 * `uploading` = đang tải ảnh lên, `uploadFailed` = lần Lưu trước tải ảnh lỗi (món chưa được lưu).
 */
export function ProductImageCard({
  currentUrl,
  draft,
  onDraft,
  uploading,
  uploadFailed,
  disabled,
}: {
  currentUrl: string | null;
  draft: ImageDraft;
  onDraft: (d: ImageDraft) => void;
  uploading: boolean;
  uploadFailed: boolean;
  disabled: boolean;
}) {
  const fileRef = useRef<HTMLInputElement>(null);
  const [picked, setPicked] = useState<LoadedImage | null>(null);
  const [pickError, setPickError] = useState<string | null>(null);
  const [brokenUrl, setBrokenUrl] = useState<string | null>(null);

  // Ảnh gốc đang căn: giải phóng object URL khi đóng / đổi ảnh.
  useEffect(() => () => picked?.release(), [picked]);

  const src = draft.kind === 'new' ? draft.url : draft.kind === 'remove' ? null : currentUrl;
  const shown = src && src !== brokenUrl ? src : null;
  const pending = draft.kind !== 'keep';

  async function onFile(file: File | undefined) {
    if (fileRef.current) fileRef.current.value = ''; // chọn lại đúng file đó vẫn nhận
    if (!file) return;
    const bad = checkImageInput(file);
    if (bad) {
      setPickError(bad);
      return;
    }
    try {
      const img = await loadImage(file);
      setPickError(null);
      setPicked(img);
    } catch (err) {
      setPickError(errorMessage(err));
    }
  }

  const choose = () => fileRef.current?.click();

  return (
    <section className="flex flex-col gap-3.5 rounded-2xl border border-line bg-white p-4" data-testid="settings-card-image">
      <div className="flex items-start justify-between gap-2.5">
        <div className="flex min-w-0 flex-col gap-[3px]">
          <h2 className="text-base font-bold leading-5">Ảnh món</h2>
          <p className="text-xs leading-[17px] text-[#888]">Hiện trên thẻ món ở màn Bán hàng. Không bắt buộc.</p>
        </div>
        {pending && !uploading && (
          <span data-testid="image-pending" className="shrink-0 rounded-full bg-[#fff4e5] px-2 py-0.5 text-[11px] font-semibold leading-[14px] text-[#b45309]">
            Chưa lưu
          </span>
        )}
      </div>
      {shown ? (
        <div className={PREVIEW}>
          <img src={shown} alt="Ảnh món" className="h-full w-full object-cover" data-testid="image-preview" onError={() => setBrokenUrl(shown)} />
          {uploading && (
            <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 bg-black/45 text-white" data-testid="image-uploading">
              <LoaderCircle aria-hidden className="h-7 w-7 animate-spin" />
              <span className="text-[13px] font-semibold leading-4">Đang tải ảnh lên…</span>
            </div>
          )}
          {uploadFailed && !uploading && (
            <div className="absolute inset-x-2 bottom-2 flex items-center gap-1.5 rounded-lg bg-white/95 px-2.5 py-1.5 text-xs font-semibold leading-4 text-[#b91c1c]" data-testid="image-upload-error">
              <CircleAlert aria-hidden className="h-4 w-4 shrink-0" />
              Không tải được ảnh, thử lại
            </div>
          )}
        </div>
      ) : (
        <div className={`${PREVIEW} flex flex-col items-center justify-center gap-1.5 border border-dashed border-[#d4d4d4] bg-[#fafafa] text-[#888]`} data-testid="image-empty">
          <ImagePlus aria-hidden className="h-7 w-7 text-[#c4c4c4]" />
          <span className="text-[13px] font-medium leading-4">Chưa có ảnh</span>
          <span className="text-xs leading-4 text-[#a3a3a3]">Ảnh 4:3, chụp gần món</span>
        </div>
      )}
      {pickError && (
        <p className="flex items-start gap-1.5 text-[13px] font-medium leading-[18px] text-[#b91c1c]" role="alert" data-testid="image-pick-error">
          <CircleAlert aria-hidden className="mt-px h-4 w-4 shrink-0" />
          {pickError}
        </p>
      )}
      <div className="grid grid-cols-2 gap-2.5">
        <button type="button" className={btn('outline', src ? '' : 'col-span-2')} disabled={disabled || uploading} onClick={choose} data-testid="image-choose">
          <Camera aria-hidden className="h-4 w-4" />
          {src ? 'Đổi ảnh' : 'Chụp / chọn ảnh'}
        </button>
        {src && (
          <button
            type="button"
            className={`${btn('outline')} !text-[#b91c1c]`}
            disabled={disabled || uploading}
            onClick={() => {
              setPickError(null);
              onDraft(currentUrl ? { kind: 'remove' } : { kind: 'keep' });
            }}
            data-testid="image-remove"
          >
            <Trash2 aria-hidden className="h-4 w-4" />
            Gỡ ảnh
          </button>
        )}
      </div>
      <input ref={fileRef} type="file" accept="image/*" className="hidden" onChange={(e) => void onFile(e.target.files?.[0])} data-testid="image-file" />
      {picked && (
        <CropSheet
          image={picked}
          onCancel={() => setPicked(null)}
          onOther={choose}
          onDone={(blob) => {
            setPicked(null);
            onDraft({ kind: 'new', blob, url: URL.createObjectURL(blob) });
          }}
        />
      )}
    </section>
  );
}

/** Bước căn khung 4:3: phủ toàn màn, nền tối, khung sáng có lưới 3×3, kéo ảnh để căn (Figma AM5 / AMP5). */
function CropSheet({ image, onCancel, onOther, onDone }: { image: LoadedImage; onCancel: () => void; onOther: () => void; onDone: (blob: Blob) => void }) {
  const frameRef = useRef<HTMLDivElement>(null);
  const drag = useRef<{ x: number; y: number; fx: number; fy: number; frameW: number } | null>(null);
  const [pos, setPos] = useState({ fx: 0.5, fy: 0.5 });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Ảnh phủ kín khung rộng 1 (cao 1 / IMAGE_ASPECT): w, h theo bề ngang khung.
  const size = coverSize(image.width, image.height);
  const overX = size.w - 1;
  const overY = size.h - 1 / IMAGE_ASPECT;

  useEffect(() => {
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = prev;
    };
  }, []);

  function down(e: ReactPointerEvent) {
    e.currentTarget.setPointerCapture?.(e.pointerId);
    drag.current = { x: e.clientX, y: e.clientY, ...pos, frameW: frameRef.current?.getBoundingClientRect().width ?? 0 };
  }
  function move(e: ReactPointerEvent) {
    const d = drag.current;
    if (!d || !d.frameW) return;
    setPos({ fx: panFraction(d.fx, e.clientX - d.x, overX * d.frameW), fy: panFraction(d.fy, e.clientY - d.y, overY * d.frameW) });
  }
  const up = () => {
    drag.current = null;
  };

  async function done() {
    setBusy(true);
    setError(null);
    try {
      onDone(await renderCrop(image, pos.fx, pos.fy));
    } catch (err) {
      setError(errorMessage(err));
      setBusy(false);
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex flex-col bg-[#111] text-white" role="dialog" aria-modal="true" aria-label="Căn ảnh món" data-testid="image-crop">
      <div className="flex h-14 shrink-0 items-center gap-3 px-4">
        <button type="button" aria-label="Hủy" className="inline-flex h-10 w-10 items-center justify-center rounded-xl bg-white/10" onClick={onCancel} data-testid="image-crop-cancel">
          <X aria-hidden className="h-5 w-5" />
        </button>
        <div className="flex min-w-0 flex-1 flex-col">
          <b className="text-base font-bold leading-5">Căn ảnh món</b>
          <span className="text-xs leading-4 text-white/60">Khung 4:3 như trên thẻ món</span>
        </div>
      </div>
      <div className="relative flex flex-1 touch-none select-none items-center justify-center overflow-hidden" onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up}>
        <div ref={frameRef} className="relative aspect-[4/3] w-[min(calc(100%-32px),720px,calc((100dvh-220px)*4/3))] shrink-0">
          <img
            src={image.url}
            alt=""
            draggable={false}
            className="pointer-events-none absolute max-w-none"
            style={{ width: `${size.w * 100}%`, height: `${size.h * IMAGE_ASPECT * 100}%`, left: `${-pos.fx * overX * 100}%`, top: `${-pos.fy * overY * IMAGE_ASPECT * 100}%` }}
          />
          {/* Ngoài khung tối đi (bóng lớn), khung viền trắng + lưới 3×3 */}
          <div className="pointer-events-none absolute inset-0 grid grid-cols-3 grid-rows-3 rounded-xl border-2 border-white shadow-[0_0_0_9999px_rgba(0,0,0,0.6)]">
            {Array.from({ length: 9 }, (_, i) => (
              <span key={i} className="border border-white/40" />
            ))}
          </div>
        </div>
        <span className="pointer-events-none absolute bottom-6 left-1/2 flex -translate-x-1/2 items-center gap-1.5 rounded-full bg-black/60 px-3 py-1.5 text-xs font-medium leading-4">
          <Move aria-hidden className="h-4 w-4 shrink-0" />
          Kéo ảnh để món nằm giữa khung
        </span>
      </div>
      {error && (
        <p className="px-4 pt-3 text-[13px] font-medium leading-[18px] text-[#fca5a5]" role="alert" data-testid="image-crop-error">
          {error}
        </p>
      )}
      <div className="flex shrink-0 gap-2.5 px-4 pb-6 pt-3">
        <button type="button" className="inline-flex min-h-[47px] flex-1 items-center justify-center rounded-xl bg-white/10 text-[15px] font-semibold disabled:opacity-40" disabled={busy} onClick={onOther} data-testid="image-crop-other">
          Chọn ảnh khác
        </button>
        <button type="button" className="inline-flex min-h-[47px] flex-1 items-center justify-center rounded-xl bg-brand text-[15px] font-semibold disabled:opacity-40" disabled={busy} onClick={() => void done()} data-testid="image-crop-done">
          {busy ? 'Đang nén…' : 'Xong'}
        </button>
      </div>
    </div>
  );
}
