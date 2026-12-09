import { randomBytes } from "node:crypto";
import { log } from "@repo/observability/log";

export const DEV_CRON_ENABLE_ENV_VAR = "CL_DEV_CRON";
const DEV_CRON_ENABLE_VALUE = "1";
const DEV_CRON_OPT_OUT_VALUE = "0";

const DEV_CRON_LOG_PREFIX = "[dev-cron]";

const LOCAL_DATABASE_HOSTNAMES = new Set(["localhost", "127.0.0.1", "::1"]);

const UNIX_SOCKET_HOST_PREFIX = "/";

function unbracket(host: string): string {
  return host.startsWith("[") && host.endsWith("]") ? host.slice(1, -1) : host;
}

export const DevCronDisabledReason = {
  OptedOut: "opted-out",
  ProductionRuntime: "production-runtime",
  NonLocalDatabase: "non-local-database",
} as const;
export type DevCronDisabledReason =
  (typeof DevCronDisabledReason)[keyof typeof DevCronDisabledReason];

export type DevCronJob = {
  readonly path: string;
  readonly intervalMs: number;
  readonly cadenceLabel: string;
  readonly productionCadenceLabel: string;
  readonly runAtBoot: boolean;
  readonly runsWithoutOptIn: boolean;
};

export const DEV_CRON_JOBS: readonly DevCronJob[] = [
  {
    path: "/cron/bootstrap-repo-sync-states",
    intervalMs: 5 * 60 * 1000,
    cadenceLabel: "5m",
    productionCadenceLabel: "hourly",
    runAtBoot: true,
    runsWithoutOptIn: false,
  },
  {
    path: "/cron/reconcile-pull-requests",
    intervalMs: 2 * 60 * 1000,
    cadenceLabel: "2m",
    productionCadenceLabel: "*/15m",
    runAtBoot: false,
    runsWithoutOptIn: false,
  },
  {
    path: "/cron/refresh-branch-analytics-rollups",
    intervalMs: 5 * 60 * 1000,
    cadenceLabel: "5m",
    productionCadenceLabel: "*/5m",
    runAtBoot: false,
    runsWithoutOptIn: false,
  },
  {
    path: "/cron/drain-stored-values",
    intervalMs: 60 * 1000,
    cadenceLabel: "1m",
    productionCadenceLabel:
      "0,2,4-8,10,12,14-20,22-26,28-32,34-38,40-50,52-59 * * * *",
    runAtBoot: false,
    runsWithoutOptIn: true,
  },
];

export type DevCronPlan =
  | { readonly enabled: false; readonly reason: DevCronDisabledReason }
  | {
      readonly enabled: true;
      readonly databaseHost: string;
      readonly optedIn: boolean;
    };

function resolveLocalDatabaseHost(
  databaseUrl: string | undefined
): string | null {
  if (!databaseUrl) {
    return null;
  }
  try {
    const parsed = new URL(databaseUrl);
    const [first, ...rest] = parsed.searchParams
      .getAll("host")
      .flatMap((value) => value.split(","));
    if (first === undefined) {
      return isLocalHost(parsed.hostname) ? unbracket(parsed.hostname) : null;
    }
    if (!(isLocalHost(first) && rest.every(isLocalHost))) {
      return null;
    }
    return unbracket(first);
  } catch {
    return null;
  }
}

function isLocalHost(host: string): boolean {
  if (host.startsWith(UNIX_SOCKET_HOST_PREFIX)) {
    return true;
  }
  return LOCAL_DATABASE_HOSTNAMES.has(unbracket(host).toLowerCase());
}

export function resolveDevCronPlan(
  env: NodeJS.ProcessEnv = process.env
): DevCronPlan {
  const flag = env[DEV_CRON_ENABLE_ENV_VAR];
  if (flag === DEV_CRON_OPT_OUT_VALUE) {
    return { enabled: false, reason: DevCronDisabledReason.OptedOut };
  }
  if (env.NODE_ENV === "production") {
    return { enabled: false, reason: DevCronDisabledReason.ProductionRuntime };
  }
  const databaseHost = resolveLocalDatabaseHost(env.DATABASE_URL);
  if (databaseHost === null) {
    return { enabled: false, reason: DevCronDisabledReason.NonLocalDatabase };
  }
  return {
    enabled: true,
    databaseHost,
    optedIn: flag === DEV_CRON_ENABLE_VALUE,
  };
}

function resolveCronSecret(): string {
  const existing = process.env.CRON_SECRET;
  if (existing) {
    return existing;
  }
  const minted = randomBytes(32).toString("hex");
  process.env.CRON_SECRET = minted;
  return minted;
}

export type DevCronSchedulerHandle = {
  stop: () => void;
};

export type DevCronListenAddress =
  | { readonly address: string; readonly port: number; readonly family: string }
  | string
  | null;

type StartDevCronSchedulerOptions = {
  readonly address: DevCronListenAddress;
  readonly fallbackPort: number;
  readonly jobs?: readonly DevCronJob[];
  readonly fetchImpl?: typeof fetch;
  readonly env?: NodeJS.ProcessEnv;
};

