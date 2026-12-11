import { describe, expect, it } from "vitest";
import {
  canonicalizeSeedHost,
  evaluateSeedGuards,
  resolveSeedTargetHost,
  SeedGuardFailureReason,
} from "../../cli";
import { SeedProfileName } from "../../profiles";

const LOCAL_URL = "postgresql://user:pass@localhost:5432/db";
const REMOTE_URL = "postgresql://user:pass@db.internal.example:5432/db";

const guards = (over: Partial<Parameters<typeof evaluateSeedGuards>[0]> = {}) =>
  evaluateSeedGuards({
    profile: SeedProfileName.Local,
    allowSharedStage: false,
    databaseUrl: LOCAL_URL,
    pgHost: undefined,
    stagePgHost: undefined,
    seedAllowRemote: undefined,
    ...over,
  });

describe("canonicalizeSeedHost", () => {
  it("lowercases and trims", () => {
    expect(canonicalizeSeedHost("  DB.Example.COM  ")).toBe("db.example.com");
  });

  it("unwraps a bracketed IPv6 literal", () => {
    expect(canonicalizeSeedHost("[::1]")).toBe("::1");
  });

  it("strips trailing dots from a fully-qualified name", () => {
    expect(canonicalizeSeedHost("db.example.com.")).toBe("db.example.com");
    expect(canonicalizeSeedHost("db.example.com...")).toBe("db.example.com");
  });

  it("returns an empty string for an empty host", () => {
    expect(canonicalizeSeedHost("")).toBe("");
    expect(canonicalizeSeedHost("   ")).toBe("");
  });
});

describe("resolveSeedTargetHost", () => {
  it("prefers PGHOST over the URL host", () => {
    expect(
      resolveSeedTargetHost({ databaseUrl: LOCAL_URL, pgHost: "  other.host " })
    ).toEqual({ ok: true, targetHost: "other.host", source: "PGHOST" });
  });

  it("ignores a blank PGHOST and falls back to the URL", () => {
    expect(
      resolveSeedTargetHost({ databaseUrl: LOCAL_URL, pgHost: "   " })
    ).toMatchObject({
      ok: true,
      targetHost: "localhost",
      source: "DATABASE_URL",
    });
  });

  it("fails when the URL cannot be parsed", () => {
    expect(
      resolveSeedTargetHost({ databaseUrl: "not a url", pgHost: undefined })
    ).toMatchObject({ ok: false });
  });
});

describe("evaluateSeedGuards — connection preconditions", () => {
  it("refuses without a DATABASE_URL", () => {
    expect(guards({ databaseUrl: undefined })).toMatchObject({
      ok: false,
      reason: SeedGuardFailureReason.MissingDatabaseUrl,
    });
  });

  it("refuses an unparseable DATABASE_URL", () => {
    expect(guards({ databaseUrl: "not a url" })).toMatchObject({
      ok: false,
      reason: SeedGuardFailureReason.InvalidDatabaseUrl,
    });
  });

  it("allows a localhost target with no opt-in", () => {
    expect(guards()).toMatchObject({ ok: true, targetHost: "localhost" });
  });
});

describe("evaluateSeedGuards — PGHOST must agree with DATABASE_URL", () => {
  it("refuses when PGHOST names a different host", () => {
    expect(
      guards({ databaseUrl: LOCAL_URL, pgHost: "elsewhere.example" })
    ).toMatchObject({
      ok: false,
      reason: SeedGuardFailureReason.TargetHostMismatch,
    });
  });

  it("accepts a PGHOST that matches once canonicalized", () => {
    expect(
      guards({ databaseUrl: LOCAL_URL, pgHost: "LOCALHOST." })
    ).toMatchObject({ ok: true });
  });
});

