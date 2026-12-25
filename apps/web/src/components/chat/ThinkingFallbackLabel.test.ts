import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";
import { observeThinkingLabel, shouldRotateThinkingLabel } from "./ThinkingFallbackLabel";

function start(matches = false) {
  const preference = Object.assign(new EventTarget(), { matches }) as MediaQueryList;
  const update = vi.fn();
  const stop = observeThinkingLabel(preference, update);
  return { update, stop, preference };
}

describe("default thinking label", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("only rotates the live Chinese fallback, never provider stages or previews", () => {
    expect(shouldRotateThinkingLabel(true, "zh-CN", null)).toBe(true);
    expect(shouldRotateThinkingLabel(true, "zh-CN", "正在连接模型")).toBe(false);
    expect(shouldRotateThinkingLabel(true, "zh-CN", "预览内容")).toBe(false);
    expect(shouldRotateThinkingLabel(true, "en", null)).toBe(false);
    expect(shouldRotateThinkingLabel(false, "zh-CN", null)).toBe(false);
  });

  it("fades for 160 ms and swaps at ten-second intervals", () => {
    const { update, stop } = start();
    expect(update).toHaveBeenLastCalledWith({ phrase: null, fading: false });
    vi.advanceTimersByTime(9840);
    expect(update).toHaveBeenLastCalledWith({ phrase: null, fading: true });
    vi.advanceTimersByTime(160);
    expect(update).toHaveBeenLastCalledWith({ phrase: "顺着星光看", fading: false });
    vi.advanceTimersByTime(10_000);
    expect(update).toHaveBeenLastCalledWith({ phrase: "把这句话转一转", fading: false });
    stop();
  });

  it("stops at the last phrase", () => {
    const { update, stop } = start();
    vi.advanceTimersByTime(100_000);
    expect(update).toHaveBeenLastCalledWith({ phrase: "慢慢掂量", fading: false });
    expect(vi.getTimerCount()).toBe(0);
    stop();
  });

  it("keeps the default with reduced motion", () => {
    const { update, stop } = start(true);
    vi.advanceTimersByTime(60_000);
    expect(update.mock.calls).toEqual([[{ phrase: null, fading: false }]]);
    expect(vi.getTimerCount()).toBe(0);
    stop();
  });

  it("clears a pending swap and removes the listener when the label unmounts", () => {
    const { update, stop, preference } = start();
    vi.advanceTimersByTime(9900);
    stop();
    expect(vi.getTimerCount()).toBe(0);
    preference.dispatchEvent(new Event("change"));
    vi.advanceTimersByTime(60_000);
    expect(update).toHaveBeenCalledTimes(2);
  });
});
