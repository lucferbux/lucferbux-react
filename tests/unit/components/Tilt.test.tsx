import { fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import Tilt from "@/components/animations/Tilt";

function renderTilt() {
  render(<Tilt>card</Tilt>);
  const node = screen.getByText("card");
  vi.spyOn(node, "getBoundingClientRect").mockReturnValue(
    new DOMRect(0, 0, 100, 100)
  );
  return node;
}

/** jsdom's PointerEvent support varies, so build the event by hand. */
function move(node: Element, x: number, y: number, pointerType = "mouse") {
  const event = new MouseEvent("pointermove", {
    bubbles: true,
    clientX: x,
    clientY: y,
  });
  Object.defineProperty(event, "pointerType", { value: pointerType });
  fireEvent(node, event);
}

describe("Tilt", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("tips by at most five degrees at a corner, and settles on leave", () => {
    const node = renderTilt();
    move(node, 100, 0);
    expect(node.style.transform).toContain("rotateX(-5deg) rotateY(-5deg)");
    fireEvent.pointerOut(node, { relatedTarget: document.body });
    expect(node.style.transform).toContain("rotateX(0deg) rotateY(0deg)");
  });

  it("ignores touch and reduced motion", () => {
    const node = renderTilt();
    move(node, 100, 0, "touch");
    expect(node.style.transform).toContain("rotateX(0deg)");

    vi.stubGlobal("matchMedia", () => ({ matches: true }));
    move(node, 100, 0);
    expect(node.style.transform).toContain("rotateX(0deg)");
  });
});
