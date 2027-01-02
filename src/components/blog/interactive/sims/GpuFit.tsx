import { useState } from "react";
import { Choice, Slider, Stats, Verdict } from "../controls";
import { gpuFit, kvBytesPerToken, MODELS } from "./models";
import { useLocaleText } from "./useLocaleText";

const TEXT = {
  en: {
    model: "Model",
    bits: "Precision of the weights",
    gpu: "Memory per GPU",
    gpus: "GPUs",
    tokens: "Tokens per request (prompt + answer)",
    weights: "Weights",
    overhead: "Runtime",
    kv: "KV cache",
    reserve: "Left free",
    perToken: "KV cache per token",
    perRequest: "KV cache per request",
    requests: "Requests at once",
    no: (gb: string) =>
      `It does not fit: the weights alone need ${gb} GB. Use fewer bits, a bigger card or more of them.`,
    tight: "The weights fit, but not one full request does.",
    yes: (kv: string, n: string) =>
      `After the weights, ${kv} GB are left for the KV cache: ${n} requests of this size at the same time. Make the requests longer and watch that number fall, with the same model and the same card.`,
  },
  es: {
    model: "Modelo",
    bits: "Precisión de los pesos",
    gpu: "Memoria por GPU",
    gpus: "GPU",
    tokens: "Tokens por petición (prompt + respuesta)",
    weights: "Pesos",
    overhead: "Runtime",
    kv: "KV cache",
    reserve: "Se deja libre",
    perToken: "KV cache por token",
    perRequest: "KV cache por petición",
    requests: "Peticiones a la vez",
    no: (gb: string) =>
      `No cabe: solo los pesos ocupan ${gb} GB. Usa menos bits, una tarjeta más grande o varias.`,
    tight: "Los pesos caben, pero no queda sitio ni para una petición entera.",
    yes: (kv: string, n: string) =>
      `Después de los pesos quedan ${kv} GB para la KV cache: ${n} peticiones de este tamaño a la vez. Alarga las peticiones y mira cómo baja ese número, con el mismo modelo y la misma tarjeta.`,
  },
};

export default function GpuFit() {
  const { t, locale } = useLocaleText(TEXT);
  const [model, setModel] = useState(0);
  const [bits, setBits] = useState(16);
  const [gpuGb, setGpuGb] = useState(80);
  const [gpus, setGpus] = useState(1);
  const [tokens, setTokens] = useState(4000);

  const fit = gpuFit({ model: MODELS[model], bits, gpuGb, gpus, tokens });
  const gb = (n: number) =>
    n.toLocaleString(locale, { maximumFractionDigits: n < 10 ? 1 : 0 });
  const scale = Math.max(fit.total, fit.weights + fit.overhead);
  const parts = [
    { label: t.weights, value: fit.weights, colour: "var(--ix-1)" },
    { label: t.overhead, value: fit.overhead, colour: "var(--ix-6)" },
    { label: t.kv, value: fit.kv, colour: "var(--ix-2)" },
    { label: t.reserve, value: fit.reserve, colour: "var(--ix-track)" },
  ];

  return (
    <>
      <div className="ix-controls">
        <Choice
          label={t.model}
          value={model}
          options={MODELS.map((m, i) => ({ value: i, label: m.name }))}
          onChange={setModel}
        />
        <Choice
          label={t.bits}
          value={bits}
          options={[16, 8, 4].map((b) => ({ value: b, label: `${b} bits` }))}
          onChange={setBits}
        />
        <Choice
          label={t.gpu}
          value={gpuGb}
          options={[24, 48, 80, 141].map((g) => ({
            value: g,
            label: `${g} GB`,
          }))}
          onChange={setGpuGb}
        />
        <Choice
          label={t.gpus}
          value={gpus}
          options={[1, 2, 4, 8].map((n) => ({ value: n, label: String(n) }))}
          onChange={setGpus}
        />
        <Slider
          label={t.tokens}
          value={tokens}
          display={tokens.toLocaleString(locale)}
          min={1000}
          max={64000}
          step={1000}
          onChange={setTokens}
        />
      </div>
      <div className="ix-bar" aria-hidden="true">
        {parts.map((p) => (
          <i
            key={p.label}
            style={{
              width: `${(p.value / scale) * 100}%`,
              background: p.colour,
            }}
          />
        ))}
      </div>
      <ul className="ix-legend">
        {parts.map((p) => (
          <li key={p.label}>
            <i style={{ background: p.colour }} aria-hidden="true" />
            {p.label}: {gb(p.value)} GB
          </li>
        ))}
      </ul>
      <Stats
        items={[
          {
            label: t.perToken,
            value: `${kvBytesPerToken(MODELS[model]) / 1024} KiB`,
          },
          { label: t.perRequest, value: `${gb(fit.perRequest)} GB` },
          {
            label: t.requests,
            value: fit.requests.toLocaleString(locale),
            tone: fit.fits ? "good" : "bad",
          },
        ]}
      />
      <Verdict>
        {fit.kv === 0
          ? t.no(gb(fit.weights))
          : fit.fits
            ? t.yes(gb(fit.kv), fit.requests.toLocaleString(locale))
            : t.tight}
      </Verdict>
    </>
  );
}
