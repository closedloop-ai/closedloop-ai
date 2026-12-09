import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const API_VERCEL_CONFIG_PATH = join(process.cwd(), "vercel.json");
const DRAIN_CHECK_RUN_RETRIES_PATH = "/cron/drain-check-run-retries";
const DRAIN_BRANCH_MATERIALIZATION_RETRIES_PATH =
  "/cron/drain-branch-materialization-retries";
const REFRESH_BRANCH_ANALYTICS_ROLLUPS_PATH =
  "/cron/refresh-branch-analytics-rollups";
const RECONCILE_STALE_SESSIONS_PATH = "/cron/reconcile-stale-sessions";
const SESSION_INGESTION_HEALTH_PATH = "/cron/sample-session-ingestion-health";
const MERGE_QUEUE_STALL_PATH = "/cron/sample-merge-queue-stall";
const BOOTSTRAP_REPO_SYNC_STATES_PATH = "/cron/bootstrap-repo-sync-states";
const AUDIT_DATA_INVARIANTS_PATH = "/cron/audit-data-invariants";
const ORPHANED_CHUNK_MARKER_SWEEP_PATH = "/cron/sweep-orphaned-chunk-markers";
const CLEANUP_PHANTOM_SESSIONS_PATH = "/cron/cleanup-phantom-sessions";

const RETIRED_SWEEP_DOC_SYNC_STATE_PATH = "/cron/sweep-doc-sync-state";
const CLEANUP_OBSERVATION_RECEIPTS_PATH =
  "/cron/cleanup-repository-default-observation-receipts";
const DRAIN_DOC_SYNC_REQUESTS_PATH = "/cron/drain-doc-sync-requests";

const RETIRED_DRAIN_COMMENT_REANCHORS_PATH = "/cron/drain-comment-reanchors";
const REFRESH_STALE_ALLOCATIONS_PATH = "/cron/refresh-stale-allocations";

const RETIRED_SWEEP_ALLOCATION_DISAGREEMENT_PATH =
  "/cron/sweep-allocation-disagreement";
/** ISS-13964 (PLN-2267 P9b) retired ISS-13638's refresh and deleted its route. */
const RETIRED_REFRESH_BRANCH_LIST_PROJECTIONS_PATH =
  "/cron/refresh-branch-list-projections";
const DRAIN_STORED_VALUES_PATH = "/cron/drain-stored-values";
const RETRY_PARKED_ALLOCATIONS_PATH = "/cron/retry-parked-allocations";
const SWEEP_COMMENT_ATTACHMENT_DRAFTS_PATH =
  "/cron/sweep-comment-attachment-drafts";
const SWEEP_HOUR = 5;

const RETIRED_LOOP_CRON_PATHS = [
  "/cron/timeout-loops",
  "/cron/sample-heartbeat-lag",
  "/cron/drain-pr-materialization-retries",
  "/cron/cleanup-loop-state",
  "/cron/run-cloud-routines",
];

const UNSCHEDULED_ISS_12780_CRON_PATHS = [
  "/cron/backfill-orphan-transcripts",
  "/cron/reconcile-attachment-rows",
];

const RETIRED_COMMAND_CRON_PATHS = [
  "/cron/sample-command-queue-depth",
  "/cron/drain-idle-command-queues",
  "/cron/sweep-unacked-commands",
];

const CRON_MINUTE_STEP_PATTERN = /^(?:\*|(\d+)-\d+)\/(\d+)$/;

const CRON_MINUTE_RANGE_PATTERN = /^(\d+)-(\d+)$/;

function minutesFiredInHour(minuteField: string): number[] {
  if (minuteField.includes(",")) {
    return minuteField.split(",").flatMap(minutesFiredInHour);
  }
  const range = CRON_MINUTE_RANGE_PATTERN.exec(minuteField);
  if (range) {
    const [first, last] = [Number(range[1]), Number(range[2])];
    return Array.from({ length: last - first + 1 }, (_, i) => first + i);
  }
  if (minuteField === "*") {
    return Array.from({ length: 60 }, (_, minute) => minute);
  }
  const step = CRON_MINUTE_STEP_PATTERN.exec(minuteField);
  if (!step) {
    return [Number(minuteField)];
  }
  const start = step[1] === undefined ? 0 : Number(step[1]);
  const every = Number(step[2]);
  const minutes: number[] = [];
  for (let minute = start; minute < 60; minute += every) {
    minutes.push(minute);
  }
  return minutes;
}

