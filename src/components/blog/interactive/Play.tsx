import { Fragment, useEffect, useMemo, useRef, useState } from "react";
import { cx } from "../../../utils/cx";
import { useTranslation } from "../../../i18n/LanguageContext";
import { inline } from "./inline";
import { parsePlay } from "./parsePlay";
import { layout, route } from "./playLayout";
import Player from "./Player";
import { useWidth } from "./useWidth";

/** Long enough to read the step aloud, and never a blink. */
const readingTime = (text: string) =>
  Math.max(2400, text.split(/\s+/).length * 290);

/**
 * A diagram that is played: a message travels from node to node while the text
 * says what is happening. It waits for the reader; nothing moves on its own.
 */
export default function Play({
  source,
  caption,
}: {
  source: string;
  caption?: string;
}) {
  const { m } = useTranslation();
  const { rows, steps } = useMemo(() => parsePlay(source), [source]);
  const stage = useRef<HTMLDivElement>(null);
  const width = useWidth(stage, 700);
  const [index, setIndex] = useState(0);
  const [playing, setPlaying] = useState(false);

  const step = steps[index];
  const last = steps.length - 1;

  useEffect(() => {
    if (!playing) return;
    const id = window.setTimeout(() => {
      if (index + 1 >= last) setPlaying(false);
      setIndex(Math.min(index + 1, last));
    }, readingTime(steps[index].text));
    return () => window.clearTimeout(id);
  }, [playing, index, last, steps]);

  const hasStates = steps.some((s) => s.changed.length > 0);
  const { boxes, height } = layout(rows, width, hasStates ? 84 : 56);

  const pairs = new Map<string, [string, string]>();
  for (const s of steps) {
    for (const to of s.to) {
      const pair = [s.from, to].sort() as [string, string];
      pairs.set(pair.join("→"), pair);
    }
  }
  const active = new Set([step.from, ...step.to]);

  return (
    <figure className="diagram-blog ix" data-play={index}>
      <div
        ref={stage}
        className="ix-stage"
        style={{ height }}
        role="img"
        aria-label={caption ?? m.blog.diagram}
      >
        <svg width={width} height={height} aria-hidden="true">
          {[...pairs].map(([key, [a, b]]) => (
            <path
              key={key}
              className="ix-edge"
              d={route(boxes[a], boxes[b]).d}
            />
          ))}
          {step.to.map((to) => (
            <path
              key={`${index}-${to}`}
              className="ix-edge-active"
              pathLength={1}
              d={route(boxes[step.from], boxes[to]).d}
            />
          ))}
        </svg>
        {rows.flat().map((node) => {
          const { x, y, w, h } = boxes[node];
          return (
            <div
              key={node}
              className={cx(
                "ix-node",
                active.has(node) && "is-active",
                step.changed.includes(node) && "is-changed"
              )}
              style={{ left: x, top: y, width: w, height: h }}
            >
              <strong>{node}</strong>
              {step.states[node] && (
                <span key={step.states[node]}>{step.states[node]}</span>
              )}
            </div>
          );
        })}
        {step.to.map((to) => {
          const path = route(boxes[step.from], boxes[to]);
          return (
            <Fragment key={`${index}-${to}`}>
              <i
                className="ix-packet"
                style={{ offsetPath: `path("${path.d}")` }}
              />
              {step.label && (
                <span
                  className="ix-label"
                  style={{
                    left: Math.min(Math.max(path.x, 70), width - 70),
                    top: path.y,
                  }}
                >
                  {step.label}
                </span>
              )}
            </Fragment>
          );
        })}
      </div>
      {/* Every step is laid out at once, so the page does not jump. */}
      <div className="ix-texts" aria-live="polite">
        {steps.map((s, i) => (
          <p key={i} aria-hidden={i !== index} data-current={i === index}>
            <b>{i + 1}</b>
            <span>{inline(s.text)}</span>
          </p>
        ))}
      </div>
      <Player
        index={index}
        count={steps.length}
        playing={playing}
        onIndex={setIndex}
        onPlaying={setPlaying}
      />
      {caption && <figcaption>{caption}</figcaption>}
    </figure>
  );
}
