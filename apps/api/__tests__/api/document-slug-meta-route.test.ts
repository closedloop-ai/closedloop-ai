import { ApiKeyScope } from "@repo/api/src/types/api-key";
import { DocumentStatus, DocumentType } from "@repo/api/src/types/document";
import { ArtifactSubtype, ArtifactType } from "@repo/database";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  API_KEY_IDENTITY,
  type CallerCredential,
  CallerKind,
  DESKTOP_IDENTITY,
  FOREIGN_CLERK_ORG_ID,
  installCallerIdentities,
  itAuthenticatesMovedHandler,
  probe,
  type RouteHandler,
  requestAs,
  SESSION_IDENTITY,
  snapshot,
} from "@/__tests__/support/auth/route-auth-callers.test-helpers";
import {
  createModelDouble,
  type Row,
} from "@/__tests__/support/read-narrowing-projection.test-db";

vi.mock("@repo/database", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  withDb: Object.assign(vi.fn(), { tx: vi.fn() }),
}));
vi.mock("@repo/auth/server", async () =>
  (
    await import("@/__tests__/support/auth/route-auth-primitives.test-mocks")
  ).routeAuthModuleMocks.clerkServer()
);
vi.mock("@/lib/auth/find-or-create-user", async () =>
  (
    await import("@/__tests__/support/auth/route-auth-primitives.test-mocks")
  ).routeAuthModuleMocks.findOrCreateUser()
);
vi.mock("@/lib/auth/desktop-session-auth", async () =>
  (
    await import("@/__tests__/support/auth/route-auth-primitives.test-mocks")
  ).routeAuthModuleMocks.desktopSessionAuth()
);
vi.mock("@/lib/auth/desktop-managed-pop", async (importOriginal) =>
  (
    await import("@/__tests__/support/auth/route-auth-primitives.test-mocks")
  ).routeAuthModuleMocks.desktopManagedPop(importOriginal)
);
vi.mock("@vercel/functions", async (importOriginal) =>
  (
    await import("@/__tests__/support/auth/route-auth-primitives.test-mocks")
  ).routeAuthModuleMocks.vercelFunctions(importOriginal)
);

import { GET } from "@/app/documents/by-slug/[slug]/meta/route";
import { documentMetaService } from "@/app/documents/document-meta-service";
import { clerkService } from "@/lib/auth/clerk-service";
import { successResponse } from "@/lib/route-utils";
import { mockWithDbAll } from "../utils/db-helpers";

const SLUG = "PRD-42";
const FOREIGN_SLUG = "PRD-7";
const MISSING_SLUG = "PRD-999";
const MEMBER_SLUG = "PRD-5";
const FOREIGN_ORG_ID = "org-foreign";
const FOREIGN_ORG_SLUG = "foreign-org";
const SESSION_ORG_SLUG = "session-org";
const MEMBER_ORG_ID = "org-member";
const MEMBER_ORG_SLUG = "member-org";
const MEMBER_CLERK_ORG_ID = "clerk_org_member";
const META = {
  title: "Plan the thing",
  type: DocumentType.Prd,
  status: DocumentStatus.Draft,
};

const handler: RouteHandler = GET;

function documentRow(organizationId: string, slug: string): Row {
  return {
    organizationId,
    slug,
    type: ArtifactType.DOCUMENT,
    name: META.title,
    subtype: ArtifactSubtype.PRD,
    status: META.status,
    githubIssueMirror: null,
  };
}

function getMeta(
  slug: string,
  query = "",
  credential: CallerCredential = { kind: CallerKind.ClerkSession }
): Promise<Response> {
  return handler(
    requestAs(credential, {
      method: "GET",
      path: `/documents/by-slug/${slug}/meta${query}`,
    }),
    { params: Promise.resolve({ slug }) }
  );
}

