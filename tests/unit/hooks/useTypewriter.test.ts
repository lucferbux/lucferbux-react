import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useTypewriter } from "@/hooks/useTypewriter";

const PHRASES = ["ab", "cd"];

const stubReducedMotion = (matches: boolean) =>
  vi.stubGlobal("matchMedia", () => ({
    matches,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  }));

describe("useTypewriter", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    // Fixed delays: 120 ms to type, 40 ms to delete.
    vi.spyOn(Math, "random").mockReturnValue(0);
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });
  const advance = (ms: number) => act(() => vi.advanceTimersByTime(ms));

  it("types a phrase, holds it, deletes it and moves to the next", () => {
    const { result } = renderHook(() => useTypewriter(PHRASES));
    expect(result.current).toBe("");
    advance(120);
    expect(result.current).toBe("a");
    advance(120);
    expect(result.current).toBe("ab");
    advance(1499);
    expect(result.current).toBe("ab");
    advance(1);
    expect(result.current).toBe("a");
    advance(40);
    expect(result.current).toBe("");
    advance(120);
    expect(result.current).toBe("c");
  });

  it("wraps around to the first phrase", () => {
    const { result } = renderHook(() => useTypewriter(["a"]));
    advance(120 + 1500 + 120);
    expect(result.current).toBe("a");
  });

  it("shows the whole first phrase, without timers, under reduced motion", () => {
    stubReducedMotion(true);
    const { result } = renderHook(() => useTypewriter(PHRASES));
    expect(result.current).toBe("ab");
    expect(vi.getTimerCount()).toBe(0);
  });

  it("stops when it unmounts", () => {
    const { unmount } = renderHook(() => useTypewriter(PHRASES));
    unmount();
    expect(vi.getTimerCount()).toBe(0);
  });
});
