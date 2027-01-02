import { useState } from "react";
import { Slider, Stats, Verdict } from "../controls";
import Player from "../Player";
import { useTicker } from "../useTicker";
import { rolloutFrames } from "./models";
import { useLocaleText } from "./useLocaleText";

const REPLICAS = 6;

const TEXT = {
  en: {
    surge: "maxSurge: extra pods allowed",
    unavailable: "maxUnavailable: pods you can miss",
    serving: "Pods serving now",
    worst: "Fewest serving at any point",
    peak: "Most pods at once",
    rounds: "Rounds",
    invalid:
      "With both at zero the rollout could neither add a pod nor remove one, so the API server rejects it.",
    safe: "It never drops below six serving pods, and pays for it with spare room in the cluster.",
    lean: "It needs no extra room, and serves with fewer pods while it lasts.",
    both: "It goes faster because it does both: a few pods extra and a few missing.",
    old: "old version, serving",
    starting: "new version, starting",
    ready: "new version, serving",
  },
  es: {
    surge: "maxSurge: pods de más permitidos",
    unavailable: "maxUnavailable: pods que pueden faltar",
    serving: "Pods sirviendo ahora",
    worst: "Mínimo sirviendo",
    peak: "Máximo de pods a la vez",
    rounds: "Rondas",
    invalid:
      "Con los dos a cero, el despliegue no podría ni añadir un pod ni quitarlo, así que el API server lo rechaza.",
    safe: "Nunca baja de seis pods sirviendo, a cambio de necesitar sitio de sobra en el clúster.",
    lean: "No necesita sitio extra, y mientras dura sirve con menos pods.",
    both: "Va más rápido porque hace las dos cosas: unos pods de más y otros de menos.",
    old: "versión vieja, sirviendo",
    starting: "versión nueva, arrancando",
    ready: "versión nueva, sirviendo",
  },
};

export default function Rollout() {
  const { t } = useLocaleText(TEXT);
  const [surge, setSurge] = useState(1);
  const [unavailable, setUnavailable] = useState(0);
  const [at, setAt] = useState(0);
  const [playing, setPlaying] = useState(false);
  const frames = rolloutFrames(REPLICAS, surge, unavailable);
  const last = (frames?.length ?? 1) - 1;
  const frame = frames?.[Math.min(at, last)];

  useTicker(playing, 800, () => {
    if (at + 1 >= last) setPlaying(false);
    setAt(Math.min(at + 1, last));
  });

  const change = (set: (n: number) => void) => (n: number) => {
    set(n);
    setAt(0);
    setPlaying(false);
  };

  return (
    <>
      <div className="ix-controls">
        <Slider
          label={t.surge}
          value={surge}
          min={0}
          max={6}
          onChange={change(setSurge)}
        />
        <Slider
          label={t.unavailable}
          value={unavailable}
          min={0}
          max={6}
          onChange={change(setUnavailable)}
        />
      </div>
      {frames && frame ? (
        <>
          <div className="ix-pods" aria-hidden="true">
            {Array.from({ length: frame.old }, (_, i) => (
              <span key={`o${i}`} className="ix-pod" data-kind="old">
                v1
              </span>
            ))}
            {Array.from({ length: frame.ready }, (_, i) => (
              <span key={`r${i}`} className="ix-pod" data-kind="new">
                v2
              </span>
            ))}
            {Array.from({ length: frame.starting }, (_, i) => (
              <span key={`s${at}-${i}`} className="ix-pod" data-kind="starting">
                v2
              </span>
            ))}
          </div>
          <ul className="ix-legend">
            <li>
              <i style={{ background: "#80622f" }} aria-hidden="true" />
              {t.old}
            </li>
            <li>
              <i
                style={{ border: "2px dashed var(--blog-teal)" }}
                aria-hidden="true"
              />
              {t.starting}
            </li>
            <li>
              <i style={{ background: "#006373" }} aria-hidden="true" />
              {t.ready}
            </li>
          </ul>
          <Player
            index={Math.min(at, last)}
            count={frames.length}
            playing={playing}
            onIndex={setAt}
            onPlaying={setPlaying}
          />
          <Stats
            items={[
              { label: t.serving, value: frame.old + frame.ready },
              {
                label: t.worst,
                value: Math.min(...frames.map((f) => f.old + f.ready)),
                tone: frames.every((f) => f.old + f.ready >= REPLICAS)
                  ? "good"
                  : "bad",
              },
              {
                label: t.peak,
                value: Math.max(
                  ...frames.map((f) => f.old + f.ready + f.starting)
                ),
              },
              { label: t.rounds, value: last },
            ]}
          />
          <Verdict>
            {unavailable === 0 ? t.safe : surge === 0 ? t.lean : t.both}
          </Verdict>
        </>
      ) : (
        <Verdict>{t.invalid}</Verdict>
      )}
    </>
  );
}
