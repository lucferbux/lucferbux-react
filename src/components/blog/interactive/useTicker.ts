import { useEffect, useEffectEvent } from "react";

/** Calls `tick` every `ms` while `running`. */
export function useTicker(running: boolean, ms: number, tick: () => void) {
  const onTick = useEffectEvent(tick);
  useEffect(() => {
    if (!running) return;
    const id = window.setInterval(() => onTick(), ms);
    return () => window.clearInterval(id);
  }, [running, ms]);
}
