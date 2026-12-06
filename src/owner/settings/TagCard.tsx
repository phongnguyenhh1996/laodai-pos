import { Check, X } from 'lucide-react';
import { FormInput, Section } from '../ui';
import {
  DEFAULT_TAG_BG, DEFAULT_TAG_TEXT, TAG_BG_COLORS, TAG_NAME_MAX, TAG_TEXT_COLORS, findTagByName, savedTags, tagUsage, visibleTag, type TagColor, type TagDraft,
} from '@/domain/tags';
import type { OwnerCatalog } from './api';

/** Giá trị đầu của thẻ Tag: tag đang gắn (nếu còn hiện), không thì trống với màu mặc định. */
export function initialTagValue(tagId: string | null | undefined, cat: OwnerCatalog): TagFormValue {
  const t = visibleTag(tagId, cat.tags);
  return t ? { name: t.name, text_color: t.text_color, bg_color: t.bg_color, hide: false } : { name: '', text_color: DEFAULT_TAG_TEXT, bg_color: DEFAULT_TAG_BG, hide: false };
}

/** Tag đang nhập trong form món / combo + cờ "ẩn tag khỏi danh sách" (ghi khi bấm Lưu). */
export interface TagFormValue extends TagDraft {
  hide: boolean;
}

/**
 * Thẻ "Tag" ở form món / combo (docs/plans/tag-mon.md): chọn tag đã lưu hoặc gõ tên mới + chọn màu chữ / màu nền
 * từ bảng có sẵn. Mọi thay đổi chỉ ghi khi bấm Lưu món (tag mới được lưu lại để món khác chọn).
 */
export function TagCard({
  cat,
  value,
  onChange,
  disabled,
}: {
  cat: OwnerCatalog;
  value: TagFormValue;
  onChange: (v: TagFormValue) => void;
  disabled: boolean;
}) {
  const saved = savedTags(cat.tags);
  const name = value.name.trim();
  const match = findTagByName(name, cat.tags);
  const used = match ? tagUsage(match.id, cat.products, cat.combos) : 0;
  const changed = !!match && (match.text_color !== value.text_color || match.bg_color !== value.bg_color || match.name !== name);
  const set = (patch: Partial<TagFormValue>) => onChange({ ...value, hide: false, ...patch });

  let note: string | null = null;
  if (value.hide && match) note = `Bấm Lưu để ẩn tag “${match.name}”${used ? `: ${used} món / combo đang gắn sẽ không còn hiện tag` : ''}.`;
  else if (name && !match) note = 'Tag mới sẽ được lưu lại để chọn cho món khác.';
  else if (match && !match.active) note = 'Tag này đã ẩn, bấm Lưu để dùng lại.';
  else if (changed && used > 0) note = `Đổi tag này sẽ đổi cho cả ${used} món / combo đang gắn.`;

  return (
    <Section title="Tag" subtitle="Hiện ở góc thẻ món trên màn bán hàng · tối đa 1 tag" testId="settings-card-tag">
      <div className="flex min-h-[34px] items-center justify-between gap-3">
        {name && !value.hide ? (
          <span
            className="inline-flex max-w-full items-center truncate rounded-md px-2 py-[3px] text-xs font-semibold leading-[15px] ring-1 ring-inset ring-black/10"
            style={{ color: value.text_color, backgroundColor: value.bg_color }}
            data-testid="tag-preview"
          >
            {name}
          </span>
        ) : (
          <span className="text-sm text-[#888]" data-testid="tag-preview-none">
            Không có tag
          </span>
        )}
        {name && (
          <button
            type="button"
            className="inline-flex min-h-[34px] items-center gap-1 rounded-lg px-2 text-[13px] font-semibold text-[#6d6d6d] hover:bg-[#f4f4f4] disabled:opacity-40"
            disabled={disabled}
            onClick={() => set({ name: '' })}
            data-testid="tag-clear"
          >
            <X aria-hidden className="h-3.5 w-3.5" />
            Bỏ tag
          </button>
        )}
      </div>

      {saved.length > 0 && (
        <div className="flex flex-col gap-1.5">
          <span className="text-[13px] font-medium leading-4 text-[#6d6d6d]">Tag đã lưu</span>
          <div className="flex flex-wrap gap-2" data-testid="tag-saved">
            {saved.map((t) => {
              const on = !value.hide && match?.id === t.id;
              return (
                <button
                  key={t.id}
                  type="button"
                  aria-pressed={on}
                  disabled={disabled}
                  onClick={() => (on ? set({ name: '' }) : set({ name: t.name, text_color: t.text_color, bg_color: t.bg_color }))}
                  className={`inline-flex min-h-[34px] items-center gap-1 rounded-lg px-2.5 text-[13px] font-semibold leading-4 transition-shadow duration-fast disabled:opacity-40 ${
                    on ? 'ring-2 ring-brand ring-offset-2' : 'ring-1 ring-inset ring-black/10'
                  }`}
                  style={{ color: t.text_color, backgroundColor: t.bg_color }}
                  data-testid={`tag-saved-${t.id}`}
                >
                  {on && <Check aria-hidden className="h-3.5 w-3.5" />}
                  {t.name}
                </button>
              );
            })}
          </div>
        </div>
      )}

      <FormInput
        label={saved.length > 0 ? 'Hoặc gõ tên tag mới' : 'Tên tag'}
        placeholder="VD: Bán chạy, Mới, Cay"
        value={value.name}
        maxLength={TAG_NAME_MAX}
        disabled={disabled}
        onChange={(e) => set({ name: e.target.value })}
        data-testid="field-tag_name"
      />

      {name && !value.hide && (
        <>
          <Swatches label="Màu chữ" colors={TAG_TEXT_COLORS} value={value.text_color} disabled={disabled} onPick={(c) => set({ text_color: c })} testId="tag-text" />
          <Swatches label="Màu nền" colors={TAG_BG_COLORS} value={value.bg_color} disabled={disabled} onPick={(c) => set({ bg_color: c })} testId="tag-bg" />
        </>
      )}

      {note && (
        <p className="text-xs leading-[17px] text-[#888]" data-testid="tag-note">
          {note}
        </p>
      )}

      {match?.active && !value.hide && !changed && (
        <button
          type="button"
          className="self-start text-[13px] font-semibold text-[#b42318] underline-offset-2 hover:underline disabled:opacity-40"
          disabled={disabled}
          onClick={() => {
            const msg = used ? `Ẩn tag “${match.name}”? ${used} món / combo đang gắn tag này sẽ không còn hiện tag.` : `Ẩn tag “${match.name}” khỏi danh sách?`;
            if (window.confirm(msg)) onChange({ ...value, hide: true });
          }}
          data-testid="tag-hide"
        >
          Ẩn tag khỏi danh sách
        </button>
      )}
    </Section>
  );
}

