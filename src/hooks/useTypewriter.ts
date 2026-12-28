import { useEffect, useState } from "react";
import { useMediaQuery } from "./useMediaQuery";

const PAUSE_MS = 1500;

/** Uneven key presses read as typing; a fixed interval reads as a ticker. */
const typeDelay = () => 120 + Math.random() * 40;
const deleteDelay = () => 40 + Math.random() * 40;

/**
 * Types each phrase, holds it, deletes it and moves to the next, forever.
 *
 * Visitors who ask for reduced motion get the first phrase, whole and still.
 */
export function useTypewriter(phrases: readonly string[]): string {
  const reducedMotion = useMediaQuery("(prefers-reduced-motion: reduce)");
  const [text, setText] = useState("");

  useEffect(() => {
    if (reducedMotion || phrases.length === 0) return;

    let phrase = 0;
    let length = 0;
    let deleting = false;
    let timer: ReturnType<typeof setTimeout>;

    const step = () => {
      // By code point, so an emoji is never cut in half.
      const characters = Array.from(phrases[phrase]);
      length += deleting ? -1 : 1;
      setText(characters.slice(0, length).join(""));

      if (!deleting && length >= characters.length) {
        deleting = true;
        timer = setTimeout(step, PAUSE_MS);
      } else if (deleting && length <= 0) {
        deleting = false;
        phrase = (phrase + 1) % phrases.length;
        timer = setTimeout(step, typeDelay());
      } else {
        timer = setTimeout(step, deleting ? deleteDelay() : typeDelay());
      }
    };

    timer = setTimeout(step, typeDelay());
    return () => clearTimeout(timer);
  }, [phrases, reducedMotion]);

  return reducedMotion ? (phrases[0] ?? "") : text;
}
