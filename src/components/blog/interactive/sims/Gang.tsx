import { useState } from "react";
import { Choice, Verdict } from "../controls";
import Player from "../Player";
import { useTicker } from "../useTicker";
import { gangFrames, type GangPolicy, type JobId } from "./models";
import { useLocaleText } from "./useLocaleText";

const COLOURS: Record<JobId, string> = {
  A: "var(--ix-1)",
  B: "var(--ix-2)",
  C: "var(--ix-3)",
};
const NEEDS: Record<JobId, number> = { A: 12, B: 12, C: 4 };

const TEXT = {
  en: {
    policy: "How pods are admitted",
    pods: "Pod by pod",
    gang: "Whole job",
    backfill: "Whole job + backfill",
    node: "Node",
    job: (id: string, n: number) => `Job ${id}, ${n} GPUs`,
    running: "running",
    waiting: "waiting",
    done: "finished",
    verdict: {
      pods: "A and B get 8 GPUs each and both need 12. Every GPU is taken, neither job can start, and neither lets go. The dashboard says 100% allocated.",
      gang: "A job comes in whole or stays out, so A runs, then B. But C only needed 4 GPUs, and it waits behind B with 4 of them free.",
      backfill:
        "C slips into the 4 free GPUs, because it does not delay B: it ends before A does. Same order for the big jobs, no wait for the small one.",
    },
  },
  es: {
    policy: "Cómo se admiten los pods",
    pods: "Pod a pod",
    gang: "Job entero",
    backfill: "Job entero + backfill",
    node: "Nodo",
    job: (id: string, n: number) => `Job ${id}, ${n} GPU`,
    running: "en marcha",
    waiting: "esperando",
    done: "terminado",
    verdict: {
      pods: "A y B consiguen 8 GPU cada uno, y los dos necesitan 12. Están todas ocupadas, ninguno puede empezar y ninguno suelta las suyas. El panel dice: 100 % asignado.",
      gang: "Un job entra entero o se queda fuera, así que corre A y después B. Pero C solo necesitaba 4 GPU, y espera detrás de B con 4 libres.",
      backfill:
        "C se cuela en las 4 GPU libres porque no retrasa a B: acaba antes que A. Los grandes van en el mismo orden y el pequeño no espera.",
    },
  },
};

export default function Gang() {
  const { t } = useLocaleText(TEXT);
  const [policy, setPolicy] = useState<GangPolicy>("pods");
  const [at, setAt] = useState(0);
  const [playing, setPlaying] = useState(false);
  const frames = gangFrames(policy);
  const frame = frames[at];

  useTicker(playing, 900, () => {
    if (at + 1 >= frames.length - 1) setPlaying(false);
    setAt(Math.min(at + 1, frames.length - 1));
  });

  const stateOf = (id: JobId) =>
    frame.running.includes(id)
      ? t.running
      : frame.done.includes(id)
        ? t.done
        : t.waiting;

  return (
    <>
      <div className="ix-controls" style={{ gridTemplateColumns: "1fr" }}>
        <Choice<GangPolicy>
          label={t.policy}
          value={policy}
          options={[
            { value: "pods", label: t.pods },
            { value: "gang", label: t.gang },
            { value: "backfill", label: t.backfill },
          ]}
          onChange={(next) => {
            setPolicy(next);
            setAt(0);
            setPlaying(false);
          }}
        />
      </div>
      <div className="ix-nodes" aria-hidden="true">
        {[0, 1, 2, 3].map((n) => (
          <div key={n}>
            <p>
              {t.node} {n + 1}
            </p>
            <div className="ix-grid">
              {frame.gpus.slice(n * 4, n * 4 + 4).map((job, i) => (
                <i
                  key={i}
                  style={
                    job
                      ? {
                          background: COLOURS[job],
                          opacity: frame.running.includes(job) ? 1 : 0.45,
                        }
                      : undefined
                  }
                />
              ))}
            </div>
          </div>
        ))}
      </div>
      <ul className="ix-legend">
        {(["A", "B", "C"] as const).map((id) => (
          <li key={id}>
            <i style={{ background: COLOURS[id] }} aria-hidden="true" />
            {t.job(id, NEEDS[id])}: <strong>{stateOf(id)}</strong>
          </li>
        ))}
      </ul>
      <Player
        index={at}
        count={frames.length}
        playing={playing}
        onIndex={setAt}
        onPlaying={setPlaying}
      />
      <Verdict>{t.verdict[policy]}</Verdict>
    </>
  );
}
