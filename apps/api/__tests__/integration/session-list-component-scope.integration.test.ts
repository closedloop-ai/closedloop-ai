import { AgentComponentKind } from "@repo/api/src/types/agent-component";
import { ListPageMode } from "@repo/api/src/types/list-page-contract";
import type { User } from "@repo/api/src/types/user";
import { withDb } from "@repo/database";
import { keys } from "@repo/database/keys";
import { describe, expect, it, vi } from "vitest";
import {
  HOUR_MS,
  seedSessions,
  seedSessionWorld,
} from "@/__tests__/integration/session-list-compiled.test-helpers";
import {
  createMockRequest,
  createTestAuthContext,
} from "@/__tests__/utils/auth-helpers";
import type { AuthContext } from "@/lib/auth/with-auth";

const describeIfDb = keys().DATABASE_URL ? describe : describe.skip;

let mockAuthContext: AuthContext;
vi.mock("@/lib/auth/with-any-auth", () => ({
  withAnyAuth:
    (handler: (...args: unknown[]) => Promise<Response>) =>
    async (request: unknown) =>
      handler(mockAuthContext, request, Promise.resolve({})),
}));

import { GET } from "@/app/agent-sessions/route";

const NOW = Date.now();
const ALPHA_SLUG = `${AgentComponentKind.Skill}::alpha`;

describeIfDb("component-scoped Sessions list", () => {
  it.each([
    ["offset", "limit=50"],
    ["keyset", `pageMode=${ListPageMode.Keyset}&limit=50`],
  ])(
    "the %s arm serves exactly the component's sessions and echoes its scope",
    async (_, pageParams) => {
      const { alphaIds } = await seedComponentCorpus();

      const response = await GET(
        createMockRequest({
          url: `http://localhost:3002/agent-sessions?${pageParams}&componentSlug=${encodeURIComponent(ALPHA_SLUG)}`,
        }),
        { params: Promise.resolve({}) }
      );
      const body = await response.json();

      expect(response.status).toBe(200);
      expect({
        ids: body.data.items.map((item: { id: string }) => item.id).sort(),
        total: body.data.total,
        componentScope: body.data.componentScope,
      }).toEqual({
        ids: [...alphaIds].sort(),
        total: alphaIds.length,
        componentScope: ALPHA_SLUG,
      });
    },
    20_000
  );
});

async function seedComponentCorpus(): Promise<{ alphaIds: string[] }> {
  const world = await seedSessionWorld();
  mockAuthContext = createTestAuthContext({
    user: {
      ...createTestAuthContext().user,
      organizationId: world.organizationId,
      id: world.ownerIds[0],
    } as User,
  });
  const at = (hoursAgo: number) => new Date(NOW - hoursAgo * HOUR_MS);
  const [alphaOne, alphaTwo, beta] = await seedSessions(
    world,
    [1, 2, 3, 4].map((hoursAgo) => ({
      startedAt: at(hoursAgo + 1),
      lastActivityAt: at(hoursAgo),
    }))
  );
  if (!(alphaOne && alphaTwo && beta)) {
    throw new Error("seedComponentCorpus: sessions not seeded");
  }
  await withDb((db) =>
    db.agentComponentSessionUsage.createMany({
      data: [
        { agentSessionId: alphaOne, componentKey: "alpha" },
        { agentSessionId: alphaTwo, componentKey: "alpha" },
        { agentSessionId: beta, componentKey: "beta" },
      ].map((usage) => ({
        ...usage,
        componentKind: AgentComponentKind.Skill,
        agentComponentId: null,
        invocationCount: 1,
      })),
    })
  );
  return { alphaIds: [alphaOne, alphaTwo] };
}
