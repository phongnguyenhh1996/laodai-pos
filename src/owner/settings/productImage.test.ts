import { ImageUploadError, saveProductWithImage, type ImageDraft, type ImageStore } from './productImage';

const PID = '11111111-1111-4111-8111-111111111111';
const OLD = `products/${PID}/aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa.webp`;
const PATH = new RegExp(`^products/${PID}/[0-9a-f-]{36}\\.webp$`);

function setup(opts: { uploadFails?: boolean; saveFails?: boolean; removeFails?: boolean } = {}) {
  const log: string[] = [];
  const saved: Array<{ id: string | null; values: Record<string, unknown> }> = [];
  const store: ImageStore = {
    upload: async (path) => {
      log.push(`upload ${path}`);
      if (opts.uploadFails) throw new Error('network');
    },
    remove: async (path) => {
      log.push(`remove ${path}`);
      if (opts.removeFails) throw new Error('gone');
    },
  };
  const save = async (id: string | null, values: Record<string, unknown>) => {
    log.push('save');
    saved.push({ id, values });
    if (opts.saveFails) throw new Error('Tên này đã có, hãy đặt tên khác');
    return id ?? (values.id as string) ?? 'new-id';
  };
  const run = (draft: ImageDraft, id: string | null = PID, oldPath: string | null = OLD) =>
    saveProductWithImage({ store, save, id, values: { name: 'Xôi gà' }, oldPath, draft, newId: () => PID });
  return { log, saved, run };
}

const blob = new Blob(['x'], { type: 'image/webp' });
const NEW: ImageDraft = { kind: 'new', blob, url: 'blob:1' };

describe('saveProductWithImage', () => {
  it('không đổi ảnh ⇒ chỉ lưu món, không gửi image_path, không đụng bucket', async () => {
    const t = setup();
    await t.run({ kind: 'keep' });
    expect(t.log).toEqual(['save']);
    expect(t.saved[0].values).toEqual({ name: 'Xôi gà' });
  });

  it('ảnh mới: tải file → lưu món với đường dẫn mới → xóa file cũ', async () => {
    const t = setup();
    expect(await t.run(NEW)).toBe(PID);
    expect(t.log.map((l) => l.split(' ')[0])).toEqual(['upload', 'save', 'remove']);
    const path = t.log[0].slice('upload '.length);
    expect(path).toMatch(PATH);
    expect(path).not.toBe(OLD);
    expect(t.saved[0].values).toEqual({ name: 'Xôi gà', image_path: path });
    expect(t.log[2]).toBe(`remove ${OLD}`);
  });

  it('ảnh JPEG (iPhone) ⇒ đường dẫn đuôi .jpg', async () => {
    const t = setup();
    await t.run({ kind: 'new', blob: new Blob(['x'], { type: 'image/jpeg' }), url: 'blob:2' });
    expect(t.log[0]).toMatch(new RegExp(`^upload products/${PID}/[0-9a-f-]{36}\\.jpg$`));
  });

  it('ảnh loại khác (PNG) ⇒ ImageUploadError, không tải, không lưu', async () => {
    const t = setup();
    await expect(t.run({ kind: 'new', blob: new Blob(['x'], { type: 'image/png' }), url: 'blob:3' })).rejects.toBeInstanceOf(ImageUploadError);
    expect(t.log).toEqual([]);
  });

  it('ảnh mới cho món chưa có ảnh ⇒ không xóa gì', async () => {
    const t = setup();
    await t.run(NEW, PID, null);
    expect(t.log.map((l) => l.split(' ')[0])).toEqual(['upload', 'save']);
  });

  it('món mới: tạo id trước để đường dẫn ảnh khớp món', async () => {
    const t = setup();
    expect(await t.run(NEW, null, null)).toBe(PID);
    expect(t.saved[0]).toEqual({ id: null, values: { name: 'Xôi gà', id: PID, image_path: expect.stringMatching(PATH) } });
  });

  it('tải lỗi ⇒ không lưu món, báo lỗi tải ảnh', async () => {
    const t = setup({ uploadFails: true });
    await expect(t.run(NEW)).rejects.toBeInstanceOf(ImageUploadError);
    expect(t.log.map((l) => l.split(' ')[0])).toEqual(['upload']);
  });

  it('lưu món lỗi sau khi đã tải ⇒ xóa file vừa tải, giữ file cũ, ném lỗi lưu', async () => {
    const t = setup({ saveFails: true });
    await expect(t.run(NEW)).rejects.toThrow('Tên này đã có');
    const path = t.log[0].slice('upload '.length);
    expect(t.log).toEqual([`upload ${path}`, 'save', `remove ${path}`]);
  });

  it('gỡ ảnh ⇒ lưu image_path = null rồi xóa file cũ', async () => {
    const t = setup();
    await t.run({ kind: 'remove' });
    expect(t.saved[0].values).toEqual({ name: 'Xôi gà', image_path: null });
    expect(t.log).toEqual(['save', `remove ${OLD}`]);
  });

  it('xóa file cũ lỗi ⇒ món vẫn coi là đã lưu', async () => {
    const t = setup({ removeFails: true });
    await expect(t.run(NEW)).resolves.toBe(PID);
    await expect(t.run({ kind: 'remove' })).resolves.toBe(PID);
  });
});
