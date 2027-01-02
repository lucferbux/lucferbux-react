import { describe, it, expect, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { LanguageProvider } from "@/i18n/LanguageContext";
import Play from "@/components/blog/interactive/Play";
import Quiz from "@/components/blog/interactive/Quiz";
import Sim from "@/components/blog/interactive/Sim";
import { parsePlay } from "@/components/blog/interactive/parsePlay";
import { parseQuiz } from "@/components/blog/interactive/parseQuiz";
import { SIM_NAMES } from "@/components/blog/interactive/simNames";
import {
  bestInterval,
  chain,
  contextRun,
  emptyQueue,
  gangFrames,
  goodput,
  gpuFit,
  MODELS,
  queueBusy,
  queueEvent,
  queueTick,
  rolloutFrames,
  schedule,
  stepWithCheck,
} from "@/components/blog/interactive/sims/models";

const show = (ui: React.ReactElement, locale: "en" | "es" = "en") =>
  render(<LanguageProvider locale={locale}>{ui}</LanguageProvider>);

const PLAY = `nodes: Client | API server
nodes: etcd
Client -> API server (POST): You send it.
API server -> etcd (write) [etcd = v1; API server = ok]: It is stored.
etcd [etcd = v2]: It changes: inside.`;

describe("play", () => {
  it("parses nodes, arrows, labels and states that carry over", () => {
    const { rows, steps } = parsePlay(PLAY);
    expect(rows).toEqual([["Client", "API server"], ["etcd"]]);
    expect(steps[0]).toMatchObject({
      from: "Client",
      to: ["API server"],
      label: "POST",
      states: {},
    });
    expect(steps[2]).toMatchObject({
      to: [],
      states: { etcd: "v2", "API server": "ok" },
      changed: ["etcd"],
      text: "It changes: inside.",
    });
  });

  it("rejects a step that names an unknown node", () => {
    expect(() => parsePlay("nodes: A | B\nA -> C: x\nA: y")).toThrow('"C"');
  });

  it("moves with the buttons and waits for the reader", async () => {
    show(<Play source={PLAY} caption="A write" />);
    expect(screen.getByText("1 / 3")).toBeInTheDocument();
    expect(screen.getByLabelText("Previous step")).toBeDisabled();
    await userEvent.click(screen.getByLabelText("Next step"));
    await userEvent.click(screen.getByLabelText("Next step"));
    expect(screen.getByText("v2")).toBeInTheDocument();
    await userEvent.click(screen.getByText("Play again"));
    expect(screen.getByText("1 / 3")).toBeInTheDocument();
    expect(screen.getByText("Pause")).toBeInTheDocument();
  });
});

describe("quiz", () => {
  const source = "Is `a` b?\n- No\n+ Yes\n> Because.";

  it("explains the answer after any choice", async () => {
    show(<Quiz source={source} />, "es");
    expect(screen.queryByText(/Because/)).toBeNull();
    await userEvent.click(screen.getByText("No"));
    expect(screen.getByText("No del todo.")).toBeInTheDocument();
    expect(screen.getByText("Yes")).toHaveAttribute("data-state", "right");
  });

  it("needs exactly one right answer", () => {
    expect(() => parseQuiz("Q?\n- a\n- b\n> c")).toThrow("exactly one");
  });
});

describe("simulators", () => {
  it.each(SIM_NAMES)("%s renders in both languages", async (name) => {
    for (const locale of ["en", "es"] as const) {
      const { container, unmount } = show(
        <Sim name={name} source="Intro" />,
        locale
      );
      await screen.findAllByRole("button").catch(() => null);
      await vi.waitFor(() =>
        expect(container.querySelector(".ix-controls")).not.toBeNull()
      );
      unmount();
    }
  });

  it("workqueue: ten changes to one key cost two reconciles", () => {
    const never = () => false;
    let s = queueTick(queueEvent(emptyQueue, "a"), 1, never);
    for (let i = 0; i < 9; i += 1) s = queueEvent(s, "a");
    while (queueBusy(s)) s = queueTick(s, 3, never);
    expect(s).toMatchObject({ events: 10, reconciles: 2 });
  });

  it("workqueue: a key that fails waits longer each time", () => {
    let s = queueEvent(emptyQueue, "a");
    const waits: number[] = [];
    for (let i = 0; i < 40; i += 1) {
      const before = s.failures.a ?? 0;
      s = queueTick(s, 1, () => true);
      if ((s.failures.a ?? 0) > before) waits.push(s.waiting.a);
    }
    expect(waits.slice(0, 3)).toEqual([2, 4, 8]);
  });

  it("gpu-fit: 70B needs more than one 80 GB card at 16 bits", () => {
    const base = { model: MODELS[2], bits: 16, gpuGb: 80, tokens: 4000 };
    expect(gpuFit({ ...base, gpus: 1 }).fits).toBe(false);
    expect(gpuFit({ ...base, gpus: 4 }).fits).toBe(true);
  });

  it("batching: continuous is never slower and runs the same work", () => {
    for (const slots of [2, 3, 4, 5, 6]) {
      const a = schedule(slots, false);
      const b = schedule(slots, true);
      expect(b.steps).toBeLessThanOrEqual(a.steps);
      const count = (g: (number | null)[][]) =>
        g.flat().filter((c) => c !== null).length;
      expect(count(a.grid)).toBe(count(b.grid));
    }
  });

  it("gang: pod by pod deadlocks, whole jobs finish, backfill waits less", () => {
    const pods = gangFrames("pods").at(-1)!;
    expect(pods.running).toEqual([]);
    expect(pods.gpus.every(Boolean)).toBe(true);
    expect(gangFrames("gang").at(-1)!.done).toEqual(["A", "B", "C"]);
    expect(gangFrames("gang")[0].running).toEqual(["A"]);
    expect(gangFrames("backfill")[0].running).toEqual(["A", "C"]);
    expect(gangFrames("backfill").at(-1)!.done).toEqual(["A", "B", "C"]);
  });

  it("rollout: stays within both limits, and both at zero is invalid", () => {
    expect(rolloutFrames(6, 0, 0)).toBeNull();
    for (let surge = 0; surge <= 6; surge += 1) {
      for (let missing = 0; missing <= 6; missing += 1) {
        for (const f of rolloutFrames(6, surge, missing) ?? []) {
          expect(f.old + f.ready).toBeGreaterThanOrEqual(6 - missing);
          expect(f.old + f.ready + f.starting).toBeLessThanOrEqual(6 + surge);
        }
      }
    }
  });

  it("context-window: trimming and a sub-agent both send fewer tokens", () => {
    const sent = (trim: boolean, subagent: boolean) =>
      contextRun(40, { trim, subagent }).sent;
    expect(sent(true, false)).toBeLessThan(sent(false, false));
    expect(sent(false, true)).toBeLessThan(sent(false, false));
  });

  it("checkpoint: Young's interval beats half and double of it", () => {
    const best = bestInterval(4, 730);
    const at = (t: number) => goodput(t, 4, 15, 730);
    expect(at(best)).toBeGreaterThan(at(best / 2));
    expect(at(best)).toBeGreaterThan(at(best * 2));
  });

  it("reliability: 95% per step is 36% over twenty", () => {
    expect(chain(0.95, 20)).toBeCloseTo(0.358, 3);
    expect(stepWithCheck(0.95, 0.8)).toBeCloseTo(0.988, 3);
  });
});
