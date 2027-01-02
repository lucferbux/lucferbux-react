import { useState } from "react";
import { Slider, Stats, Verdict } from "../controls";
import Curve from "./Curve";
import { chain, stepWithCheck } from "./models";
import { useLocaleText } from "./useLocaleText";

const MAX_STEPS = 50;

const TEXT = {
  en: {
    step: "Each step goes right",
    steps: "Steps in the task",
    check: "Mistakes that a check catches",
    alone: "Whole task, no checks",
    checked: "Whole task, with checks",
    chart: "Chance of finishing the task, by number of steps",
    from: "1 step",
    to: `${MAX_STEPS} steps`,
    verdict: (one: string, steps: number, all: string, better: string) =>
      `${one} per step sounds good. Over ${steps} steps it is ${all}. A check after each step, with one retry, takes it to ${better}, and the model is the same.`,
  },
  es: {
    step: "Cada paso sale bien",
    steps: "Pasos de la tarea",
    check: "Errores que caza una comprobación",
    alone: "Tarea entera, sin comprobar",
    checked: "Tarea entera, comprobando",
    chart: "Probabilidad de acabar la tarea según el número de pasos",
    from: "1 paso",
    to: `${MAX_STEPS} pasos`,
    verdict: (one: string, steps: number, all: string, better: string) =>
      `Un ${one} por paso suena bien. En ${steps} pasos se queda en un ${all}. Con una comprobación tras cada paso y un reintento sube al ${better}, y el modelo es el mismo.`,
  },
};

export default function Reliability() {
  const { t, locale } = useLocaleText(TEXT);
  const [step, setStep] = useState(95);
  const [steps, setSteps] = useState(20);
  const [caught, setCaught] = useState(80);
  const p = step / 100;
  const better = stepWithCheck(p, caught / 100);
  const percent = (n: number) =>
    n.toLocaleString(locale, { style: "percent", maximumFractionDigits: 1 });
  const values = (q: number) =>
    Array.from({ length: MAX_STEPS }, (_, i) => chain(q, i + 1));

  return (
    <>
      <div className="ix-controls">
        <Slider
          label={t.step}
          value={step}
          display={percent(p)}
          min={80}
          max={99.5}
          step={0.5}
          onChange={setStep}
        />
        <Slider
          label={t.steps}
          value={steps}
          min={1}
          max={MAX_STEPS}
          onChange={setSteps}
        />
        <Slider
          label={t.check}
          value={caught}
          display={percent(caught / 100)}
          min={0}
          max={100}
          step={5}
          onChange={setCaught}
        />
      </div>
      <Curve
        label={t.chart}
        lines={[
          { colour: "var(--ix-4)", values: values(p) },
          { colour: "var(--ix-2)", values: values(better), dashed: true },
        ]}
        at={(steps - 1) / (MAX_STEPS - 1)}
        from={t.from}
        to={t.to}
      />
      <Stats
        items={[
          { label: t.alone, value: percent(chain(p, steps)), tone: "bad" },
          {
            label: t.checked,
            value: percent(chain(better, steps)),
            tone: "good",
          },
        ]}
      />
      <Verdict>
        {t.verdict(
          percent(p),
          steps,
          percent(chain(p, steps)),
          percent(chain(better, steps))
        )}
      </Verdict>
    </>
  );
}
