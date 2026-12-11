import type { LedgerEvent } from "./desktop-e2e-coverage-ledger-events";

export type TakeTiming = {
  window: number;
  issuedMs: number;
  resultMs: number | null;
  capMs: number;
  deadDocuments: number;
  scripts: number | null;
  functions: number | null;
};

export type LaunchTimings = {
  attachToAckMs: number | null;
  firstCommitToAckMs: number | null;
  takes: TakeTiming[];
  mainTakeMs: number | null;
  mainTakeToExitMs: number | null;
  rendererTakeToExitMs: number | null;
  flushMs: number | null;
  flushBudgetMs: number | null;
};

export const ProcessKind = {
  Main: "main",
  Worker: "worker",
  Utility: "utility",
  Nested: "nested",
  Unknown: "unknown",
} as const;
export type ProcessKind = (typeof ProcessKind)[keyof typeof ProcessKind];

export type Census = {
  forks: {
    module: string;
    serviceName: string | null;
    childPid: number | null;
    killed: boolean;
    exitCode: number | null;
  }[];
  workers: { threadId: number; exitCode: number | null }[];
  nodeServices: { pid: number; name: string | null }[];
  files: { file: string; pid: number; threadId: number; kind: ProcessKind }[];
};

const round = (n: number) => Math.round(n * 100) / 100;

function firstAck(
  events: readonly LedgerEvent[]
): Pick<LaunchTimings, "attachToAckMs" | "firstCommitToAckMs"> {
  const ack = events.find((e) => e.ev === "acked");
  if (ack === undefined || ack.ev !== "acked") {
    return { attachToAckMs: null, firstCommitToAckMs: null };
  }
  const attached = events.find((e) => e.ev === "attached" && e.wc === ack.wc);
  const commit = events.find((e) => e.ev === "did_navigate" && e.wc === ack.wc);
  return {
    attachToAckMs: attached ? round(ack.ms - attached.ms) : null,
    firstCommitToAckMs: commit ? round(ack.ms - commit.ms) : null,
  };
}

function takeTimings(events: readonly LedgerEvent[]): TakeTiming[] {
  const out: TakeTiming[] = [];
  for (const e of events) {
    if (e.ev === "take_issued") {
      out.push({
        window: e.wc,
        issuedMs: e.ms,
        resultMs: null,
        capMs: e.capMs,
        deadDocuments: e.deadDocuments,
        scripts: null,
        functions: null,
      });
    } else if (e.ev === "take_result") {
      const take = out.find((t) => t.window === e.wc && t.resultMs === null);
      if (take) {
        take.resultMs = e.ms;
        take.scripts = e.scripts;
        take.functions = e.functions;
      }
    }
  }
  return out;
}

export function launchTimings(
  events: readonly LedgerEvent[],
  flushBudgetMs: number | null
): LaunchTimings {
  const mainTake = events.find((e) => e.ev === "main_take");
  const exit = events.find((e) => e.ev === "main_exit");
  const flushDone = events.find((e) => e.ev === "flush_done");
  const takes = takeTimings(events);
  const lastResult = Math.max(
    ...takes.map((t) => t.resultMs ?? Number.NEGATIVE_INFINITY)
  );
  return {
    ...firstAck(events),
    takes,
    mainTakeMs: mainTake?.ev === "main_take" ? mainTake.tookMs : null,
    mainTakeToExitMs: mainTake && exit ? round(exit.ms - mainTake.ms) : null,
    rendererTakeToExitMs:
      exit && Number.isFinite(lastResult) ? round(exit.ms - lastResult) : null,
    flushMs: flushDone?.ev === "flush_done" ? flushDone.flushMs : null,
    flushBudgetMs,
  };
}

function foldFork(forks: Census["forks"], e: LedgerEvent): void {
  if (e.ev === "utility_spawn") {
    forks.push({
      module: e.module,
      serviceName: e.serviceName,
      childPid: e.childPid,
      killed: false,
      exitCode: null,
    });
    return;
  }
  if (e.ev !== "utility_kill" && e.ev !== "utility_exit") {
    return;
  }
  const fork = forks.find(
    (f) => f.childPid === e.childPid && f.module === e.module
  );
  if (fork && e.ev === "utility_kill") {
    fork.killed = true;
  } else if (fork && e.ev === "utility_exit") {
    fork.exitCode = e.code;
  }
}

function foldWorker(workers: Census["workers"], e: LedgerEvent): void {
  if (e.ev === "worker") {
    workers.push({ threadId: e.threadId, exitCode: null });
  } else if (e.ev === "worker_exit") {
    const worker = workers.find((w) => w.threadId === e.threadId);
    if (worker) {
      worker.exitCode = e.code;
    }
  }
}

function spawns(events: readonly LedgerEvent[]): Omit<Census, "files"> {
  const out: Omit<Census, "files"> = {
    forks: [],
    workers: [],
    nodeServices: [],
  };
  for (const e of events) {
    foldFork(out.forks, e);
    foldWorker(out.workers, e);
    if (e.ev === "metrics") {
      out.nodeServices = e.nodeServices;
    }
  }
  return out;
}

export function launchCensus(
  events: readonly LedgerEvent[],
  mainPid: number | null,
  files: readonly { file: string; pid: number; threadId: number }[]
): Census {
  const census = spawns(events);
  const forkPids = new Set(census.forks.map((f) => f.childPid));
  const kindOf = (pid: number, threadId: number): ProcessKind => {
    if (pid === mainPid) {
      return threadId === 0 ? ProcessKind.Main : ProcessKind.Worker;
    }
    if (forkPids.has(pid)) {
      return threadId === 0 ? ProcessKind.Utility : ProcessKind.Nested;
    }
    return ProcessKind.Unknown;
  };
  return {
    ...census,
    files: files.map((f) => ({ ...f, kind: kindOf(f.pid, f.threadId) })),
  };
}
