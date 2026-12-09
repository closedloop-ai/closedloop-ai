import { withDb } from "@repo/database";
import { keys } from "@repo/database/keys";
import { NextRequest } from "next/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  createCommittedTestOrganizationTracker,
  createTestUser,
} from "@/__tests__/utils/db-helpers";
import { seedTemplateRow } from "../support/documents/template-row.test-fixtures";

const routeState = vi.hoisted(() => {
  const scheduled: Promise<unknown>[] = [];
  return { user: { id: "", organizationId: "" }, scheduled };
});

vi.mock("@/lib/auth/with-any-auth", () => ({
  withAnyAuth:
    (handler: (...args: unknown[]) => Promise<Response>) =>
    (request: NextRequest, context?: { params: Promise<unknown> }) =>
      handler(
        { user: routeState.user, authMethod: "session" },
        request,
        context?.params
      ),
}));

vi.mock("@repo/analytics/node", () => ({
  nodeAnalytics: { captureImmediate: vi.fn() },
}));

vi.mock("@vercel/functions", () => ({
  waitUntil: (work: Promise<unknown>) => {
    routeState.scheduled.push(Promise.resolve(work));
  },
}));

vi.mock("@/app/audit/audit-emit-service", () => ({
  dispatchAuditEvent: vi.fn(),
  dispatchAuditEvents: vi.fn(),
  userAuditActor: (userId: string) => ({ actorType: "user", actorId: userId }),
}));

vi.mock("@/lib/observability/request-span-attribution", () => ({
  recordRequestArtifact: vi.fn(),
  recordRequestErrorCause: vi.fn(),
}));

import { POST } from "@/app/documents/[id]/versions/route";
import { documentVersionService } from "@/app/documents/document-version-service";

const MISSING_ID = "99999999-9999-4999-8999-999999999999";
const organizations = createCommittedTestOrganizationTracker();

describe.skipIf(!keys().DATABASE_URL)(
  "ISS-13114 AC-9 POST /documents/[id]/versions on a template row",
  () => {
    afterEach(async () => {
      await Promise.all(routeState.scheduled.splice(0));
      await organizations.cleanup();
    });

    async function seedWorld() {
      const organizationId = await organizations.create();
      const user = await createTestUser(organizationId);
      const template = await seedTemplateRow(organizationId, user.id);
      await documentVersionService.createVersion(
        template.id,
        organizationId,
        null,
        "seeded template body"
      );
      routeState.user = { id: user.id, organizationId };
      return { organizationId, template };
    }

    function post(id: string, body: string) {
      return POST(
        new NextRequest(`http://localhost/documents/${id}/versions`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body,
        }),
        { params: Promise.resolve({ id }) }
      );
    }

    async function answer(response: Response) {
      return { status: response.status, body: await response.json() };
    }

    it.each([
      [
        "a well-formed body",
        JSON.stringify({ content: "edited template body" }),
      ],
      ["a malformed body", "{not json"],
    ])(
      "AC-9 rejects a new version on a template row with the missing-id response for %s and leaves the row and its versions unchanged",
      async (_case, body) => {
        const { template } = await seedWorld();
        const versionsBefore = await documentVersionService.listVersions(
          template.id
        );
        const detailBefore = await withDb((db) =>
          db.documentDetail.findFirstOrThrow({
            where: { artifactId: template.id },
          })
        );

        const missing = await answer(await post(MISSING_ID, body));
        const frozen = await answer(await post(template.id, body));

        expect(missing.status).toBe(404);
        expect(frozen).toEqual(missing);
        expect(await documentVersionService.listVersions(template.id)).toEqual(
          versionsBefore
        );
        expect(
          await withDb((db) =>
            db.documentDetail.findFirstOrThrow({
              where: { artifactId: template.id },
            })
          )
        ).toEqual(detailBefore);
      }
    );
  }
);
