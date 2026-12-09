import { log } from "@repo/observability/log";
import { DOC_SYNC_REVOKE_PATH } from "@repo/realtime-contract/doc-sync-internal";
import { RealtimeErrorCode } from "@repo/realtime-contract/error-codes";
import type { Revocation } from "@repo/realtime-contract/revocations";
import pg from "pg";
import { describe, expect, it, vi } from "vitest";
import { DOC_SYNC_REVOKE_APPEND_FAILED_EVENT } from "../commands/connection-control";
import { InternalCommandLabel } from "../http/command-outcome";
import { pgRevocationLog } from "../storage/revocation-log";
import { DocSyncCount } from "../telemetry/metrics";
import { ORG, OTHER_ORG } from "../test-support/test-tokens";
import { metricSamples } from "./support/metric-samples";
import {
  closed,
  firstOutcome,
  revokeServerPerTest,
  SLUG_X,
  TEST_TIMEOUT_MS,
  tokenIssuedAt,
  USER_A,
  USER_B,
  USER_C,
  USER_D,
  X,
  Z,
} from "./support/revoke-server";

function recordingLog() {
  const recording = {
    appended: [] as Revocation[],
    failWith: undefined as Error | undefined,
    usersOnXAtAppend: [] as string[][],
    onAppend: (): void => undefined,
    append(revocation: Revocation): Promise<void> {
      recording.onAppend();
      if (recording.failWith) {
        return Promise.reject(recording.failWith);
      }
      recording.appended.push(revocation);
      return Promise.resolve();
    },
  };
  return recording;
}

describe("a revoke and the revocation log", () => {
  const revocationLog = recordingLog();
  const server = revokeServerPerTest(() => {
    revocationLog.appended = [];
    revocationLog.failWith = undefined;
    revocationLog.usersOnXAtAppend = [];
    revocationLog.onAppend = () => {
      revocationLog.usersOnXAtAppend.push(server.usersOn(X));
    };
    return { revocationLog };
  });

  it(
    "appends the revoke with the time it was taken, once its connections are closed",
    async () => {
      const revokedAt = Date.now() - 5000;
      const { aOnX } = await server.fixtureClients();
      server.setClock(() => revokedAt);

      expect(await server.revoke({ userId: USER_A })).toEqual({
        closedConnections: 2,
      });

      await closed([aOnX]);
      expect(revocationLog.appended).toEqual([
        { target: { userId: USER_A }, at: revokedAt },
      ]);
      expect(revocationLog.usersOnXAtAppend).toEqual([[USER_B, USER_D]]);
    },
    TEST_TIMEOUT_MS
  );

  it(
    "still closes and refuses what the revoke binds when the log refuses it, and answers 503",
    async () => {
      const warn = vi.spyOn(log, "warn").mockImplementation(() => undefined);
      vi.spyOn(log, "error").mockImplementation(() => undefined);
      revocationLog.failWith = Object.assign(new Error("terminating"), {
        code: "57P01",
      });
      const revokedAt = Date.now() - 5000;
      const heldByA = await tokenIssuedAt(
        revokedAt - 5000,
        USER_A,
        ORG,
        SLUG_X
      );
      const heldByB = await tokenIssuedAt(
        revokedAt - 5000,
        USER_B,
        ORG,
        SLUG_X
      );
      const aOnX = await server.connected(X, heldByA);
      server.setClock(() => revokedAt);

      const response = await server.internalPost(DOC_SYNC_REVOKE_PATH, {
        target: { userId: USER_A },
      });

      expect(response.status).toBe(503);
      expect(await response.text()).toBe("");
      await closed([aOnX]);
      await expect(
        firstOutcome(server.open(X, () => heldByA))
      ).resolves.toEqual({
        authenticated: false,
        reason: RealtimeErrorCode.Forbidden,
      });
      await expect(
        firstOutcome(server.open(X, () => heldByB))
      ).resolves.toEqual({ authenticated: true });
      expect(warn).toHaveBeenCalledWith(
        "Doc sync revoke not appended to the revocation log",
        {
          event: DOC_SYNC_REVOKE_APPEND_FAILED_EVENT,
          target: { userId: USER_A },
          code: "57P01",
        }
      );
      expect(failureCounts(server)).toEqual([
        expect.objectContaining({
          command: InternalCommandLabel.Revoke,
          httpStatus: 503,
        }),
      ]);
    },
    TEST_TIMEOUT_MS
  );
});

