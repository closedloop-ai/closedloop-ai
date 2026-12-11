import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it, vi } from "vitest";
import {
  env,
  LOCAL_DATABASE_URL,
} from "@/__tests__/support/lib/dev-cron-scheduler.test-fixtures";
import {
  DEV_CRON_ENABLE_ENV_VAR,
  DEV_CRON_JOBS,
  DevCronDisabledReason,
  resolveDevCronPlan,
  resolveLoopbackOrigin,
} from "../dev-cron-scheduler";

const EVERY_N_MINUTES_SCHEDULE = /^\*\/(\d+) \* \* \* \*$/;
const HOURLY_SCHEDULE = /^\d+ \* \* \* \*$/;

describe("resolveDevCronPlan — the guard (ISS-8152, ISS-13964)", () => {
  it("refuses to run under NODE_ENV=production even when opted in on a local database", () => {
    const plan = resolveDevCronPlan(env({ NODE_ENV: "production" }));

    expect(plan.enabled).toBe(false);
    expect(plan).toMatchObject({
      reason: DevCronDisabledReason.ProductionRuntime,
    });
  });

  it("runs without the opt-in, but only the jobs that need none", () => {
    const withoutOptIn = env();
    Reflect.deleteProperty(withoutOptIn, DEV_CRON_ENABLE_ENV_VAR);

    expect(resolveDevCronPlan(withoutOptIn)).toMatchObject({
      enabled: true,
      optedIn: false,
    });
    expect(resolveDevCronPlan(env())).toMatchObject({
      enabled: true,
      optedIn: true,
    });
  });

  it("does not read a value other than the sanctioned one as the opt-in", () => {
    expect(
      resolveDevCronPlan(env({ [DEV_CRON_ENABLE_ENV_VAR]: "true" }))
    ).toMatchObject({ enabled: true, optedIn: false });
  });

  it("turns every job off for CL_DEV_CRON=0", () => {
    expect(resolveDevCronPlan(env({ [DEV_CRON_ENABLE_ENV_VAR]: "0" }))).toEqual(
      { enabled: false, reason: DevCronDisabledReason.OptedOut }
    );
  });

  it("guards the jobs that need no opt-in by runtime and database too", () => {
    const withoutOptIn = env();
    Reflect.deleteProperty(withoutOptIn, DEV_CRON_ENABLE_ENV_VAR);

    expect(
      resolveDevCronPlan({ ...withoutOptIn, NODE_ENV: "production" })
    ).toMatchObject({
      enabled: false,
      reason: DevCronDisabledReason.ProductionRuntime,
    });
    expect(
      resolveDevCronPlan({
        ...withoutOptIn,
        DATABASE_URL: "postgresql://a:b@db.stage.example.com:5432/cl",
      })
    ).toMatchObject({
      enabled: false,
      reason: DevCronDisabledReason.NonLocalDatabase,
    });
  });

  it("refuses a non-local database, so a stack repointed at stage cannot write to it", () => {
    const plan = resolveDevCronPlan(
      env({
        DATABASE_URL:
          "postgresql://app:secret@db.stage.example.com:5432/closedloop",
      })
    );

    expect(plan).toMatchObject({
      enabled: false,
      reason: DevCronDisabledReason.NonLocalDatabase,
    });
  });

  it("fails closed on an absent or unparseable DATABASE_URL", () => {
    const absent = env();
    Reflect.deleteProperty(absent, "DATABASE_URL");

    expect(resolveDevCronPlan(absent)).toMatchObject({
      enabled: false,
      reason: DevCronDisabledReason.NonLocalDatabase,
    });
    expect(
      resolveDevCronPlan(env({ DATABASE_URL: "not a url" }))
    ).toMatchObject({
      enabled: false,
      reason: DevCronDisabledReason.NonLocalDatabase,
    });
  });

  it("does not accept a remote host that merely begins with a loopback name", () => {
    expect(
      resolveDevCronPlan(
        env({ DATABASE_URL: "postgresql://a:b@localhost.stage.example.com/cl" })
      )
    ).toMatchObject({
      enabled: false,
      reason: DevCronDisabledReason.NonLocalDatabase,
    });
  });

  it("reads the host by parsing, so an '@' in the password cannot fake a remote host", () => {
    expect(
      resolveDevCronPlan(
        env({ DATABASE_URL: "postgresql://user:p@ss@localhost:5432/cl" })
      )
    ).toMatchObject({ enabled: true, databaseHost: "localhost" });
  });

  it("reads the host by parsing, so a loopback name in the password cannot fake a local host", () => {
    expect(
      resolveDevCronPlan(
        env({
          DATABASE_URL: "postgresql://user:localhost@stage.example.com/cl",
        })
      )
    ).toMatchObject({
      enabled: false,
      reason: DevCronDisabledReason.NonLocalDatabase,
    });
  });

  it("accepts every spelling of this machine", () => {
    for (const [url, host] of [
      [LOCAL_DATABASE_URL, "localhost"],
      ["postgresql://a:b@127.0.0.1:5432/cl", "127.0.0.1"],
      ["postgresql://a:b@[::1]:5432/cl", "::1"],
    ] as const) {
      expect(resolveDevCronPlan(env({ DATABASE_URL: url }))).toMatchObject({
        enabled: true,
        databaseHost: host,
      });
    }
  });

  it("refuses a `host` connection parameter that overrides a local authority", () => {
    expect(
      resolveDevCronPlan(
        env({
          DATABASE_URL:
            "postgresql://a:b@localhost:5432/cl?host=db.stage.example.com",
        })
      )
    ).toMatchObject({
      enabled: false,
      reason: DevCronDisabledReason.NonLocalDatabase,
    });
  });

  it("judges the `host` parameter itself when it is present", () => {
    expect(
      resolveDevCronPlan(
        env({
          DATABASE_URL:
            "postgresql://a:b@db.stage.example.com:5432/cl?host=127.0.0.1",
        })
      )
    ).toMatchObject({ enabled: true, databaseHost: "127.0.0.1" });
  });

  it("requires every entry of a comma-separated `host` list to be local", () => {
    expect(
      resolveDevCronPlan(
        env({
          DATABASE_URL:
            "postgresql://a:b@localhost:5432/cl?host=localhost,db.stage.example.com",
        })
      )
    ).toMatchObject({
      enabled: false,
      reason: DevCronDisabledReason.NonLocalDatabase,
    });
    expect(
      resolveDevCronPlan(
        env({
          DATABASE_URL:
            "postgresql://a:b@localhost:5432/cl?host=localhost,127.0.0.1",
        })
      )
    ).toMatchObject({ enabled: true });
  });

  it("judges EVERY `host` parameter, because the driver takes the last one", () => {
    expect(
      resolveDevCronPlan(
        env({
          DATABASE_URL:
            "postgresql://a:b@localhost:5432/cl?host=localhost&host=db.stage.example.com",
        })
      )
    ).toMatchObject({
      enabled: false,
      reason: DevCronDisabledReason.NonLocalDatabase,
    });
    expect(
      resolveDevCronPlan(
        env({
          DATABASE_URL:
            "postgresql://a:b@localhost:5432/cl?host=db.stage.example.com&host=localhost",
        })
      )
    ).toMatchObject({
      enabled: false,
      reason: DevCronDisabledReason.NonLocalDatabase,
    });
  });

  it("accepts a local host whatever case it is written in", () => {
    expect(
      resolveDevCronPlan(
        env({ DATABASE_URL: "postgresql://a:b@LOCALHOST:5432/cl" })
      )
    ).toMatchObject({ enabled: true, databaseHost: "LOCALHOST" });
  });

  it("accepts a Unix-socket host, which has no network peer to reach", () => {
    expect(
      resolveDevCronPlan(
        env({
          DATABASE_URL:
            "postgresql://a:b@localhost:5432/cl?host=/var/run/postgresql",
        })
      )
    ).toMatchObject({ enabled: true });
  });
});

