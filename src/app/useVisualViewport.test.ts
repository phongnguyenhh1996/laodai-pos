// @vitest-environment jsdom
import { act, renderHook } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { useVisualViewport } from './useVisualViewport';

/** `visualViewport` giả: đổi cỡ rồi phát `resize` như trình duyệt khi bàn phím ảo mở / đóng. */
function fakeViewport(width: number, height: number) {
  const vv = Object.assign(new EventTarget(), { width, height, offsetTop: 0 });
  Object.defineProperty(window, 'visualViewport', { value: vv, configurable: true });
  return {
    resize(w: number, h: number, top = 0) {
      act(() => {
        Object.assign(vv, { width: w, height: h, offsetTop: top });
        vv.dispatchEvent(new Event('resize'));
      });
    },
  };
}

afterEach(() => {
  Object.defineProperty(window, 'visualViewport', { value: undefined, configurable: true });
});

describe('useVisualViewport', () => {
  it('không có visualViewport (jsdom, WebView cũ) ⇒ null', () => {
    const { result } = renderHook(() => useVisualViewport(true));
    expect(result.current).toBeNull();
  });

  it('tắt ⇒ null, không đo', () => {
    fakeViewport(1280, 800);
    const { result } = renderHook(() => useVisualViewport(false));
    expect(result.current).toBeNull();
  });

  it('co hẳn so với lúc cao nhất ⇒ bàn phím mở; giãn lại ⇒ đóng', () => {
    const vv = fakeViewport(1280, 800);
    const { result } = renderHook(() => useVisualViewport(true));
    expect(result.current).toEqual({ top: 0, height: 800, keyboard: false });
    vv.resize(1280, 470);
    expect(result.current).toEqual({ top: 0, height: 470, keyboard: true });
    vv.resize(1280, 800);
    expect(result.current?.keyboard).toBe(false);
  });

  it('thanh địa chỉ ẩn / hiện (co ít) không tính là bàn phím; mép trên theo offsetTop', () => {
    const vv = fakeViewport(390, 844);
    const { result } = renderHook(() => useVisualViewport(true));
    vv.resize(390, 784, 30);
    expect(result.current).toEqual({ top: 30, height: 784, keyboard: false });
  });

  it('xoay máy (đổi bề rộng) ⇒ đo lại chiều cao gốc, không nhầm là bàn phím', () => {
    const vv = fakeViewport(800, 1280);
    const { result } = renderHook(() => useVisualViewport(true));
    vv.resize(1280, 800);
    expect(result.current?.keyboard).toBe(false);
    vv.resize(1280, 470);
    expect(result.current?.keyboard).toBe(true);
  });
});
