import {
  ListPageMode,
  ListPageRefusal,
} from "@repo/api/src/types/list-page-contract";
import {
  LIST_QUERY_EXPRESSION_VERSION,
  type ListQueryExpression,
  ListSortDirection,
} from "@repo/api/src/types/list-query-expression";
import { SessionListField } from "@repo/api/src/types/list-query-fields";
import { SESSION_STATUS } from "@repo/api/src/types/session-status";
import {
  SessionStatusOrderingName,
  sessionStatusRootRankOrNull,
} from "@repo/api/src/types/session-status-root-order";
import { keys } from "@repo/database/keys";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  endedSessionSpec,
  readSessionKeys,
  seedKeyedSessions,
  seedSessionWorld,
} from "@/__tests__/integration/session-list-compiled.test-helpers";
import { createComputeTarget } from "@/__tests__/utils/chunked-sync-test-helpers";
import { readSessionListKeyset } from "@/app/agent-sessions/service/session-list-compiled-read";
import { SESSION_LIST_ID } from "@/app/agent-sessions/service/session-list-definition";
import type * as FeatureFlagIdentity from "@/lib/feature-flag-identity";
import {
  encodeListCursor,
  type ListCursorPayload,
  listQueryIdentity,
} from "@/lib/list-compiler/list-keyset-cursor";

const describeIfDb = keys().DATABASE_URL ? describe : describe.skip;

const mocks = vi.hoisted(() => ({ flag: vi.fn() }));
vi.mock("@/lib/feature-flag-identity", async (importOriginal) => ({
  ...(await importOriginal<typeof FeatureFlagIdentity>()),
  isFeatureFlagEnabledForAnyIdentity: mocks.flag,
}));

const START = new Date("2026-05-20T17:00:00.000Z");
const SECOND_MS = 1000;
const TIMEOUT_MS = 20_000;

describeIfDb("compiled Sessions list: Status sorts", () => {
  beforeEach(() => {
    mocks.flag.mockReset();
    mocks.flag.mockResolvedValue(false);
  });

  it.each([
    {
      dir: "asc" as const,
      expected: ["x-error", "m-inactive", "z-active", "q-unknown", "a-active"],
    },
    {
      dir: "desc" as const,
      expected: ["z-active", "q-unknown", "a-active", "m-inactive", "x-error"],
    },
  ])(
    "DT-19: status $dir orders by the pill label under either flag value and ties by identity descending, never reading the flag",
    async ({ dir, expected }) => {
      const world = await seedSessionWorld();
      const viewer = { viewerId: world.ownerIds[0], clerkUserId: "clerk-1" };
      const row = (key: string, status: string) =>
        endedSessionSpec(START, SECOND_MS, {
          status,
          externalSessionId: `${key}-${world.organizationId}`,
        });
      const ids = await seedKeyedSessions(world, {
        "a-active": row("a-active", SESSION_STATUS.ACTIVE),
        "q-unknown": row("q-unknown", "waiting"),
        "x-error": row("x-error", SESSION_STATUS.ERROR),
        "m-inactive": row("m-inactive", SESSION_STATUS.INACTIVE),
        "z-active": row("z-active", SESSION_STATUS.ACTIVE),
      });
      const filters = { sortBy: "status", sortDir: dir } as const;

      mocks.flag.mockResolvedValue(true);
      expect(await readSessionKeys(world, ids, filters, viewer)).toEqual(
        expected
      );
      expect(mocks.flag).not.toHaveBeenCalled();

      mocks.flag.mockResolvedValue(false);
      expect(await readSessionKeys(world, ids, filters, viewer)).toEqual(
        expected
      );
    },
    TIMEOUT_MS
  );

  it(
    "DT-24: target identity precedes external id and artifact id for Status ties",
    async () => {
      const world = await seedSessionWorld();
      const otherTargetId = await createComputeTarget(
        world.organizationId,
        world.ownerIds[0],
        `iss13034-dt24-${world.organizationId}`
      );
      const [targetA, targetZ] = [world.computeTargetId, otherTargetId].sort();
      const viewer = { viewerId: world.ownerIds[0], clerkUserId: "clerk-1" };
      const ids = await seedKeyedSessions(world, {
        "z-artifact": endedSessionSpec(START, SECOND_MS, {
          computeTargetId: targetA,
          externalSessionId: `z-session-${world.organizationId}`,
        }),
        "a-artifact": endedSessionSpec(START, SECOND_MS, {
          computeTargetId: targetZ,
          externalSessionId: `a-session-${world.organizationId}`,
        }),
      });
      const filters = { sortBy: "status", sortDir: "asc" } as const;

      mocks.flag.mockResolvedValue(false);
      expect(await readSessionKeys(world, ids, filters, viewer)).toEqual([
        "a-artifact",
        "z-artifact",
      ]);
      mocks.flag.mockResolvedValue(true);
      expect(await readSessionKeys(world, ids, filters, viewer)).toEqual([
        "a-artifact",
        "z-artifact",
      ]);
    },
    TIMEOUT_MS
  );

  it.each([
    {
      name: SessionStatusOrderingName.RootFirst,
      flag: true,
      keys: (issued: ListCursorPayload["k"]) => [
        sessionStatusRootRankOrNull(SESSION_STATUS.ERROR),
        ...issued.slice(1),
      ],
    },
    {
      name: SessionStatusOrderingName.Vocabulary,
      flag: false,
      keys: (issued: ListCursorPayload["k"]) => [
        SESSION_STATUS.ERROR,
        issued.at(-1) ?? null,
      ],
    },
  ])(
    "refuses a pre-ISS-13971 $name Status cursor as a query mismatch",
    async ({ name, flag, keys }) => {
      const world = await seedSessionWorld();
      const input = {
        organizationId: world.organizationId,
        viewerId: world.ownerIds[0],
        clerkUserId: "clerk-1",
      };
      await seedKeyedSessions(
        world,
        Object.fromEntries(
          ["a", "b", "c", "d"].map((key) => [
            key,
            endedSessionSpec(START, SECOND_MS, {
              status: SESSION_STATUS.ERROR,
              externalSessionId: `${key}-${world.organizationId}`,
            }),
          ])
        )
      );
      const byStatus: ListQueryExpression = {
        version: LIST_QUERY_EXPRESSION_VERSION,
        sorts: [
          {
            field: SessionListField.Status,
            direction: ListSortDirection.Desc,
          },
        ],
      };
      mocks.flag.mockResolvedValue(flag);
      const query = {
        pageMode: ListPageMode.Keyset,
        limit: 2,
        listQuery: byStatus,
      } as const;
      const first = await readSessionListKeyset(query, input);
      if (!(first.ok && first.body.nextCursor)) {
        throw new Error("the first page issued no cursor");
      }
      const issued = JSON.parse(
        Buffer.from(first.body.nextCursor, "base64url").toString("utf8")
      ) as ListCursorPayload;
      const cursor = encodeListCursor({
        ...issued,
        k: keys(issued.k),
        q: listQueryIdentity({
          listId: SESSION_LIST_ID,
          scope: {
            organizationId: input.organizationId,
            viewerId: input.viewerId,
            statusOrdering: name,
          },
          expression: byStatus,
          search: undefined,
          groupBy: undefined,
          groupKey: undefined,
        }),
      });

      expect(await readSessionListKeyset({ ...query, cursor }, input)).toEqual({
        ok: false,
        refused: { code: ListPageRefusal.CursorQueryMismatch, details: {} },
      });
    },
    TIMEOUT_MS
  );
});