describe("the opt-in variable is one name across three files (ISS-8152)", () => {
  it("matches what `just dev-cron` sets and what local.env.example documents", () => {
    const justfile = readFileSync(
      resolve(import.meta.dirname, "../../../../justfile"),
      "utf8"
    );

    expect(DEV_CRON_ENABLE_ENV_VAR).toBe("CL_DEV_CRON");
    expect(justfile).toContain(`${DEV_CRON_ENABLE_ENV_VAR}=1`);
  });
});

describe("resolveLoopbackOrigin (ISS-8152)", () => {
  it("translates a wildcard bind to the loopback of its own family", () => {
    expect(
      resolveLoopbackOrigin(
        { address: "0.0.0.0", port: 3002, family: "IPv4" },
        9999
      )
    ).toBe("http://127.0.0.1:3002");
    expect(
      resolveLoopbackOrigin({ address: "::", port: 3002, family: "IPv6" }, 9999)
    ).toBe("http://[::1]:3002");
  });

  it("uses the address the server actually bound", () => {
    expect(
      resolveLoopbackOrigin(
        { address: "::1", port: 3002, family: "IPv6" },
        9999
      )
    ).toBe("http://[::1]:3002");
    expect(
      resolveLoopbackOrigin(
        { address: "127.0.0.1", port: 4123, family: "IPv4" },
        9999
      )
    ).toBe("http://127.0.0.1:4123");
  });

  it("falls back when the server reports no callable address", () => {
    expect(resolveLoopbackOrigin(null, 9999)).toBe("http://127.0.0.1:9999");
    expect(resolveLoopbackOrigin("/tmp/api.sock", 9999)).toBe(
      "http://127.0.0.1:9999"
    );
  });

  it("leaves a non-loopback bind alone instead of rewriting it to loopback", () => {
    expect(
      resolveLoopbackOrigin(
        { address: "192.168.1.5", port: 3002, family: "IPv4" },
        9999
      )
    ).toBe("http://192.168.1.5:3002");
    expect(
      resolveLoopbackOrigin(
        { address: "fe80::1", port: 3002, family: "IPv6" },
        9999
      )
    ).toBe("http://[fe80::1]:3002");
  });

  it("brackets an IPv6 address even when the family string does not say IPv6", () => {
    expect(
      resolveLoopbackOrigin({ address: "::1", port: 3002, family: "" }, 9999)
    ).toBe("http://[::1]:3002");
  });
});

