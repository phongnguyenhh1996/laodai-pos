import { useState, type KeyboardEvent } from 'react';
import { Check, EyeOff, Plus } from 'lucide-react';
import { FormInput, Section } from '../ui';
import { TAG_NAME_MAX, cleanTagName, findTagByName, savedTags, tagUsage, type TagsDraft } from '@/domain/tags';
import type { Tag } from '@/domain/types';
import type { OwnerCatalog } from './api';

/** Giá trị đầu của thẻ Tag: các tag đang hiện mà món đang gắn (tag đã ẩn không hiện, lưu vẫn giữ). */
export function initialTagValue(tagIds: readonly string[] | undefined, cat: OwnerCatalog): TagsDraft {
  return { names: savedTags(cat.tags).filter((t) => tagIds?.includes(t.id)).map((t) => t.name), input: '', hideIds: [] };
}

const sameName = (a: string, b: string) => cleanTagName(a).toLocaleLowerCase('vi') === cleanTagName(b).toLocaleLowerCase('vi');

/**
 * Thẻ "Tag" ở form món (SPEC 4.11, Figma MDO1–MDO3 / MDOP1): chọn nhiều tag đã lưu, gõ tên mới rồi Thêm,
 * bấm lại để bỏ, ẩn tag khỏi danh sách. Tag không có màu. Mọi thay đổi chỉ ghi khi bấm Lưu món.
 */
export function TagCard({ cat, value, onChange, disabled }: { cat: OwnerCatalog; value: TagsDraft; onChange: (v: TagsDraft) => void; disabled: boolean }) {
  const [hideMode, setHideMode] = useState(false);
  const saved = savedTags(cat.tags).filter((t) => !value.hideIds.includes(t.id));
  const isOn = (name: string) => value.names.some((n) => sameName(n, name));
  // Tên đã chọn mà không phải tag đang hiện: tag mới, hoặc tag đã ẩn được gõ lại (hiện lại khi Lưu).
  const extra = value.names.filter((n) => !saved.some((t) => sameName(t.name, n)));
  const hidden = cat.tags.filter((t) => value.hideIds.includes(t.id));

  const toggle = (name: string) => onChange({ ...value, names: isOn(name) ? value.names.filter((n) => !sameName(n, name)) : [...value.names, name] });

  const add = () => {
    const name = cleanTagName(value.input);
    if (!name) return;
    const old = findTagByName(name, cat.tags);
    const shown = old?.name ?? name;
    onChange({
      names: isOn(shown) ? value.names : [...value.names, shown],
      input: '',
      hideIds: old ? value.hideIds.filter((id) => id !== old.id) : value.hideIds,
    });
  };

  const onKey = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key !== 'Enter') return;
    e.preventDefault(); // Enter trong form = Lưu món; ở đây chỉ là Thêm tag.
    add();
  };

  const hide = (t: Tag) => {
    const used = tagUsage(t.id, cat.products);
    const msg = used ? `Ẩn tag “${t.name}”? ${used} món đang gắn sẽ không còn hiện trong nhóm này ở màn Bán hàng.` : `Ẩn tag “${t.name}” khỏi danh sách?`;
    if (!window.confirm(msg)) return;
    onChange({ ...value, names: value.names.filter((n) => !sameName(n, t.name)), hideIds: [...value.hideIds, t.id] });
  };

  let note: string | null = null;
  if (cleanTagName(value.input)) note = 'Bấm Thêm (hoặc Enter) để gắn. Tag mới được lưu lại để chọn cho món khác khi bấm Lưu.';
  else if (extra.some((n) => findTagByName(n, cat.tags))) note = 'Tag đã ẩn sẽ hiện lại khi bấm Lưu.';
  else if (extra.length) note = 'Tag mới được lưu lại để chọn cho món khác khi bấm Lưu.';

  return (
    <Section
      title="Tag"
      subtitle={hideMode ? 'Bấm tag muốn ẩn khỏi danh sách' : 'Nhóm lọc ở màn Bán hàng · chọn được nhiều tag'}
      testId="settings-card-tag"
    >
      {hideMode && (
        <p className="rounded-xl border border-[#fef08a] bg-[#fefce8] px-3 py-2.5 text-[13px] font-medium leading-[18px] text-[#a16207]" data-testid="tag-hide-hint">
          Tag ẩn không còn hiện ở màn Bán hàng và trong danh sách này. Món đang gắn vẫn giữ, gõ lại tên để dùng lại.
        </p>
      )}

      {(saved.length > 0 || (!hideMode && extra.length > 0)) && (
        <div className="flex flex-wrap gap-2" data-testid="tag-saved">
          {saved.map((t) =>
            hideMode ? (
              <Chip key={t.id} mode="hide" name={t.name} disabled={disabled} onClick={() => hide(t)} testId={`tag-saved-${t.id}`} />
            ) : (
              <Chip key={t.id} mode={isOn(t.name) ? 'on' : 'off'} name={t.name} disabled={disabled} onClick={() => toggle(t.name)} testId={`tag-saved-${t.id}`} />
            ),
          )}
          {!hideMode &&
            extra.map((n) => (
              <Chip key={n} mode={findTagByName(n, cat.tags) ? 'on' : 'new'} name={n} disabled={disabled} onClick={() => toggle(n)} testId={`tag-new-${n}`} />
            ))}
        </div>
      )}

      {hideMode ? (
        <button
          type="button"
          className="h-[45px] rounded-xl border border-line bg-white text-sm font-semibold text-[#111] hover:bg-[#f8f8f8] disabled:opacity-40"
          disabled={disabled}
          onClick={() => setHideMode(false)}
          data-testid="tag-hide-done"
        >
          Xong
        </button>
      ) : (
        <>
          <div className="flex items-end gap-2">
            <FormInput
              className="flex-1"
              label="Thêm tag mới"
              placeholder="VD: Chiên mắm, Nước"
              value={value.input}
              maxLength={TAG_NAME_MAX}
              disabled={disabled}
              onChange={(e) => onChange({ ...value, input: e.target.value })}
              onKeyDown={onKey}
              data-testid="field-tag_name"
            />
            <button
              type="button"
              className="inline-flex h-[45px] w-[88px] shrink-0 items-center justify-center gap-1.5 rounded-xl border border-line bg-white text-sm font-semibold text-[#111] hover:bg-[#f8f8f8] disabled:text-[#a3a3a3]"
              disabled={disabled || !cleanTagName(value.input)}
              onClick={add}
              data-testid="tag-add"
            >
              <Plus aria-hidden className="h-4 w-4" />
              Thêm
            </button>
          </div>
          {note && (
            <p className="text-xs leading-[17px] text-[#888]" data-testid="tag-note">
              {note}
            </p>
          )}
          {hidden.length > 0 && (
            <p className="text-xs leading-[17px] text-[#888]" data-testid="tag-hide-note">
              Bấm Lưu để ẩn: {hidden.map((t) => `“${t.name}”`).join(', ')}.
            </p>
          )}
          {saved.length > 0 && (
            <button
              type="button"
              className="self-start text-[13px] font-semibold text-[#b42318] underline-offset-2 hover:underline disabled:opacity-40"
              disabled={disabled}
              onClick={() => setHideMode(true)}
              data-testid="tag-hide"
            >
              Ẩn tag khỏi danh sách…
            </button>
          )}
        </>
      )}
    </Section>
  );
}

