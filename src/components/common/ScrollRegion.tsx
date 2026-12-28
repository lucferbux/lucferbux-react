import { useRef, type CSSProperties, type ReactNode } from "react";
import { useScrollRegion } from "../../hooks/useScrollRegion";

interface ScrollRegionProps {
  /** What a screen reader calls it when it takes focus. */
  label: string;
  className?: string;
  style?: CSSProperties;
  children: ReactNode;
}

/** A box with its own scroll, usable without a mouse. */
export default function ScrollRegion({
  label,
  className,
  style,
  children,
}: ScrollRegionProps) {
  const box = useRef<HTMLDivElement>(null);
  const region = useScrollRegion(box);

  return (
    <div
      ref={box}
      className={className}
      style={style}
      {...region}
      aria-label={region.role && label}
    >
      {children}
    </div>
  );
}
