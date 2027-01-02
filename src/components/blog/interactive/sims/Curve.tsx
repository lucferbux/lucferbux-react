import { useRef } from "react";
import { useWidth } from "../useWidth";

interface CurveProps {
  /** Values from 0 to 1, evenly spaced. */
  lines: { values: number[]; colour: string; dashed?: boolean }[];
  /** Where the reader is, from 0 to 1 along the axis. */
  at: number;
  /** A second mark, drawn as a dashed vertical line. */
  mark?: { at: number; label: string };
  from: string;
  to: string;
  label: string;
}

const H = 200;

/** A small line chart, from 0 to 100%. */
export default function Curve({
  lines,
  at,
  mark,
  from,
  to,
  label,
}: CurveProps) {
  // Drawn at its real size, so the text is as readable on a phone.
  const box = useRef<HTMLDivElement>(null);
  const width = useWidth(box, 640);
  const x = (share: number) => 44 + share * (width - 54);
  const y = (value: number) => 12 + (1 - value) * (H - 24);
  // The label goes on whichever side of its line has room for it.
  const left = mark !== undefined && x(mark.at) + mark.label.length * 7 > width;
  return (
    <div ref={box}>
      <svg
        className="ix-chart"
        viewBox={`0 0 ${width} ${H + 24}`}
        role="img"
        aria-label={label}
      >
        {[0, 0.5, 1].map((v) => (
          <g key={v}>
            <line
              x1={x(0)}
              x2={x(1)}
              y1={y(v)}
              y2={y(v)}
              stroke="var(--blog-border)"
            />
            <text x={36} y={y(v) + 4} textAnchor="end">
              {v * 100}%
            </text>
          </g>
        ))}
        {mark && (
          <>
            <line
              x1={x(mark.at)}
              x2={x(mark.at)}
              y1={y(1)}
              y2={y(0)}
              stroke="var(--ix-good)"
              strokeWidth={2}
              strokeDasharray="5 5"
            />
            <text
              x={x(mark.at) + (left ? -8 : 8)}
              y={y(0.06)}
              textAnchor={left ? "end" : "start"}
            >
              {mark.label}
            </text>
          </>
        )}
        {lines.map((line) => (
          <g key={line.colour}>
            <polyline
              fill="none"
              stroke={line.colour}
              strokeWidth={3}
              strokeLinejoin="round"
              strokeDasharray={line.dashed ? "7 6" : undefined}
              points={line.values
                .map((v, i) => `${x(i / (line.values.length - 1))},${y(v)}`)
                .join(" ")}
            />
            <circle
              cx={x(at)}
              cy={y(line.values[Math.round(at * (line.values.length - 1))])}
              r={6}
              fill={line.colour}
            />
          </g>
        ))}
        <text x={x(0)} y={H + 18}>
          {from}
        </text>
        <text x={x(1)} y={H + 18} textAnchor="end">
          {to}
        </text>
      </svg>
    </div>
  );
}
