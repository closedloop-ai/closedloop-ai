import path from "node:path";
import { fileURLToPath } from "node:url";
import type { ElectronApplication } from "@playwright/test";
import {
  ListFilterOperator,
  type ListQueryExpression,
} from "@repo/api/src/types/list-query-expression.ts";
import { BranchListField } from "@repo/api/src/types/list-query-fields.ts";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const GATE_KEY = "__clE2eBranchesPageDataGate";

export function branchesPageDataGateLaunchArgs(enabled: boolean): string[] {
  return enabled
    ? ["-r", path.join(__dirname, "branches-page-data-gate-preload.cjs")]
    : [];
}

export function armBranchesPageDataGate(
  app: ElectronApplication
): Promise<number> {
  return callGate<number>(app, { operation: "arm" });
}

export function enableBranchesPageDataSkew(
  app: ElectronApplication
): Promise<number> {
  return callGate<number>(app, { operation: "skew" });
}

export async function readHeldBranchesPageData(
  app: ElectronApplication
): Promise<HeldBranchesPageData[]> {
  const held = await callGate<HeldBranchesPageData[]>(app, {
    operation: "snapshot",
  });
  return held.map(withLegacyWindow);
}

export async function readBranchesPageDataGateStats(
  app: ElectronApplication
): Promise<BranchesPageDataGateStats> {
  const stats = await callGate<BranchesPageDataGateStats>(app, {
    operation: "stats",
  });
  return { ...stats, requests: stats.requests.map(withLegacyWindow) };
}

export function releaseHeldBranchesPageData(
  app: ElectronApplication,
  id: number
): Promise<number> {
  return callGate<number>(app, { id, operation: "release" });
}

export function rejectHeldBranchesPageData(
  app: ElectronApplication,
  id: number
): Promise<number> {
  return callGate<number>(app, { id, operation: "reject" });
}

function callGate<T>(
  app: ElectronApplication,
  request: GateRequest
): Promise<T> {
  return app.evaluate(
    (_electron, input) => {
      const gate = Reflect.get(globalThis, input.key) as
        | BranchesPageDataGate
        | undefined;
      if (!gate) {
        throw new Error(
          "the Branches list-page gate preload was never installed"
        );
      }
      if (input.operation === "arm") {
        return gate.arm();
      }
      if (input.operation === "skew") {
        return gate.skew();
      }
      if (input.operation === "snapshot") {
        return gate.snapshot();
      }
      if (input.operation === "stats") {
        return gate.stats();
      }
      if (input.id === undefined) {
        throw new Error(
          `the Branches list-page ${input.operation} id is missing`
        );
      }
      return input.operation === "release"
        ? gate.release(input.id)
        : gate.reject(input.id);
    },
    { ...request, key: GATE_KEY }
  ) as Promise<T>;
}

export type HeldBranchesPageData = {
  id: number;
  request: {
    startDate?: string;
    endDate?: string;
    pageMode?: string;
    listQuery?: ListQueryExpression;
  };
};

export type BranchesPageDataGateStats = {
  dispatched: number;
  settled: number;
  pending: number;
  requests: HeldBranchesPageData[];
};

type GateOperation =
  | "arm"
  | "skew"
  | "snapshot"
  | "stats"
  | "release"
  | "reject";

type GateRequest = {
  operation: GateOperation;
  id?: number;
};

type BranchesPageDataGate = {
  arm: () => number;
  skew: () => number;
  snapshot: () => HeldBranchesPageData[];
  stats: () => BranchesPageDataGateStats;
  release: (id: number) => number;
  reject: (id: number) => number;
};

function withLegacyWindow(held: HeldBranchesPageData): HeldBranchesPageData {
  const window = held.request.listQuery?.filters?.find(
    (filter) =>
      filter.field === BranchListField.LastActivity &&
      filter.operator === ListFilterOperator.IsBetween
  );
  if (!(window && ("min" in window || "max" in window))) {
    return held;
  }
  return {
    ...held,
    request: {
      ...held.request,
      ...(typeof window.min === "string" ? { startDate: window.min } : {}),
      ...(typeof window.max === "string" ? { endDate: window.max } : {}),
    },
  };
}