describe("evaluateSeedGuards — remote targets", () => {
  it("refuses a non-localhost target without SEED_ALLOW_REMOTE", () => {
    expect(guards({ databaseUrl: REMOTE_URL })).toMatchObject({
      ok: false,
      reason: SeedGuardFailureReason.RemoteHostRequiresOptIn,
    });
  });

  it("allows a non-localhost target with SEED_ALLOW_REMOTE=1", () => {
    expect(
      guards({ databaseUrl: REMOTE_URL, seedAllowRemote: "1" })
    ).toMatchObject({ ok: true });
  });

  it("treats any value other than exactly '1' as not opted in", () => {
    for (const value of ["true", "yes", "0", ""]) {
      expect(
        guards({ databaseUrl: REMOTE_URL, seedAllowRemote: value })
      ).toMatchObject({
        ok: false,
        reason: SeedGuardFailureReason.RemoteHostRequiresOptIn,
      });
    }
  });
});

describe("evaluateSeedGuards — destructive reset needs its OWN opt-in", () => {
  it("refuses a remote --reset even when SEED_ALLOW_REMOTE is set", () => {
    expect(
      guards({
        databaseUrl: REMOTE_URL,
        seedAllowRemote: "1",
        resetRequested: true,
      })
    ).toMatchObject({
      ok: false,
      reason: SeedGuardFailureReason.RemoteResetRequiresExplicitOptIn,
    });
  });

  it("allows a remote --reset when BOTH keys are set", () => {
    expect(
      guards({
        databaseUrl: REMOTE_URL,
        seedAllowRemote: "1",
        resetRequested: true,
        seedResetAllowRemote: "1",
      })
    ).toMatchObject({ ok: true });
  });

  it("does not require the reset key for a localhost --reset", () => {
    expect(guards({ resetRequested: true })).toMatchObject({ ok: true });
  });

  it("treats any value other than exactly '1' as not opted in", () => {
    expect(
      guards({
        databaseUrl: REMOTE_URL,
        seedAllowRemote: "1",
        resetRequested: true,
        seedResetAllowRemote: "true",
      })
    ).toMatchObject({
      ok: false,
      reason: SeedGuardFailureReason.RemoteResetRequiresExplicitOptIn,
    });
  });
});

describe("evaluateSeedGuards — perf profile and shared stage", () => {
  it("needs no STAGE_PGHOST for a localhost target — a local DB cannot be stage (ISS-5288)", () => {
    expect(
      guards({
        profile: SeedProfileName.Perf,
        databaseUrl:
          "postgresql://postgres:postgres@localhost:5432/closedloop_perf",
      })
    ).toMatchObject({ ok: true });
  });

  it("ignores a configured STAGE_PGHOST for a localhost target", () => {
    expect(
      guards({
        profile: SeedProfileName.Perf,
        databaseUrl:
          "postgresql://postgres:postgres@127.0.0.1:5432/closedloop_perf",
        stagePgHost: "db.internal.example",
      })
    ).toMatchObject({ ok: true });
  });

  it("refuses the perf profile when STAGE_PGHOST is unconfigured", () => {
    expect(
      guards({
        profile: SeedProfileName.Perf,
        databaseUrl: REMOTE_URL,
        seedAllowRemote: "1",
      })
    ).toMatchObject({
      ok: false,
      reason: SeedGuardFailureReason.StageHostUnconfigured,
    });
  });

  it("refuses a perf seed against the configured shared stage host", () => {
    expect(
      guards({
        profile: SeedProfileName.Perf,
        databaseUrl: REMOTE_URL,
        seedAllowRemote: "1",
        stagePgHost: "db.internal.example",
      })
    ).toMatchObject({
      ok: false,
      reason: SeedGuardFailureReason.SharedStageBlocked,
    });
  });

  it("allows it with --allow-shared-stage", () => {
    expect(
      guards({
        profile: SeedProfileName.Perf,
        databaseUrl: REMOTE_URL,
        seedAllowRemote: "1",
        stagePgHost: "db.internal.example",
        allowSharedStage: true,
      })
    ).toMatchObject({ ok: true });
  });

  it("compares the stage host canonically, not literally", () => {
    expect(
      guards({
        profile: SeedProfileName.Perf,
        databaseUrl: REMOTE_URL,
        seedAllowRemote: "1",
        stagePgHost: "DB.Internal.Example.",
      })
    ).toMatchObject({
      ok: false,
      reason: SeedGuardFailureReason.SharedStageBlocked,
    });
  });
});
