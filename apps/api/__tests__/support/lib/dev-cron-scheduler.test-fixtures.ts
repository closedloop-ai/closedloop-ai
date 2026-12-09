import type { DevCronJob } from "@/lib/dev-cron-scheduler";
import { DEV_CRON_ENABLE_ENV_VAR } from "@/lib/dev-cron-scheduler";

export const LOCAL_DATABASE_URL =
  "postgresql://postgres:postgres@localhost:5432/cl";

export const OPTED_IN = "1";

export const MINTED_SECRET_PATTERN = /^[0-9a-f]{64}$/;

export function env(
  overrides: Partial<NodeJS.ProcessEnv> = {}
): NodeJS.ProcessEnv {
  return {
    NODE_ENV: "development",
    [DEV_CRON_ENABLE_ENV_VAR]: OPTED_IN,
    DATABASE_URL: LOCAL_DATABASE_URL,
    ...overrides,
  };
}

export const BOOT_JOB: DevCronJob = {
  path: "/cron/boot-job",
  intervalMs: 1000,
  cadenceLabel: "1s",
  productionCadenceLabel: "hourly",
  runAtBoot: true,
  runsWithoutOptIn: false,
};

export const INTERVAL_JOB: DevCronJob = {
  path: "/cron/interval-job",
  intervalMs: 500,
  cadenceLabel: "500ms",
  productionCadenceLabel: "quarter-hourly",
  runAtBoot: false,
  runsWithoutOptIn: false,
};

export function okResponse(body = "OK: swept 1"): Response {
  return new Response(body, { status: 200 });
}
