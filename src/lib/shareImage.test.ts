import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const cap = vi.hoisted(() => ({ native: false, plugins: new Set<string>() }));
const fs = vi.hoisted(() => ({ writeFile: vi.fn() }));
const share = vi.hoisted(() => ({ share: vi.fn() }));

vi.mock('@capacitor/core', () => ({
  Capacitor: {
    isNativePlatform: () => cap.native,
    isPluginAvailable: (n: string) => cap.plugins.has(n),
  },
}));
vi.mock('@capacitor/filesystem', () => ({ Directory: { Cache: 'CACHE' }, Filesystem: fs }));
vi.mock('@capacitor/share', () => ({ Share: share }));

import { isShareCanceled, shareImage, shareMode } from './shareImage';

const png = () => new Blob([new Uint8Array([0x89, 0x50, 0x4e, 0x47])], { type: 'image/png' });
const clipboard = { writeText: vi.fn() };

function setNavigator(n: Partial<Navigator>) {
  vi.stubGlobal('navigator', { clipboard, ...n });
}

beforeEach(() => {
  vi.resetAllMocks();
  clipboard.writeText.mockResolvedValue(undefined);
  cap.native = false;
  cap.plugins = new Set();
  setNavigator({});
});
afterEach(() => vi.unstubAllGlobals());

describe('shareMode', () => {
  it('app Android có plugin Share + Filesystem ⇒ native, kể cả WebView không có Web Share API', () => {
    cap.native = true;
    cap.plugins = new Set(['Share', 'Filesystem']);
    expect(shareMode()).toBe('native');
  });

  it('APK cũ chưa có plugin Share ⇒ none (WebView không gửi được, không giả vờ web)', () => {
    cap.native = true;
    cap.plugins = new Set(['LaodaiPrinter']);
    setNavigator({ share: vi.fn(), canShare: vi.fn() });
    expect(shareMode()).toBe('none');
  });

  it('Chrome có Web Share ⇒ web; máy tính không có ⇒ none', () => {
    setNavigator({ share: vi.fn(), canShare: vi.fn() });
    expect(shareMode()).toBe('web');
    setNavigator({});
    expect(shareMode()).toBe('none');
  });
});

describe('shareImage', () => {
  it('native: ghi PNG vào cache, mở bảng chia sẻ Android với file + tin, chép tin trước', async () => {
    cap.native = true;
    cap.plugins = new Set(['Share', 'Filesystem']);
    fs.writeFile.mockResolvedValue({ uri: 'file:///data/cache/bill-no-dung.png' });
    share.share.mockResolvedValue({});
    await expect(shareImage({ blob: png(), name: 'bill-no-dung.png', text: 'Gửi Dũng', title: 'Bill nợ · Dũng' })).resolves.toBe(true);
    expect(fs.writeFile).toHaveBeenCalledWith({ path: 'bill-no-dung.png', data: btoa('\x89PNG'), directory: 'CACHE' });
    expect(share.share).toHaveBeenCalledWith({ files: ['file:///data/cache/bill-no-dung.png'], text: 'Gửi Dũng', dialogTitle: 'Bill nợ · Dũng' });
    expect(clipboard.writeText).toHaveBeenCalledWith('Gửi Dũng');
  });

  it('web: navigator.share với file PNG + tin', async () => {
    const webShare = vi.fn().mockResolvedValue(undefined);
    setNavigator({ share: webShare, canShare: () => true });
    await expect(shareImage({ blob: png(), name: 'a.png', text: 'tin' })).resolves.toBe(true);
    const arg = webShare.mock.calls[0][0] as ShareData;
    expect(arg.text).toBe('tin');
    expect(arg.files?.[0]).toMatchObject({ name: 'a.png', type: 'image/png' });
    expect(clipboard.writeText).toHaveBeenCalledWith('tin');
  });

  it('web không nhận file ⇒ false, không mở bảng chia sẻ', async () => {
    const webShare = vi.fn();
    setNavigator({ share: webShare, canShare: () => false });
    await expect(shareImage({ blob: png(), name: 'a.png', text: 'tin' })).resolves.toBe(false);
    expect(webShare).not.toHaveBeenCalled();
  });

  it('none ⇒ false', async () => {
    await expect(shareImage({ blob: png(), name: 'a.png', text: 'tin' })).resolves.toBe(false);
  });
});

describe('isShareCanceled', () => {
  it('hủy trên Android ("Share canceled") và trên web (AbortError) ⇒ true; lỗi khác ⇒ false', () => {
    expect(isShareCanceled(new Error('Share canceled'))).toBe(true);
    expect(isShareCanceled(new DOMException('x', 'AbortError'))).toBe(true);
    expect(isShareCanceled(new Error('only file urls are supported'))).toBe(false);
    expect(isShareCanceled(new DOMException('x', 'NotAllowedError'))).toBe(false);
  });
});
