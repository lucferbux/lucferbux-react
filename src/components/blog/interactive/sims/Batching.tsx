import { useState } from "react";
import { Slider, Stats, Verdict } from "../controls";
import Player from "../Player";
import { useTicker } from "../useTicker";
import { LENGTHS, schedule } from "./models";
import { useLocaleText } from "./useLocaleText";

const TEXT = {
  en: {
    slots: "Requests the GPU can hold at once",
    static: "Static batching: the batch leaves when the slowest one ends",
    continuous: "Continuous batching: a free slot is filled on the next step",
    staticUse: "Slots in use, static",
    continuousUse: "Slots in use, continuous",
    steps: (n: number) => `${n} steps`,
    verdict: (a: number, b: number) =>
      `The same ${LENGTHS.length} requests take ${a} steps one way and ${b} the other. The striped cells are GPU time that was paid for and produced nothing.`,
  },
  es: {
    slots: "Peticiones que caben a la vez en la GPU",
    static: "Lote fijo: el lote sale cuando acaba la petición más lenta",
    continuous: "Lote continuo: el hueco libre se llena en el paso siguiente",
    staticUse: "Huecos en uso, lote fijo",
    continuousUse: "Huecos en uso, lote continuo",
    steps: (n: number) => `${n} pasos`,
    verdict: (a: number, b: number) =>
      `Las mismas ${LENGTHS.length} peticiones tardan ${a} pasos de una forma y ${b} de la otra. Las celdas rayadas son tiempo de GPU pagado que no ha producido nada.`,
  },
};

export default function Batching() {
  const { t, locale } = useLocaleText(TEXT);
  const [slots, setSlots] = useState(4);
  const fixed = schedule(slots, false);
  const flowing = schedule(slots, true);
  const count = fixed.steps;
  const [at, setAt] = useState(0);
  const [playing, setPlaying] = useState(false);
  const step = Math.min(at, count - 1);

  useTicker(playing, 280, () => {
    if (step + 1 >= count - 1) setPlaying(false);
    setAt(Math.min(step + 1, count - 1));
  });

  const percent = (n: number) =>
    n.toLocaleString(locale, { style: "percent", maximumFractionDigits: 0 });

  const grid = (plan: typeof fixed) => (
    <div
      className="ix-grid"
      style={{ gridTemplateColumns: `repeat(${count}, minmax(0, 1fr))` }}
      aria-hidden="true"
    >
      {plan.grid.flatMap((row, slot) =>
        Array.from({ length: count }, (_, i) => {
          const request = row[i];
          const seen = i <= step;
          return (
            <i
              key={`${slot}-${i}`}
              data-idle={seen && i < plan.steps && request === null}
              style={
                seen && request !== null && request !== undefined
                  ? { background: `var(--ix-${(request % 8) + 1})` }
                  : undefined
              }
            />
          );
        })
      )}
    </div>
  );

  return (
    <>
      <div className="ix-controls">
        <Slider
          label={t.slots}
          value={slots}
          min={2}
          max={6}
          onChange={setSlots}
        />
      </div>
      <p className="ix-grid-label">
        {t.static} · {t.steps(fixed.steps)}
      </p>
      {grid(fixed)}
      <p className="ix-grid-label">
        {t.continuous} · {t.steps(flowing.steps)}
      </p>
      {grid(flowing)}
      <Player
        index={step}
        count={count}
        playing={playing}
        onIndex={setAt}
        onPlaying={setPlaying}
      />
      <Stats
        items={[
          { label: t.staticUse, value: percent(fixed.use), tone: "bad" },
          {
            label: t.continuousUse,
            value: percent(flowing.use),
            tone: "good",
          },
        ]}
      />
      <Verdict>{t.verdict(fixed.steps, flowing.steps)}</Verdict>
    </>
  );
}
