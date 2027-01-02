import { useState } from "react";
import { Slider, Stats, Verdict } from "../controls";
import Curve from "./Curve";
import { bestInterval, goodput, jobMtbf } from "./models";
import { useLocaleText } from "./useLocaleText";

const GPU_MTBF_HOURS = 50_000;
const RESTART_MIN = 15;
const MIN = 5;
const MAX = 480;
const POINTS = 96;

/** The axis is logarithmic: 5 minutes and 8 hours on the same slider. */
const toMinutes = (share: number) => MIN * (MAX / MIN) ** share;
const toShare = (minutes: number) =>
  Math.log(minutes / MIN) / Math.log(MAX / MIN);

const TEXT = {
  en: {
    gpus: "GPUs in the job",
    save: "Time to save a checkpoint",
    every: "Save every",
    mtbf: "A failure every",
    best: "Best interval",
    goodput: "Useful training time",
    lost: "GPU-hours lost per day",
    chart: "Useful time for each interval between checkpoints",
    close:
      "You are near the best point: saving costs about as much as what you redo after a failure.",
    often: "Too often: the job spends its time saving.",
    rarely: "Too rarely: every failure throws away hours of work.",
  },
  es: {
    gpus: "GPU en el job",
    save: "Lo que tarda un checkpoint",
    every: "Guardar cada",
    mtbf: "Un fallo cada",
    best: "Mejor intervalo",
    goodput: "Tiempo útil de entrenamiento",
    lost: "Horas de GPU perdidas al día",
    chart: "Tiempo útil según el intervalo entre checkpoints",
    close:
      "Estás cerca del mejor punto: guardar cuesta más o menos lo mismo que lo que rehaces tras un fallo.",
    often: "Demasiado a menudo: el job se pasa el tiempo guardando.",
    rarely: "Demasiado poco: cada fallo tira horas de trabajo.",
  },
};

export default function Checkpoint() {
  const { t, locale } = useLocaleText(TEXT);
  const [power, setPower] = useState(12);
  const [save, setSave] = useState(4);
  const [share, setShare] = useState(toShare(180));

  const gpus = 2 ** power;
  const mtbf = jobMtbf(gpus, GPU_MTBF_HOURS) * 60;
  const best = bestInterval(save, mtbf);
  const interval = toMinutes(share);
  const useful = goodput(interval, save, RESTART_MIN, mtbf);
  const time = (min: number) =>
    min < 90
      ? `${Math.round(min)} min`
      : min < 72 * 60
        ? `${(min / 60).toLocaleString(locale, { maximumFractionDigits: 1 })} h`
        : `${Math.round(min / 1440).toLocaleString(locale)} ${locale === "es" ? "días" : "days"}`;
  const bestShare = Math.min(1, Math.max(0, toShare(best)));
  const near = Math.abs(share - bestShare) < 0.1;

  return (
    <>
      <div className="ix-controls">
        <Slider
          label={t.gpus}
          value={power}
          display={gpus.toLocaleString(locale)}
          min={3}
          max={14}
          onChange={setPower}
        />
        <Slider
          label={t.save}
          value={save}
          display={`${save} min`}
          min={1}
          max={20}
          onChange={setSave}
        />
        <Slider
          label={t.every}
          value={share}
          display={time(interval)}
          min={0}
          max={1}
          step={0.01}
          onChange={setShare}
        />
      </div>
      <Curve
        label={t.chart}
        lines={[
          {
            colour: "var(--ix-2)",
            values: Array.from({ length: POINTS }, (_, i) =>
              goodput(toMinutes(i / (POINTS - 1)), save, RESTART_MIN, mtbf)
            ),
          },
        ]}
        at={share}
        mark={{ at: bestShare, label: `${t.best}: ${time(best)}` }}
        from={time(MIN)}
        to={time(MAX)}
      />
      <Stats
        items={[
          { label: t.mtbf, value: time(mtbf) },
          { label: t.best, value: time(best) },
          {
            label: t.goodput,
            value: useful.toLocaleString(locale, {
              style: "percent",
              maximumFractionDigits: 1,
            }),
            tone: near ? "good" : "bad",
          },
          {
            label: t.lost,
            value: Math.round((1 - useful) * gpus * 24).toLocaleString(locale),
          },
        ]}
      />
      <Verdict>
        {near ? t.close : share < bestShare ? t.often : t.rarely}
      </Verdict>
    </>
  );
}
