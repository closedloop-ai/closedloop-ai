import { act } from "@testing-library/react";
import { Profiler, type ReactNode, useEffect, useState } from "react";

export const routerSync = { writes: 0 };

const nativeReplaceState = window.history.replaceState;

export function RouterSyncedHost({
  children,
  onCommit,
}: {
  children: () => ReactNode;
  onCommit: () => void;
}) {
  const [, setRouterTick] = useState(0);
  useEffect(() => {
    const write = nativeReplaceState.bind(window.history);
    window.history.replaceState = (...args) => {
      write(...args);
      routerSync.writes += 1;
      setTimeout(() => setRouterTick((tick) => tick + 1), 0);
    };
    return () => {
      window.history.replaceState = nativeReplaceState;
    };
  }, []);
  return (
    <Profiler id="router-synced-host" onRender={onCommit}>
      {children()}
    </Profiler>
  );
}

export function restoreNativeReplaceState() {
  window.history.replaceState = nativeReplaceState;
}

export async function idleSteps(steps: number) {
  for (let step = 0; step < steps; step += 1) {
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
  }
}
