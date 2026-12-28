import { useTypewriter } from "../../hooks/useTypewriter";

interface TypewriterProps {
  phrases: readonly string[];
}

/**
 * The hero's typed role. The animated text is hidden from assistive
 * technology, which would otherwise read a heading that changes on every key
 * press; it gets the first phrase instead.
 */
export default function Typewriter({ phrases }: TypewriterProps) {
  const text = useTypewriter(phrases);

  return (
    <div className="Typewriter">
      <span className="sr-only">{phrases[0]}</span>
      <span aria-hidden="true">
        <span className="Typewriter__wrapper">{text}</span>
        <span className="Typewriter__cursor">|</span>
      </span>
    </div>
  );
}
