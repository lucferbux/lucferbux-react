import type { ReactNode } from "react";

/** `inline code` in a block whose text is not run through Markdown. */
export function inline(text: string): ReactNode {
  return text
    .split(/(`[^`]+`)/)
    .map((part, i) =>
      part.startsWith("`") && part.endsWith("`") && part.length > 1 ? (
        <code key={i}>{part.slice(1, -1)}</code>
      ) : (
        part
      )
    );
}