beforeEach(() => {
  installCallerIdentities();
  vi.spyOn(documentMetaService, "findBySlug");
  mockWithDbAll({
    artifact: createModelDouble([
      documentRow(SESSION_IDENTITY.organizationId, SLUG),
      documentRow(API_KEY_IDENTITY.organizationId, SLUG),
      documentRow(DESKTOP_IDENTITY.organizationId, SLUG),
      documentRow(MEMBER_ORG_ID, MEMBER_SLUG),
      documentRow(FOREIGN_ORG_ID, FOREIGN_SLUG),
    ]),
    organization: createModelDouble([
      {
        id: SESSION_IDENTITY.organizationId,
        clerkId: SESSION_IDENTITY.clerkOrgId,
        slug: SESSION_ORG_SLUG,
      },
      {
        id: MEMBER_ORG_ID,
        clerkId: MEMBER_CLERK_ORG_ID,
        slug: MEMBER_ORG_SLUG,
      },
      {
        id: FOREIGN_ORG_ID,
        clerkId: FOREIGN_CLERK_ORG_ID,
        slug: FOREIGN_ORG_SLUG,
      },
    ]),
  });
});

describe("ISS-13183 document meta requires auth", () => {
  itAuthenticatesMovedHandler({
    name: "GET /documents/by-slug/[slug]/meta",
    handler,
    request: { method: "GET", path: `/documents/by-slug/${SLUG}/meta` },
    params: () => ({ slug: SLUG }),
    requiredScopes: [ApiKeyScope.Read],
    reachedResponse: () => successResponse(META),
    ranAs: (identity) => [
      probe(
        documentMetaService.findBySlug,
        SLUG,
        expect.objectContaining({
          organizationId: identity.organizationId,
          clerkUserId: identity.clerkUserId,
        }),
        null
      ),
    ],
  });
});

describe("ISS-13183 document meta answers only for the caller's organization", () => {
  it("serves the caller's own document", async () => {
    const response = await getMeta(SLUG);

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ success: true, data: META });
  });

  it("answers another org's slug exactly as a slug that does not exist", async () => {
    const foreign = await snapshot(await getMeta(FOREIGN_SLUG));
    const missing = await snapshot(await getMeta(MISSING_SLUG));

    expect(foreign.status).toBe(404);
    expect(foreign).toEqual(missing);
  });

  it("serves the document when ?org names the caller's organization", async () => {
    const response = await getMeta(SLUG, `?org=${SESSION_ORG_SLUG}`);

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ success: true, data: META });
  });

  it("answers ?org naming another organization exactly as a missing slug", async () => {
    const otherOrg = await snapshot(
      await getMeta(SLUG, `?org=${FOREIGN_ORG_SLUG}`)
    );
    const missing = await snapshot(await getMeta(MISSING_SLUG));

    expect(otherOrg.status).toBe(404);
    expect(otherOrg).toEqual(missing);
  });
});

describe("ISS-13183 review: ?org reaches another organization the session is a member of", () => {
  it("serves a two-org member's document in the org that is not their active one", async () => {
    const response = await getMeta(MEMBER_SLUG, `?org=${MEMBER_ORG_SLUG}`);

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ success: true, data: META });
    expect(clerkService.getOrganizationMembershipRole).toHaveBeenCalledWith(
      MEMBER_CLERK_ORG_ID,
      SESSION_IDENTITY.clerkUserId
    );
  });

  it("answers ?org naming an org the session is not a member of exactly as a missing slug, though that org has the slug", async () => {
    const nonMember = await snapshot(
      await getMeta(FOREIGN_SLUG, `?org=${FOREIGN_ORG_SLUG}`)
    );
    const missing = await snapshot(await getMeta(MISSING_SLUG));

    expect(nonMember.status).toBe(404);
    expect(nonMember).toEqual(missing);
  });

  it("keeps an API key and a Desktop session on their own organization", async () => {
    const callers: CallerCredential[] = [
      { kind: CallerKind.ApiKey },
      { kind: CallerKind.DesktopSession },
    ];
    for (const credential of callers) {
      const otherOrg = await snapshot(
        await getMeta(MEMBER_SLUG, `?org=${MEMBER_ORG_SLUG}`, credential)
      );
      const missing = await snapshot(
        await getMeta(MISSING_SLUG, "", credential)
      );

      expect(otherOrg.status).toBe(404);
      expect(otherOrg).toEqual(missing);
    }
  });
});