/** Chip tag: chọn ⇒ viền + chữ cam, ✓; chưa chọn ⇒ viền xám; mới ⇒ như chọn + "mới"; chế độ ẩn ⇒ chữ đỏ, mắt gạch. */
function Chip({ mode, name, disabled, onClick, testId }: { mode: 'on' | 'off' | 'new' | 'hide'; name: string; disabled: boolean; onClick: () => void; testId: string }) {
  const on = mode === 'on' || mode === 'new';
  const tone = on ? 'border-brand font-semibold text-brand' : mode === 'hide' ? 'border-[#f3c4bf] font-medium text-[#b42318]' : 'border-line font-medium text-[#111]';
  return (
    <button
      type="button"
      aria-pressed={mode === 'hide' ? undefined : on}
      disabled={disabled}
      onClick={onClick}
      className={`inline-flex h-9 items-center gap-1 rounded-[10px] border bg-white px-2.5 text-sm leading-[18px] transition-colors duration-fast disabled:opacity-40 ${tone}`}
      data-testid={testId}
    >
      {on && <Check aria-hidden className="h-3.5 w-3.5" strokeWidth={2.4} />}
      {mode === 'hide' && <EyeOff aria-hidden className="h-3.5 w-3.5" strokeWidth={2.4} />}
      {name}
      {mode === 'new' && <span className="ml-0.5 text-[11px] font-semibold">mới</span>}
    </button>
  );
}
