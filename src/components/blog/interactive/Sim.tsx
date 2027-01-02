import { lazy, Suspense } from "react";
import type { ComponentType, LazyExoticComponent } from "react";
import { useTranslation } from "../../../i18n/LanguageContext";
import { inline } from "./inline";
import type { SimName } from "./simNames";

/** Each simulator is its own chunk, fetched by the articles that show it. */
const SIMS: Record<SimName, LazyExoticComponent<ComponentType>> = {
  workqueue: lazy(() => import("./sims/Workqueue")),
  "gpu-fit": lazy(() => import("./sims/GpuFit")),
  batching: lazy(() => import("./sims/Batching")),
  gang: lazy(() => import("./sims/Gang")),
  rollout: lazy(() => import("./sims/Rollout")),
  "context-window": lazy(() => import("./sims/ContextWindow")),
  checkpoint: lazy(() => import("./sims/Checkpoint")),
  reliability: lazy(() => import("./sims/Reliability")),
};

/**
 * The block's text says what the simulator shows. It is the introduction here,
 * and all that a reader of the Markdown version gets.
 */
export default function Sim({
  name,
  title,
  source,
}: {
  name: string;
  title?: string;
  source: string;
}) {
  const { m } = useTranslation();
  const Component = SIMS[name as SimName];
  return (
    <section className="ix-sim" data-sim={name} aria-label={title ?? name}>
      <p className="ix-eyebrow">{m.blog.sim}</p>
      {title && <p className="ix-sim-title">{title}</p>}
      <p className="ix-sim-intro">{inline(source)}</p>
      {Component && (
        <Suspense fallback={<div className="diagram-placeholder" />}>
          <Component />
        </Suspense>
      )}
    </section>
  );
}
