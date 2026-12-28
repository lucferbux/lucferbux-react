import type { PointerEvent, ReactNode } from "react";

const MAX_DEGREES = 5;
const REST = "perspective(1000px) rotateX(0deg) rotateY(0deg)";

interface TiltProps {
  children: ReactNode;
}

/** Tips its content away from the pointer, and settles back when it leaves. */
export default function Tilt({ children }: TiltProps) {
  const handleMove = (event: PointerEvent<HTMLDivElement>) => {
    // A finger is scrolling, not hovering.
    if (event.pointerType === "touch") return;
    if (window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) return;

    const node = event.currentTarget;
    const box = node.getBoundingClientRect();
    if (box.width === 0 || box.height === 0) return;

    // -1 at the left/top edge, 1 at the right/bottom one.
    const clamp = (value: number) => Math.min(Math.max(value, -1), 1);
    const x = clamp(((event.clientX - box.left) / box.width) * 2 - 1);
    const y = clamp(((event.clientY - box.top) / box.height) * 2 - 1);
    node.style.transform = `perspective(1000px) rotateX(${y * MAX_DEGREES}deg) rotateY(${-x * MAX_DEGREES}deg)`;
  };

  const handleLeave = (event: PointerEvent<HTMLDivElement>) => {
    event.currentTarget.style.transform = REST;
  };

  return (
    <div
      onPointerMove={handleMove}
      onPointerLeave={handleLeave}
      className="[transition:transform_400ms_cubic-bezier(.03,.98,.52,.99)]"
      style={{ transform: REST }}
    >
      {children}
    </div>
  );
}
