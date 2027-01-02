import { useState } from "react";
import { Slider, Stats, Toggle, Verdict } from "../controls";
import { contextRun, WINDOW } from "./models";
import { useLocaleText } from "./useLocaleText";

const TEXT = {
  en: {
    turns: "Turns of the agent",
    trim: "Trim long tool results",
    subagent: "Send the exploring to a sub-agent",
    prefix: "System prompt, tools and rules",
    summary: "Summary after compacting",
    tools: "Tool results",
    talk: "The model's own messages",
    used: "Window in use",
    compactions: "Times compacted",
    sent: "Input tokens sent in total",
    verdict: (share: string) =>
      `Tool results are ${share} of what the model is reading. Every turn sends the whole window again, which is why the total grows much faster than the window.`,
  },
  es: {
    turns: "Turnos del agente",
    trim: "Recortar los resultados largos",
    subagent: "Mandar la exploración a un subagente",
    prefix: "Prompt de sistema, herramientas y reglas",
    summary: "Resumen tras compactar",
    tools: "Resultados de herramientas",
    talk: "Mensajes del propio modelo",
    used: "Ventana en uso",
    compactions: "Veces que se compacta",
    sent: "Tokens de entrada enviados en total",
    verdict: (share: string) =>
      `Los resultados de herramientas son el ${share} de lo que lee el modelo. Cada turno vuelve a enviar la ventana entera: por eso el total crece mucho más deprisa que la ventana.`,
  },
};

export default function ContextWindow() {
  const { t, locale } = useLocaleText(TEXT);
  const [turns, setTurns] = useState(20);
  const [trim, setTrim] = useState(false);
  const [subagent, setSubagent] = useState(false);
  const run = contextRun(turns, { trim, subagent });
  const percent = (n: number) =>
    n.toLocaleString(locale, { style: "percent", maximumFractionDigits: 0 });
  const parts = [
    { label: t.prefix, value: run.prefix, colour: "var(--ix-6)" },
    { label: t.summary, value: run.summary, colour: "var(--ix-3)" },
    { label: t.tools, value: run.tools, colour: "var(--ix-1)" },
    { label: t.talk, value: run.talk, colour: "var(--ix-2)" },
  ];

  return (
    <>
      <div className="ix-controls">
        <Slider
          label={t.turns}
          value={turns}
          min={1}
          max={80}
          onChange={setTurns}
        />
        <div>
          <Toggle label={t.trim} checked={trim} onChange={setTrim} />
          <div style={{ height: 10 }} />
          <Toggle
            label={t.subagent}
            checked={subagent}
            onChange={setSubagent}
          />
        </div>
      </div>
      <div className="ix-bar" aria-hidden="true">
        {parts.map((p) => (
          <i
            key={p.label}
            style={{
              width: `${(p.value / WINDOW) * 100}%`,
              background: p.colour,
            }}
          />
        ))}
      </div>
      <ul className="ix-legend">
        {parts.map((p) => (
          <li key={p.label}>
            <i style={{ background: p.colour }} aria-hidden="true" />
            {p.label}: {p.value.toLocaleString(locale)}
          </li>
        ))}
      </ul>
      <Stats
        items={[
          { label: t.used, value: percent(run.used / WINDOW) },
          {
            label: t.compactions,
            value: run.compactions,
            tone: run.compactions === 0 ? "good" : "bad",
          },
          {
            label: t.sent,
            value: run.sent.toLocaleString(locale, {
              notation: "compact",
              maximumFractionDigits: 1,
            }),
          },
        ]}
      />
      <Verdict>{t.verdict(percent(run.tools / run.used))}</Verdict>
    </>
  );
}