export function resolveLoopbackOrigin(
  address: DevCronListenAddress,
  fallbackPort: number
): string {
  if (address === null || typeof address === "string") {
    return `http://127.0.0.1:${fallbackPort}`;
  }
  const isIpv6 = address.family === "IPv6" || address.address.includes(":");
  if (!isIpv6) {
    const host = address.address === "0.0.0.0" ? "127.0.0.1" : address.address;
    return `http://${host}:${address.port}`;
  }
  const bare = unbracket(address.address);
  const host = bare === "::" ? "::1" : bare;
  return `http://[${host}]:${address.port}`;
}

export function startDevCronScheduler(
  options: StartDevCronSchedulerOptions
): DevCronSchedulerHandle {
  const env = options.env ?? process.env;
  const plan = resolveDevCronPlan(env);
  if (!plan.enabled) {
    logDisabled(plan.reason);
    return { stop: noop };
  }
  const jobs = (options.jobs ?? DEV_CRON_JOBS).filter(
    (job) => plan.optedIn || job.runsWithoutOptIn
  );
  const runner = createJobRunner({
    fetchImpl: options.fetchImpl ?? fetch,
    origin: resolveLoopbackOrigin(options.address, options.fallbackPort),
  });
  logEnabled(jobs, plan.databaseHost);
  return armJobs(jobs, runner);
}

function noop(): void {}

function logDisabled(reason: DevCronDisabledReason): void {
  if (reason === DevCronDisabledReason.OptedOut) {
    return;
  }
  log.warn(`${DEV_CRON_LOG_PREFIX} refused to start`, { reason });
}

function logEnabled(jobs: readonly DevCronJob[], databaseHost: string): void {
  const schedule = jobs
    .map(
      (job) =>
        `${job.path} every ${job.cadenceLabel} (prod: ${job.productionCadenceLabel})`
    )
    .join(", ");
  log.info(
    `${DEV_CRON_LOG_PREFIX} ENABLED — DEV CADENCE, NOT PROD. ${schedule}. Database: ${databaseHost}.`
  );
}

type JobRunner = (job: DevCronJob) => Promise<void>;

export const TICK_TIMEOUT_MS = 300_000;

function createJobRunner({
  fetchImpl,
  origin,
}: {
  fetchImpl: typeof fetch;
  origin: string;
}): JobRunner {
  return async (job: DevCronJob) => {
    const cadence = `every ${job.cadenceLabel} — DEV CADENCE, NOT PROD`;
    try {
      const response = await fetchImpl(`${origin}${job.path}`, {
        headers: { authorization: `Bearer ${resolveCronSecret()}` },
        signal: AbortSignal.timeout(TICK_TIMEOUT_MS),
      });
      const body = summarizeBody(await response.text());
      if (response.ok) {
        log.info(`${DEV_CRON_LOG_PREFIX} ${job.path} (${cadence}) — ${body}`);
        return;
      }
      log.warn(
        `${DEV_CRON_LOG_PREFIX} ${job.path} (${cadence}) — HTTP ${response.status}: ${body}`,
        { remedy: remedyForStatus(response.status, body) }
      );
    } catch (error) {
      log.warn(
        `${DEV_CRON_LOG_PREFIX} ${job.path} (${cadence}) — request failed`,
        { error: error instanceof Error ? error.message : String(error) }
      );
    }
  };
}

const MISSING_CRON_SECRET_BODY = "Internal Server Error";

const LOGGED_BODY_MAX_CHARS = 200;

function summarizeBody(body: string): string {
  const trimmed = body.trim();
  return trimmed.length > LOGGED_BODY_MAX_CHARS
    ? `${trimmed.slice(0, LOGGED_BODY_MAX_CHARS)}…`
    : trimmed;
}

function remedyForStatus(status: number, body: string): string | undefined {
  if (status === 500 && body.startsWith(MISSING_CRON_SECRET_BODY)) {
    return `Set CRON_SECRET in local.env — the value ${DEV_CRON_LOG_PREFIX} minted did not reach the route.`;
  }
  if (status === 404) {
    return "The route moved or was retired; update DEV_CRON_JOBS.";
  }
  return undefined;
}

function armJobs(
  jobs: readonly DevCronJob[],
  runner: JobRunner
): DevCronSchedulerHandle {
  const timers = new Set<ReturnType<typeof setTimeout>>();
  let stopped = false;

  const arm = (job: DevCronJob, delayMs: number) => {
    const timer = setTimeout(() => {
      timers.delete(timer);
      runner(job)
        .catch(noop)
        .finally(() => {
          if (!stopped) {
            arm(job, job.intervalMs);
          }
        });
    }, delayMs);
    timer.unref?.();
    timers.add(timer);
  };

  for (const job of jobs) {
    arm(job, job.runAtBoot ? 0 : job.intervalMs);
  }

  return {
    stop: () => {
      stopped = true;
      for (const timer of timers) {
        clearTimeout(timer);
      }
      timers.clear();
    },
  };
}
