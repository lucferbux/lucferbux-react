import { useState } from "react";
import { Choice, Stats, Toggle } from "../controls";
import { useTicker } from "../useTicker";
import { emptyQueue, queueBusy, queueEvent, queueTick } from "./models";
import { useLocaleText } from "./useLocaleText";

const KEYS = ["shop/web", "shop/api", "shop/db"];
const COLOURS: Record<string, string> = {
  "shop/web": "var(--ix-1)",
  "shop/api": "var(--ix-2)",
  "shop/db": "var(--ix-3)",
};

const TEXT = {
  en: {
    event: (key: string) => `Change ${key}`,
    burst: "10 changes to web",
    reset: "Reset",
    workers: "Workers",
    fail: "shop/db always fails",
    queue: "Queue",
    working: "Workers",
    waiting: "Back-off",
    again: "changed again: goes back in the queue",
    retry: (n: number) => `retry in ${n} ticks`,
    events: "Changes received",
    reconciles: "Reconciles run",
  },
  es: {
    event: (key: string) => `Cambiar ${key}`,
    burst: "10 cambios en web",
    reset: "Reiniciar",
    workers: "Workers",
    fail: "shop/db falla siempre",
    queue: "Cola",
    working: "Workers",
    waiting: "Espera (back-off)",
    again: "ha vuelto a cambiar: volverá a la cola",
    retry: (n: number) => `reintento en ${n} tics`,
    events: "Cambios recibidos",
    reconciles: "Reconciles hechos",
  },
};

export default function Workqueue() {
  const { t } = useLocaleText(TEXT);
  const [state, setState] = useState(emptyQueue);
  const [workers, setWorkers] = useState(1);
  const [fail, setFail] = useState(false);

  useTicker(queueBusy(state), 650, () =>
    setState((s) => queueTick(s, workers, (key) => fail && key === "shop/db"))
  );

  const chip = (key: string, note?: string) => (
    <span
      key={key}
      className="ix-chip"
      style={{ "--chip": COLOURS[key] } as React.CSSProperties}
    >
      {key}
      {note && <small>{note}</small>}
    </span>
  );
  const lanes = [
    { name: t.queue, chips: state.queue.map((k) => chip(k)) },
    {
      name: t.working,
      chips: Object.keys(state.processing).map((k) =>
        chip(k, state.dirty.includes(k) ? t.again : undefined)
      ),
    },
    {
      name: t.waiting,
      chips: Object.entries(state.waiting).map(([k, n]) => chip(k, t.retry(n))),
    },
  ];

  return (
    <>
      <div className="ix-actions">
        {KEYS.map((key) => (
          <button
            key={key}
            type="button"
            className="ix-button"
            onClick={() => setState((s) => queueEvent(s, key))}
          >
            {t.event(key.replace("shop/", ""))}
          </button>
        ))}
        <button
          type="button"
          className="ix-button ix-button-main"
          onClick={() =>
            setState((s) =>
              Array.from({ length: 10 }).reduce<typeof s>(
                (acc) => queueEvent(acc, "shop/web"),
                s
              )
            )
          }
        >
          {t.burst}
        </button>
        <button
          type="button"
          className="ix-button"
          onClick={() => setState(emptyQueue)}
        >
          {t.reset}
        </button>
      </div>
      <div className="ix-controls">
        <Choice
          label={t.workers}
          value={workers}
          options={[1, 2, 3].map((n) => ({ value: n, label: String(n) }))}
          onChange={setWorkers}
        />
        <Toggle label={t.fail} checked={fail} onChange={setFail} />
      </div>
      <div className="ix-queue">
        {lanes.map((lane) => (
          <div key={lane.name} className="ix-lane">
            <p>{lane.name}</p>
            {lane.chips}
          </div>
        ))}
      </div>
      <Stats
        items={[
          { label: t.events, value: state.events },
          { label: t.reconciles, value: state.reconciles },
        ]}
      />
    </>
  );
}
