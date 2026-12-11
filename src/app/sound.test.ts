import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

class FakeAudio {
  static all: FakeAudio[] = [];
  plays = 0;
  paused = false;
  currentTime = 0;
  preload = '';
  private ended = new Set<() => void>();
  constructor(readonly src: string) {
    FakeAudio.all.push(this);
  }
  play() {
    this.plays += 1;
    return Promise.resolve();
  }
  pause() {
    this.paused = true;
  }
  addEventListener(_: 'ended', fn: () => void) {
    this.ended.add(fn);
  }
  removeEventListener(_: 'ended', fn: () => void) {
    this.ended.delete(fn);
  }
  end() {
    for (const fn of [...this.ended]) fn();
  }
}

beforeEach(() => {
  vi.resetModules();
  FakeAudio.all = [];
  vi.stubGlobal('Audio', FakeAudio);
});
afterEach(() => vi.unstubAllGlobals());

describe('âm báo phát lặp', () => {
  it('phát đủ số lần, lần sau chờ lần trước hết', async () => {
    const { playSoundTimes } = await import('./sound');
    let done = false;
    const p = playSoundTimes('created', 3).then(() => (done = true));
    const a = FakeAudio.all[0];
    expect(a.src).toBe('/sounds/order-created.mp3');
    expect(a.plays).toBe(1);
    a.end();
    expect(a.plays).toBe(2);
    a.end();
    expect(a.plays).toBe(3);
    await Promise.resolve();
    expect(done).toBe(false);
    a.end();
    await p;
    expect(a.plays).toBe(3);
  });

  it('stopSound ⇒ dừng ngay, không phát nốt', async () => {
    const { playSoundTimes, stopSound } = await import('./sound');
    const p = playSoundTimes('created', 3);
    const a = FakeAudio.all[0];
    stopSound();
    await p;
    expect(a.paused).toBe(true);
    a.end();
    expect(a.plays).toBe(1);
  });

  it('trình duyệt chặn phát ⇒ xong ngay, không lỗi', async () => {
    FakeAudio.prototype.play = () => Promise.reject(new Error('NotAllowedError'));
    const { playSoundTimes } = await import('./sound');
    await expect(playSoundTimes('created', 3)).resolves.toBeUndefined();
  });
});