function Swatches({
  label,
  colors,
  value,
  disabled,
  onPick,
  testId,
}: {
  label: string;
  colors: readonly TagColor[];
  value: string;
  disabled: boolean;
  onPick: (c: string) => void;
  testId: string;
}) {
  return (
    <fieldset className="flex flex-col gap-1.5" data-testid={testId}>
      <legend className="mb-1.5 text-[13px] font-medium leading-4 text-[#6d6d6d]">{label}</legend>
      <div className="flex flex-wrap gap-2">
        {colors.map((c) => {
          const on = c.value === value;
          return (
            <button
              key={c.value}
              type="button"
              aria-label={c.label}
              aria-pressed={on}
              title={c.label}
              disabled={disabled}
              onClick={() => onPick(c.value)}
              className={`flex h-8 w-8 items-center justify-center rounded-full transition-shadow duration-fast disabled:opacity-40 ${on ? 'ring-2 ring-brand ring-offset-2' : 'ring-1 ring-inset ring-black/15'}`}
              style={{ backgroundColor: c.value }}
              data-testid={`${testId}-${c.value.slice(1)}`}
            >
              {on && <Check aria-hidden className="h-4 w-4" style={{ color: contrastInk(c.value) }} />}
            </button>
          );
        })}
      </div>
    </fieldset>
  );
}

/** Dấu ✓ trên ô màu: đen trên màu sáng, trắng trên màu tối. */
function contrastInk(hex: string): string {
  const n = parseInt(hex.slice(1), 16);
  const lum = 0.299 * ((n >> 16) & 255) + 0.587 * ((n >> 8) & 255) + 0.114 * (n & 255);
  return lum > 160 ? '#111111' : '#ffffff';
}
