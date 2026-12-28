import { useEffect, useState, type RefObject } from "react";

/**
 * Makes a box that scrolls reachable with the keyboard, and only while its
 * content does not fit: otherwise every short code sample would be a useless
 * tab stop. Spread the result on the element and give it an `aria-label`.
 */
export function useScrollRegion(ref: RefObject<HTMLElement | null>) {
  const [scrolls, setScrolls] = useState(false);

  useEffect(() => {
    const box = ref.current;
    if (!box || typeof ResizeObserver === "undefined") return;
    const measure = () =>
      setScrolls(
        box.scrollWidth > box.clientWidth || box.scrollHeight > box.clientHeight
      );
    const observer = new ResizeObserver(measure);
    observer.observe(box);
    for (const child of box.children) observer.observe(child);
    return () => observer.disconnect();
  }, [ref]);

  return scrolls ? ({ role: "group", tabIndex: 0 } as const) : {};
}
