import { randomUUID } from "node:crypto";
import { AgentSessionViewerScope } from "@repo/api/src/types/agent-session";
import { ListPageMode } from "@repo/api/src/types/list-page-contract";
import { LIST_QUERY_EXPRESSION_VERSION } from "@repo/api/src/types/list-query-expression";
import { SESSION_STATUS } from "@repo/api/src/types/session-status";
import { withDb } from "@repo/database";
import { keys } from "@repo/database/keys";
import { describe, expect, it } from "vitest";
import {
  HOUR_MS,
  type SessionSpec,
  type SessionWorld,
  seedSessions,
  seedSessionWorld,
} from "@/__tests__/integration/session-list-compiled.test-helpers";
import {
  readSessionListKeyset,
  readSessionListOffsetPage,
} from "@/app/agent-sessions/service/session-list-compiled-read";
import type { AgentSessionKeysetQuery } from "@/app/agent-sessions/session-list-keyset-validators";

const describeIfDb = keys().DATABASE_URL ? describe : describe.skip;

const NOW = Date.now();

type SessionKey = "annMade" | "bobEnded" | "bobRunning" | "cyMade";

type Scope = Pick<
  AgentSessionKeysetQuery,
  "viewerScope" | "teamId" | "userId" | "projectId" | "completedAfter"
>;

type Corpus = {
  world: SessionWorld;
  teamId: string;
  ids: Record<SessionKey, string>;
};

type ScopeCase = {
  scope: (corpus: Corpus) => Scope;
  viewer?: "ann" | "none";
  expected: SessionKey[];
};

const SCOPE_CASES: Record<string, ScopeCase> = {
  "no scope lists the organization's sessions only": {
    scope: () => ({}),
    expected: ["annMade", "bobEnded", "bobRunning", "cyMade"],
  },
  "viewerScope=organization stays org-wide with a viewer present": {
    scope: () => ({ viewerScope: AgentSessionViewerScope.Organization }),
    expected: ["annMade", "bobEnded", "bobRunning", "cyMade"],
  },
  "viewerScope=self pins Created by to the viewer": {
    scope: () => ({ viewerScope: AgentSessionViewerScope.Self }),
    expected: ["annMade"],
  },
  "viewerScope=self with no viewer is empty": {
    scope: () => ({ viewerScope: AgentSessionViewerScope.Self }),
    viewer: "none",
    expected: [],
  },
  "viewerScope=self skips the singular Owner": {
    scope: ({ world }) => ({
      viewerScope: AgentSessionViewerScope.Self,
      userId: world.ownerIds[0],
    }),
    expected: ["annMade"],
  },
  "viewerScope=team keeps the sessions its members created": {
    scope: ({ teamId }) => ({
      viewerScope: AgentSessionViewerScope.Team,
      teamId,
    }),
    expected: ["bobEnded", "bobRunning"],
  },
  "viewerScope=team with no teamId is empty": {
    scope: () => ({ viewerScope: AgentSessionViewerScope.Team }),
    expected: [],
  },
  "userId keeps the sessions it is the Owner of": {
    scope: ({ world }) => ({ userId: world.ownerIds[1] }),
    expected: ["annMade", "bobRunning"],
  },
  "projectId keeps the sessions parented to it": {
    scope: ({ world }) => ({ projectId: world.projectIds[1] }),
    expected: ["bobRunning", "cyMade"],
  },
  "completedAfter drops running and earlier-ended sessions": {
    scope: () => ({
      completedAfter: new Date(NOW - 2 * HOUR_MS).toISOString(),
    }),
    expected: ["annMade", "cyMade"],
  },
};

describeIfDb("compiled Sessions list scope", () => {
  let seeded: Promise<Corpus> | undefined;
  const corpus = () => {
    seeded ??= seedScopeCorpus();
    return seeded;
  };

  it.each(Object.entries(SCOPE_CASES))(
    "%s, on the offset and keyset arms",
    async (_, scopeCase) => {
      const seededCorpus = await corpus();
      const scope = scopeCase.scope(seededCorpus);
      const organizationId = seededCorpus.world.organizationId;
      const viewer =
        scopeCase.viewer === "none"
          ? {}
          : { viewerId: seededCorpus.world.ownerIds[0] };
      const expected = scopeCase.expected
        .map((key) => seededCorpus.ids[key])
        .sort();

      const offset = await readSessionListOffsetPage(
        { organizationId, ...viewer, filters: scope },
        { offset: 0, limit: 50 }
      );
      const keyset = await readSessionListKeyset(
        {
          pageMode: ListPageMode.Keyset,
          limit: 50,
          listQuery: { version: LIST_QUERY_EXPRESSION_VERSION },
          ...scope,
        },
        { organizationId, ...viewer }
      );
      if (!keyset.ok) {
        throw new Error(`refused: ${keyset.refused.code}`);
      }

      expect({
        offset: offset.items.map((item) => item.artifactId).sort(),
        offsetTotal: offset.total,
        keyset: keyset.body.items.map((item) => item.id).sort(),
        keysetTotal: keyset.body.total,
      }).toEqual({
        offset: expected,
        offsetTotal: expected.length,
        keyset: expected,
        keysetTotal: expected.length,
      });
    },
    20_000
  );
});

async function seedScopeCorpus(): Promise<Corpus> {
  const world = await seedSessionWorld();
  const [ann, bob, cy] = world.ownerIds;
  const [projectOne, projectTwo] = world.projectIds;
  const team = await withDb((db) =>
    db.team.create({
      data: {
        organizationId: world.organizationId,
        name: "crew",
        slug: `crew${randomUUID()}`,
      },
      select: { id: true },
    })
  );
  await withDb((db) =>
    db.teamMember.create({ data: { teamId: team.id, userId: bob } })
  );
  const at = (hoursAgo: number) => new Date(NOW - hoursAgo * HOUR_MS);
  const ended = (startHoursAgo: number, endHoursAgo: number) => ({
    status: SESSION_STATUS.INACTIVE,
    startedAt: at(startHoursAgo),
    endedAt: at(endHoursAgo),
    lastActivityAt: at(endHoursAgo),
  });
  const seedOne = async (spec: SessionSpec) => {
    const [id] = await seedSessions(world, [spec]);
    if (id === undefined) {
      throw new Error("seedOne: no session seeded");
    }
    return id;
  };
  const ids: Record<SessionKey, string> = {
    annMade: await seedOne({
      ...ended(2, 1),
      createdById: ann,
      assigneeId: bob,
      projectId: projectOne,
    }),
    bobEnded: await seedOne({
      ...ended(6, 5),
      createdById: bob,
      assigneeId: ann,
    }),
    bobRunning: await seedOne({
      status: SESSION_STATUS.ACTIVE,
      startedAt: at(3),
      lastActivityAt: at(0.2),
      createdById: bob,
      assigneeId: bob,
      projectId: projectTwo,
    }),
    cyMade: await seedOne({
      ...ended(4, 0.5),
      createdById: cy,
      assigneeId: null,
      projectId: projectTwo,
    }),
  };
  const otherWorld = await seedSessionWorld();
  await seedSessions(
    otherWorld,
    [ann, bob].map((createdById) => ({
      ...ended(2, 1),
      createdById,
      assigneeId: bob,
      projectId: projectTwo,
    }))
  );
  return { world, teamId: team.id, ids };
}