describe("the revokes read at boot", () => {
  let bootedAt = 0;
  const server = revokeServerPerTest(() => {
    bootedAt = Date.now();
    return {
      bootRevocations: [
        { target: { userId: USER_A }, at: bootedAt },
        { target: { orgId: OTHER_ORG }, at: bootedAt },
      ],
    };
  });

  it(
    "refuse, from the first connection, the tokens they bind, and only those",
    async () => {
      const issuedAt = bootedAt - 5000;
      const tokens = {
        aOnX: await tokenIssuedAt(issuedAt, USER_A, ORG, SLUG_X),
        bOnX: await tokenIssuedAt(issuedAt, USER_B, ORG, SLUG_X),
        cOnZ: await tokenIssuedAt(issuedAt, USER_C, OTHER_ORG, "PLN-3"),
      };

      await expect(
        firstOutcome(server.open(X, () => tokens.aOnX))
      ).resolves.toEqual({
        authenticated: false,
        reason: RealtimeErrorCode.Forbidden,
      });
      await expect(
        firstOutcome(server.open(Z, () => tokens.cOnZ))
      ).resolves.toEqual({
        authenticated: false,
        reason: RealtimeErrorCode.Forbidden,
      });
      await expect(
        firstOutcome(server.open(X, () => tokens.bOnX))
      ).resolves.toEqual({ authenticated: true });
    },
    TEST_TIMEOUT_MS
  );
});

describe("a revoke whose upsert commits and whose trim fails", () => {
  const statements: string[] = [];
  const server = revokeServerPerTest(() => {
    statements.length = 0;
    const pool = new pg.Pool();
    vi.spyOn(pool, "query").mockImplementation((text: unknown) => {
      const statement = String(text).trim();
      statements.push(statement);
      return statement.startsWith("DELETE")
        ? Promise.reject(
            Object.assign(new Error("canceling statement"), { code: "57014" })
          )
        : Promise.resolve({ rows: [], rowCount: 1 });
    });
    return { revocationLog: pgRevocationLog(pool) };
  });

  it(
    "answers 200 and logs no append failure: the revoke is durable",
    async () => {
      const warn = vi.spyOn(log, "warn").mockImplementation(() => undefined);
      const { aOnX } = await server.fixtureClients();

      expect(await server.revoke({ userId: USER_A })).toEqual({
        closedConnections: 2,
      });

      await closed([aOnX]);
      expect(statements).toEqual([
        expect.stringMatching(INSERT_REVOCATION),
        expect.stringMatching(DELETE_REVOCATION),
      ]);
      expect(warn).not.toHaveBeenCalledWith(
        expect.anything(),
        expect.objectContaining({ event: DOC_SYNC_REVOKE_APPEND_FAILED_EVENT })
      );
      expect(failureCounts(server)).toEqual([]);
    },
    TEST_TIMEOUT_MS
  );
});

const INSERT_REVOCATION = /^INSERT INTO revocation /;
const DELETE_REVOCATION = /^DELETE FROM revocation /;

function failureCounts(
  server: ReturnType<typeof revokeServerPerTest>
): Record<string, unknown>[] {
  const info = server.info();
  if (!info) {
    throw new Error("the log spy is not installed");
  }
  return metricSamples(info).filter(
    (sample) => sample.metric === DocSyncCount.InternalCommandFailures
  );
}
