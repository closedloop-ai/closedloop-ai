export type DbHolder = {
  pid: number;
  stat: string;
  command: string;
};

export function isReapableHolder(
  holder: DbHolder,
  currentPid: number,
  isOwnProcessCommand: (command: string) => boolean
): boolean {
  if (holder.pid === currentPid) {
    return false;
  }
  if (!Number.isInteger(holder.pid) || holder.pid <= 0) {
    return false;
  }
  const state = holder.stat.trim().charAt(0).toUpperCase();
  if (state !== "T" && state !== "Z") {
    return false;
  }
  return isOwnProcessCommand(holder.command);
}

export function selectZombieDbHolders(
  holders: DbHolder[],
  currentPid: number,
  isOwnProcessCommand: (command: string) => boolean
): number[] {
  const pids = new Set<number>();
  for (const holder of holders) {
    if (isReapableHolder(holder, currentPid, isOwnProcessCommand)) {
      pids.add(holder.pid);
    }
  }
  return [...pids].sort((a, b) => a - b);
}

export function isClosedloopDesktopCommand(command: string): boolean {
  const haystack = command.toLowerCase();
  return (
    haystack.includes("closedloop") ||
    haystack.includes("db-host-worker") ||
    haystack.includes("agent-dashboard.sqlite")
  );
}

export function makeOwnProcessMatcher(
  dbPath: string
): (command: string) => boolean {
  const dir = dbPath
    .slice(0, Math.max(dbPath.lastIndexOf("/"), dbPath.lastIndexOf("\\")))
    .toLowerCase();
  return (command: string): boolean => {
    if (isClosedloopDesktopCommand(command)) {
      return true;
    }
    return dir.length > 0 && command.toLowerCase().includes(dir);
  };
}

export type ReapZombieDbHoldersDeps = {
  listHolderPids: (paths: string[]) => Promise<number[]>;
  describeProcess: (
    pid: number
  ) => Promise<{ stat: string; command: string } | null>;
  killProcess: (pid: number) => Promise<boolean>;
  currentPid: number;
  isOwnProcessCommand?: (command: string) => boolean;
  delay?: (ms: number) => Promise<void>;
  log?: (message: string) => void;
};

const RELEASE_WAIT_STEP_MS = 100;
const RELEASE_WAIT_TOTAL_MS = 2000;

export type ReapZombieDbHoldersResult = {
  reaped: number[];
  failed: number[];
  skippedRunning: number[];
};

const errText = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);

async function describeHolders(
  candidates: number[],
  deps: ReapZombieDbHoldersDeps,
  log: (message: string) => void
): Promise<DbHolder[]> {
  const holders: DbHolder[] = [];
  for (const pid of candidates) {
    let described: { stat: string; command: string } | null;
    try {
      described = await deps.describeProcess(pid);
    } catch (error) {
      log(`zombie-db-reaper: could not describe pid ${pid}: ${errText(error)}`);
      continue;
    }
    if (described) {
      holders.push({ pid, stat: described.stat, command: described.command });
    }
  }
  return holders;
}

async function killTargets(
  targets: number[],
  deps: ReapZombieDbHoldersDeps,
  log: (message: string) => void
): Promise<{ reaped: number[]; failed: number[] }> {
  const reaped: number[] = [];
  const failed: number[] = [];
  for (const pid of targets) {
    let killed = false;
    try {
      killed = await deps.killProcess(pid);
    } catch (error) {
      log(`zombie-db-reaper: kill pid ${pid} threw: ${errText(error)}`);
      killed = false;
    }
    (killed ? reaped : failed).push(pid);
  }
  return { reaped, failed };
}

async function waitForHoldersGone(
  pids: number[],
  deps: ReapZombieDbHoldersDeps,
  log: (message: string) => void
): Promise<void> {
  const delay = deps.delay;
  if (!delay || pids.length === 0) {
    return;
  }
  let waited = 0;
  while (waited < RELEASE_WAIT_TOTAL_MS) {
    let anyAlive = false;
    for (const pid of pids) {
      try {
        if (await deps.describeProcess(pid)) {
          anyAlive = true;
          break;
        }
      } catch {
        return;
      }
    }
    if (!anyAlive) {
      return;
    }
    await delay(RELEASE_WAIT_STEP_MS);
    waited += RELEASE_WAIT_STEP_MS;
  }
  log(
    `zombie-db-reaper: reaped holders still visible after ${RELEASE_WAIT_TOTAL_MS}ms; opening DB anyway`
  );
}

export async function reapZombieDatabaseHolders(
  dbPath: string,
  deps: ReapZombieDbHoldersDeps
): Promise<ReapZombieDbHoldersResult> {
  const log = deps.log ?? (() => {});
  const isOwn = deps.isOwnProcessCommand ?? isClosedloopDesktopCommand;
  const empty: ReapZombieDbHoldersResult = {
    reaped: [],
    failed: [],
    skippedRunning: [],
  };

  let pids: number[];
  try {
    pids = await deps.listHolderPids([
      dbPath,
      `${dbPath}-wal`,
      `${dbPath}-shm`,
    ]);
  } catch (error) {
    log(
      `zombie-db-reaper: holder lookup failed (skipping cleanup): ${errText(error)}`
    );
    return empty;
  }

  const candidates = pids.filter(
    (pid) => Number.isInteger(pid) && pid > 0 && pid !== deps.currentPid
  );
  if (candidates.length === 0) {
    return empty;
  }

  const holders = await describeHolders(candidates, deps, log);

  const skippedRunning = holders
    .filter(
      (h) =>
        isOwn(h.command) &&
        !isReapableHolder(h, deps.currentPid, isOwn) &&
        h.pid !== deps.currentPid
    )
    .map((h) => h.pid)
    .sort((a, b) => a - b);

  const targets = selectZombieDbHolders(holders, deps.currentPid, isOwn);
  if (targets.length === 0) {
    if (skippedRunning.length > 0) {
      log(
        `zombie-db-reaper: DB held by ${skippedRunning.length} running instance(s) (${skippedRunning.join(
          ", "
        )}); leaving them alone`
      );
    }
    return { ...empty, skippedRunning };
  }

  log(
    `zombie-db-reaper: reaping ${targets.length} suspended/zombie DB holder(s): ${targets.join(
      ", "
    )}`
  );

  const { reaped, failed } = await killTargets(targets, deps, log);
  if (failed.length > 0) {
    log(
      `zombie-db-reaper: failed to reap ${failed.length} holder(s): ${failed.join(
        ", "
      )} (DB open may still contend)`
    );
  }

  if (reaped.length > 0) {
    await waitForHoldersGone(reaped, deps, log);
  }

  return { reaped, failed, skippedRunning };
}
