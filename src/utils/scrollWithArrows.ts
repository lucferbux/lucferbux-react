import type { KeyboardEvent } from "react";

const STEP = 60;

/**
 * Up and Down scroll `box` instead of the page, until it reaches its end; from
 * there they scroll the page as usual.
 */
export function scrollWithArrows(
  event: KeyboardEvent,
  box: HTMLElement | null
): void {
  if (!box || (event.key !== "ArrowDown" && event.key !== "ArrowUp")) return;
  const before = box.scrollTop;
  box.scrollTop += event.key === "ArrowDown" ? STEP : -STEP;
  if (box.scrollTop !== before) event.preventDefault();
}