describe("import-time inertness (ISS-8152)", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("does nothing until it is called", async () => {
    const before = process.env.CRON_SECRET;
    vi.resetModules();
    const loaded = await import("../dev-cron-scheduler");

    expect(vi.getTimerCount()).toBe(0);
    expect(process.env.CRON_SECRET).toBe(before);
    expect(typeof loaded.startDevCronScheduler).toBe("function");
  });
});

describe("the shipped job table (ISS-8152)", () => {
  it("bootstraps repo sync states before it reconciles pull requests", () => {
    expect(DEV_CRON_JOBS.map((job) => job.path)).toEqual([
      "/cron/bootstrap-repo-sync-states",
      "/cron/reconcile-pull-requests",
      "/cron/refresh-branch-analytics-rollups",
      "/cron/drain-stored-values",
    ]);
  });

  it("needs the opt-in for every job but the stored-value drain (ISS-13964)", () => {
    expect(
      DEV_CRON_JOBS.filter((job) => job.runsWithoutOptIn).map((job) => job.path)
    ).toEqual(["/cron/drain-stored-values"]);
  });

  it("runs only the cheap bootstrap job at boot", () => {
    expect(DEV_CRON_JOBS.filter((job) => job.runAtBoot)).toHaveLength(1);
    expect(DEV_CRON_JOBS.find((job) => job.runAtBoot)?.path).toBe(
      "/cron/bootstrap-repo-sync-states"
    );
  });

  it("keeps every development cadence faster than nothing and slower than a hammer", () => {
    for (const job of DEV_CRON_JOBS) {
      expect(job.intervalMs).toBeGreaterThanOrEqual(60_000);
      expect(job.intervalMs).toBeLessThanOrEqual(15 * 60_000);
    }
  });

  it("schedules paths production actually registers, at the cadence it claims", () => {
    const crons = JSON.parse(
      readFileSync(resolve(import.meta.dirname, "../../vercel.json"), "utf8")
    ).crons as { path: string; schedule: string }[];

    for (const job of DEV_CRON_JOBS) {
      const registered = crons.find((cron) => cron.path === job.path);
      expect(
        registered,
        `${job.path} is not registered in vercel.json`
      ).toBeDefined();
      expect(
        describeCronSchedule(registered?.schedule ?? ""),
        `${job.path} label disagrees with vercel.json`
      ).toBe(job.productionCadenceLabel);
    }
  });
});

function describeCronSchedule(schedule: string): string {
  const everyNMinutes = EVERY_N_MINUTES_SCHEDULE.exec(schedule);
  if (everyNMinutes) {
    return `*/${everyNMinutes[1]}m`;
  }
  return HOURLY_SCHEDULE.test(schedule) ? "hourly" : schedule;
}