describe("api vercel cron manifest", () => {
  it("schedules the check_run retry drain route", () => {
    const config = JSON.parse(readFileSync(API_VERCEL_CONFIG_PATH, "utf8")) as {
      crons?: Array<{ path?: string; schedule?: string }>;
    };

    const cron = config.crons?.find(
      (candidate) => candidate.path === DRAIN_CHECK_RUN_RETRIES_PATH
    );

    expect(cron).toEqual({
      path: DRAIN_CHECK_RUN_RETRIES_PATH,
      schedule: "*/10 * * * *",
    });
  });

  it("schedules the Branch materialization retry drain route", () => {
    const config = JSON.parse(readFileSync(API_VERCEL_CONFIG_PATH, "utf8")) as {
      crons?: Array<{ path?: string; schedule?: string }>;
    };
    const cron = config.crons?.find(
      (candidate) =>
        candidate.path === DRAIN_BRANCH_MATERIALIZATION_RETRIES_PATH
    );

    expect(cron).toEqual({
      path: DRAIN_BRANCH_MATERIALIZATION_RETRIES_PATH,
      schedule: "*/5 * * * *",
    });
  });

  it("schedules the Branch analytics rollup refresh within the lag ceiling", () => {
    const config = JSON.parse(readFileSync(API_VERCEL_CONFIG_PATH, "utf8")) as {
      crons?: Array<{ path?: string; schedule?: string }>;
    };
    const cron = config.crons?.find(
      (candidate) => candidate.path === REFRESH_BRANCH_ANALYTICS_ROLLUPS_PATH
    );

    expect(cron).toEqual({
      path: REFRESH_BRANCH_ANALYTICS_ROLLUPS_PATH,
      schedule: "*/5 * * * *",
    });
  });

  it("schedules the stale session reconciliation route hourly", () => {
    const config = JSON.parse(readFileSync(API_VERCEL_CONFIG_PATH, "utf8")) as {
      crons?: Array<{ path?: string; schedule?: string }>;
    };

    const cron = config.crons?.find(
      (candidate) => candidate.path === RECONCILE_STALE_SESSIONS_PATH
    );

    expect(cron).toEqual({
      path: RECONCILE_STALE_SESSIONS_PATH,
      schedule: "17 * * * *",
    });
  });

  it("schedules the session ingestion health sampler (ISS-4543)", () => {
    const config = JSON.parse(readFileSync(API_VERCEL_CONFIG_PATH, "utf8")) as {
      crons?: Array<{ path?: string; schedule?: string }>;
    };

    const cron = config.crons?.find(
      (candidate) => candidate.path === SESSION_INGESTION_HEALTH_PATH
    );

    expect(cron).toEqual({
      path: SESSION_INGESTION_HEALTH_PATH,
      schedule: "*/15 * * * *",
    });
  });

  it("schedules the merge-queue stall sampler every 5 minutes (ISS-4450)", () => {
    const config = JSON.parse(readFileSync(API_VERCEL_CONFIG_PATH, "utf8")) as {
      crons?: Array<{ path?: string; schedule?: string }>;
    };

    const cron = config.crons?.find(
      (candidate) => candidate.path === MERGE_QUEUE_STALL_PATH
    );

    expect(cron).toEqual({
      path: MERGE_QUEUE_STALL_PATH,
      schedule: "*/5 * * * *",
    });
  });

  it("schedules the bootstrap-repo-sync-states route hourly at :37 (ISS-5091)", () => {
    const config = JSON.parse(readFileSync(API_VERCEL_CONFIG_PATH, "utf8")) as {
      crons?: Array<{ path?: string; schedule?: string }>;
    };

    const cron = config.crons?.find(
      (candidate) => candidate.path === BOOTSTRAP_REPO_SYNC_STATES_PATH
    );

    expect(cron).toEqual({
      path: BOOTSTRAP_REPO_SYNC_STATES_PATH,
      schedule: "37 * * * *",
    });
  });
  it("schedules the orphaned chunk-marker sweep AFTER the phantom purge (ISS-8602)", () => {
    const config = JSON.parse(readFileSync(API_VERCEL_CONFIG_PATH, "utf8")) as {
      crons?: Array<{ path?: string; schedule?: string }>;
    };

    const sweep = config.crons?.find(
      (candidate) => candidate.path === ORPHANED_CHUNK_MARKER_SWEEP_PATH
    );
    const phantomPurge = config.crons?.find(
      (candidate) => candidate.path === CLEANUP_PHANTOM_SESSIONS_PATH
    );

    expect(sweep).toEqual({
      path: ORPHANED_CHUNK_MARKER_SWEEP_PATH,
      schedule: "13 5 * * *",
    });

    const instantOf = (schedule?: string) => {
      const [minute, hour] = (schedule ?? "").split(" ");
      return Number(hour) * 60 + Number(minute);
    };
    expect(instantOf(sweep?.schedule)).toBeGreaterThan(
      instantOf(phantomPurge?.schedule)
    );
  });

  it("keeps the chunk-marker sweep off the stale-session reaper's minute (ISS-8602, review: marisolashgrove)", () => {
    const config = JSON.parse(readFileSync(API_VERCEL_CONFIG_PATH, "utf8")) as {
      crons?: Array<{ path?: string; schedule?: string }>;
    };

    const sweep = config.crons?.find(
      (candidate) => candidate.path === ORPHANED_CHUNK_MARKER_SWEEP_PATH
    );
    const reaper = config.crons?.find(
      (candidate) => candidate.path === RECONCILE_STALE_SESSIONS_PATH
    );

    const minuteOf = (schedule?: string) => (schedule ?? "").split(" ")[0];
    expect(reaper?.schedule).toBe("17 * * * *");
    expect(minuteOf(sweep?.schedule)).not.toBe(minuteOf(reaper?.schedule));
  });

  it("puts the chunk-marker sweep on a minute of its hour nothing else fires on (ISS-8602, review: marisolashgrove)", () => {
    const config = JSON.parse(readFileSync(API_VERCEL_CONFIG_PATH, "utf8")) as {
      crons?: Array<{ path?: string; schedule?: string }>;
    };

    const sweep = config.crons?.find(
      (candidate) => candidate.path === ORPHANED_CHUNK_MARKER_SWEEP_PATH
    );
    const [sweepMinuteField, sweepHourField] = (sweep?.schedule ?? "").split(
      " "
    );
    expect(sweepHourField).toBe(String(SWEEP_HOUR));

    const coFiring = (config.crons ?? [])
      .filter(
        (candidate) => candidate.path !== ORPHANED_CHUNK_MARKER_SWEEP_PATH
      )
      .filter((candidate) => {
        const [minuteField, hourField] = (candidate.schedule ?? "").split(" ");
        if (hourField !== "*" && Number(hourField) !== SWEEP_HOUR) {
          return false;
        }
        return minutesFiredInHour(minuteField).includes(
          Number(sweepMinuteField)
        );
      })
      .map((candidate) => candidate.path);

    expect(coFiring).toEqual([]);
  });

  it("schedules the data invariant audit daily (ISS-4752)", () => {
    const config = JSON.parse(readFileSync(API_VERCEL_CONFIG_PATH, "utf8")) as {
      crons?: Array<{ path?: string; schedule?: string }>;
    };

    const cron = config.crons?.find(
      (candidate) => candidate.path === AUDIT_DATA_INVARIANTS_PATH
    );

    expect(cron).toEqual({
      path: AUDIT_DATA_INVARIANTS_PATH,
      schedule: "23 3 * * *",
    });
  });

  it("no longer schedules the doc-sync stored-state sweep (PLN-2245 M4)", () => {
    const config = JSON.parse(readFileSync(API_VERCEL_CONFIG_PATH, "utf8")) as {
      crons?: Array<{ path?: string; schedule?: string }>;
    };

    expect(
      config.crons?.some(
        (candidate) => candidate.path === RETIRED_SWEEP_DOC_SYNC_STATE_PATH
      )
    ).toBe(false);
  });
  it("schedules the observation-receipt retention sweep daily, alone on its minute (ISS-12780)", () => {
    const config = JSON.parse(readFileSync(API_VERCEL_CONFIG_PATH, "utf8")) as {
      crons?: Array<{ path?: string; schedule?: string }>;
    };

    const cron = config.crons?.find(
      (candidate) => candidate.path === CLEANUP_OBSERVATION_RECEIPTS_PATH
    );
    expect(cron).toEqual({
      path: CLEANUP_OBSERVATION_RECEIPTS_PATH,
      schedule: "1 1 * * *",
    });

    const coFiring = (config.crons ?? [])
      .filter(
        (candidate) => candidate.path !== CLEANUP_OBSERVATION_RECEIPTS_PATH
      )
      .filter((candidate) => {
        const [minuteField, hourField] = (candidate.schedule ?? "").split(" ");
        return (
          (hourField === "*" || Number(hourField) === 1) &&
          minutesFiredInHour(minuteField).includes(1)
        );
      })
      .map((candidate) => candidate.path);
    expect(coFiring).toEqual([]);
  });
  it("schedules the doc-sync request drain every five minutes, and nothing at its old path (PLN-2187 T-4.2, operator 2026-10-26, PLN-2245 T-1.3)", () => {
    const config = JSON.parse(readFileSync(API_VERCEL_CONFIG_PATH, "utf8")) as {
      crons?: Array<{ path?: string; schedule?: string }>;
    };

    const cron = config.crons?.find(
      (candidate) => candidate.path === DRAIN_DOC_SYNC_REQUESTS_PATH
    );

    expect(cron).toEqual({
      path: DRAIN_DOC_SYNC_REQUESTS_PATH,
      schedule: "*/5 * * * *",
    });
    expect(
      config.crons?.some(
        (candidate) => candidate.path === RETIRED_DRAIN_COMMENT_REANCHORS_PATH
      )
    ).toBe(false);
  });
  it("schedules the stale-allocation refresh six times an hour (ISS-13513 AC-6)", () => {
    const config = JSON.parse(readFileSync(API_VERCEL_CONFIG_PATH, "utf8")) as {
      crons?: Array<{ path?: string; schedule?: string }>;
    };

    const cron = config.crons?.find(
      (candidate) => candidate.path === REFRESH_STALE_ALLOCATIONS_PATH
    );

    expect(cron).toEqual({
      path: REFRESH_STALE_ALLOCATIONS_PATH,
      schedule: "3,11,21,27,39,51 * * * *",
    });
  });

  it("keeps the stale-allocation refresh off every other cron's minute (ISS-13513 AC-6)", () => {
    const config = JSON.parse(readFileSync(API_VERCEL_CONFIG_PATH, "utf8")) as {
      crons?: Array<{ path?: string; schedule?: string }>;
    };

    const cron = config.crons?.find(
      (candidate) => candidate.path === REFRESH_STALE_ALLOCATIONS_PATH
    );

    const refreshMinutes = minutesFiredInHour(
      (cron?.schedule ?? "").split(" ")[0] ?? ""
    );
    expect(refreshMinutes).toEqual([3, 11, 21, 27, 39, 51]);

    const coFiring = (config.crons ?? [])
      .filter((candidate) => candidate.path !== REFRESH_STALE_ALLOCATIONS_PATH)
      .filter((candidate) => {
        const minutes = minutesFiredInHour(
          (candidate.schedule ?? "").split(" ")[0] ?? ""
        );
        return refreshMinutes.some((minute) => minutes.includes(minute));
      })
      .map((candidate) => candidate.path);

    expect(coFiring).toEqual([]);
  });

  it("schedules the parked-allocation retry alone on its minute (ISS-14326 AC-8)", () => {
    const config = JSON.parse(readFileSync(API_VERCEL_CONFIG_PATH, "utf8")) as {
      crons?: Array<{ path?: string; schedule?: string }>;
    };

    const cron = config.crons?.find(
      (candidate) => candidate.path === RETRY_PARKED_ALLOCATIONS_PATH
    );

    expect(cron?.schedule).toBe("9 * * * *");

    const minutes = minutesFiredInHour(
      (cron?.schedule ?? "").split(" ")[0] ?? ""
    );
    const coFiring = (config.crons ?? [])
      .filter((candidate) => candidate.path !== RETRY_PARKED_ALLOCATIONS_PATH)
      .filter((candidate) =>
        minutesFiredInHour((candidate.schedule ?? "").split(" ")[0] ?? "").some(
          (minute) => minutes.includes(minute)
        )
      )
      .map((candidate) => candidate.path);

    expect(coFiring).toEqual([]);
  });

  it("schedules the comment attachment draft sweep hourly, alone on its minute (ISS-14804)", () => {
    const config = JSON.parse(readFileSync(API_VERCEL_CONFIG_PATH, "utf8")) as {
      crons?: Array<{ path?: string; schedule?: string }>;
    };

    const cron = config.crons?.find(
      (candidate) => candidate.path === SWEEP_COMMENT_ATTACHMENT_DRAFTS_PATH
    );

    expect(cron).toEqual({
      path: SWEEP_COMMENT_ATTACHMENT_DRAFTS_PATH,
      schedule: "33 * * * *",
    });

    const coFiring = (config.crons ?? [])
      .filter(
        (candidate) => candidate.path !== SWEEP_COMMENT_ATTACHMENT_DRAFTS_PATH
      )
      .filter((candidate) =>
        minutesFiredInHour(
          (candidate.schedule ?? "").split(" ")[0] ?? ""
        ).includes(33)
      )
      .map((candidate) => candidate.path);
    expect(coFiring).toEqual([]);
  });

  it("schedules no allocation disagreement sweep (ISS-14550)", () => {
    const config = JSON.parse(readFileSync(API_VERCEL_CONFIG_PATH, "utf8")) as {
      crons?: Array<{ path?: string; schedule?: string }>;
    };

    expect(
      (config.crons ?? []).map((candidate) => candidate.path)
    ).not.toContain(RETIRED_SWEEP_ALLOCATION_DISAGREEMENT_PATH);
  });

  it("schedules none of the retired Loop crons (ISS-12435)", () => {
    const config = JSON.parse(readFileSync(API_VERCEL_CONFIG_PATH, "utf8")) as {
      crons?: Array<{ path?: string; schedule?: string }>;
    };
    const scheduled = new Set(
      (config.crons ?? []).map((candidate) => candidate.path)
    );

    expect(
      RETIRED_LOOP_CRON_PATHS.filter((path) => scheduled.has(path))
    ).toEqual([]);
  });
  it("schedules neither cron ISS-12780 unscheduled", () => {
    const config = JSON.parse(readFileSync(API_VERCEL_CONFIG_PATH, "utf8")) as {
      crons?: Array<{ path?: string; schedule?: string }>;
    };
    const scheduled = new Set(
      (config.crons ?? []).map((candidate) => candidate.path)
    );

    expect(
      UNSCHEDULED_ISS_12780_CRON_PATHS.filter((path) => scheduled.has(path))
    ).toEqual([]);
  });
  it("schedules none of the retired command crons (ISS-13473)", () => {
    const config = JSON.parse(readFileSync(API_VERCEL_CONFIG_PATH, "utf8")) as {
      crons?: Array<{ path?: string; schedule?: string }>;
    };
    const scheduled = new Set(
      (config.crons ?? []).map((candidate) => candidate.path)
    );

    expect(
      RETIRED_COMMAND_CRON_PATHS.filter((path) => scheduled.has(path))
    ).toEqual([]);
  });
  it("schedules no Branch-list projection refresh (ISS-13964)", () => {
    const config = JSON.parse(readFileSync(API_VERCEL_CONFIG_PATH, "utf8")) as {
      crons?: Array<{ path?: string; schedule?: string }>;
    };

    expect(
      (config.crons ?? []).map((candidate) => candidate.path)
    ).not.toContain(RETIRED_REFRESH_BRANCH_LIST_PROJECTIONS_PATH);
  });
  it("schedules the stored-value drain on every minute the alone crons leave free (ISS-13964)", () => {
    const config = JSON.parse(readFileSync(API_VERCEL_CONFIG_PATH, "utf8")) as {
      crons?: Array<{ path?: string; schedule?: string }>;
    };

    const cron = config.crons?.find(
      (candidate) => candidate.path === DRAIN_STORED_VALUES_PATH
    );

    const drainMinutes = minutesFiredInHour(
      (cron?.schedule ?? "").split(" ")[0] ?? ""
    );
    expect(drainMinutes).toHaveLength(50);
    expect(cron?.schedule?.split(" ").slice(1)).toEqual(["*", "*", "*", "*"]);

    const refreshMinutes = minutesFiredInHour(
      (
        config.crons?.find(
          (candidate) => candidate.path === REFRESH_STALE_ALLOCATIONS_PATH
        )?.schedule ?? ""
      ).split(" ")[0] ?? ""
    );
    expect(
      refreshMinutes.filter((minute) => drainMinutes.includes(minute))
    ).toEqual([]);
  });
});
