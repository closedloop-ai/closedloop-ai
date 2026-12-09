import type { IncomingMessage, ServerResponse } from "node:http";
import { expect, type Page, test } from "@playwright/test";
import {
  type ArtifactLinkEndpoint,
  ArtifactLinkOrigin,
  type ArtifactLinkWithEndpoints,
  ArtifactSubtype,
  ArtifactType,
  LinkType,
} from "@repo/api/src/types/artifact.ts";
import type { CustomFieldReferenceTarget } from "@repo/api/src/types/custom-field";
import { SessionArtifactLinkKind } from "@repo/api/src/types/session-pr-link-metadata.ts";
import {
  LINKED_ARTIFACT_ADD_LABEL,
  LINKED_ARTIFACT_SEARCH_LABEL,
} from "@repo/app/documents/components/linked-artifacts/linked-artifact-labels.ts";
import {
  LINKED_ARTIFACT_RELATIONSHIP_LABELS,
  LinkEnd,
} from "@repo/app/shared/components/generic-artifact-surface/preview/components/linked-artifact-groups.ts";
import {
  DetailsTabGroupId,
  detailsTabGroupSelector,
} from "@repo/app/shared/components/generic-artifact-surface/preview/details-design/details-tab-model.ts";
import { DesktopAuthStatus } from "../../src/shared/contracts.js";
import { launchAuthenticatedDesktopApp } from "./helpers/authenticated-desktop-app";
import {
  AUTHENTICATED_ACCESS_TOKEN,
  AUTHENTICATED_ORGANIZATION_ID,
  AUTHENTICATED_USER_ID,
  rejectUnauthorized,
  seedAuthenticatedDesktopSession,
  writeApiResult,
} from "./helpers/branch-details-authenticated-cloud";
import { drainedCloudReadReadiness, gotoHash } from "./helpers/desktop-app";
import { waitForBranchesSchema } from "./helpers/seed-branches-db";
import {
  cleanupSeededSessionsDirs,
  makeSeededSessionsDirs,
} from "./helpers/seeded-sessions-list";
import {
  CLOUD_SESSION_DETAIL_ID,
  seedCloudSessionDetailProfile,
  startAuthenticatedSessionDetailCloudServer,
} from "./helpers/session-detail-authenticated-cloud";

const ARM_TIMEOUT_MS = 240_000;
const MOUNT_TIMEOUT_MS = 30_000;

const RELATED_TO =
  LINKED_ARTIFACT_RELATIONSHIP_LABELS[LinkType.RelatesTo][LinkEnd.Source];

const ROW_MENU_NAME = "More actions";
const UNLINK_ITEM_NAME = "Unlink";

const FIXED_DATE = new Date("2026-10-28T00:00:00.000Z");
const ORG_ID = AUTHENTICATED_ORGANIZATION_ID;
const SESSION_ENDPOINT = endpoint({
  id: CLOUD_SESSION_DETAIL_ID,
  name: "Desktop cloud session",
  slug: null,
  subtype: null,
  type: ArtifactType.Session,
});
const LEGACY_SLUG = "PRD-711";
const SYNC_SLUG = "PRD-712";
const ADDED_SLUG = "PRD-713";
const SYNC_TARGET = endpoint({
  id: "0199f1c4-12d3-7a00-8b00-000000012712",
  name: "Linked by the session lane",
  slug: SYNC_SLUG,
  subtype: ArtifactSubtype.Prd,
  type: ArtifactType.Document,
});
const LEGACY_TARGET = endpoint({
  id: "0199f1c4-12d3-7a00-8b00-000000012711",
  name: "Linked by hand",
  slug: LEGACY_SLUG,
  subtype: ArtifactSubtype.Prd,
  type: ArtifactType.Document,
});
const ADDED_TARGET = endpoint({
  id: "0199f1c4-12d3-7a00-8b00-000000012713",
  name: "Added inline",
  slug: ADDED_SLUG,
  subtype: ArtifactSubtype.Prd,
  type: ArtifactType.Document,
});
const ADDED_QUERY = "Added";
const LEGACY_LINK: ArtifactLinkWithEndpoints = link(
  "0199f1c4-12d3-7a00-8b00-0000000127a1",
  LinkType.Produces,
  LEGACY_TARGET,
  SESSION_ENDPOINT
);

const SYNC_LINK: ArtifactLinkWithEndpoints = {
  ...link(
    "0199f1c4-12d3-7a00-8b00-0000000127a2",
    LinkType.RelatesTo,
    SESSION_ENDPOINT,
    SYNC_TARGET
  ),
  metadata: { linkKind: SessionArtifactLinkKind.SessionPr },
};
const ADDED_LINK: ArtifactLinkWithEndpoints = {
  ...link(
    "0199f1c4-12d3-7a00-8b00-0000000127a3",
    LinkType.RelatesTo,
    SESSION_ENDPOINT,
    ADDED_TARGET
  ),
  metadata: { origin: ArtifactLinkOrigin.Manual },
};

test("Cloud mode adds a Related to link on Session Details and unlinks it through the bridge", async () => {
  test.setTimeout(ARM_TIMEOUT_MS);
  const links = artifactLinkCloudRoutes();
  const server = await startAuthenticatedSessionDetailCloudServer({
    extraRoutes: links.route,
  });
  const dirs = makeSeededSessionsDirs("iss-12860-session-cloud");

  try {
    const seedLaunch = await launchAuthenticatedDesktopApp({
      env: { CLAUDE_HOME: dirs.claudeHome, CODEX_HOME: dirs.codexHome },
      userDataDir: dirs.userDataDir,
    });
    try {
      await waitForBranchesSchema(dirs.userDataDir);
      await seedAuthenticatedDesktopSession(seedLaunch.app, dirs.userDataDir);
    } finally {
      await seedLaunch.cleanup();
    }

    const { page, pageErrors, cleanup } = await launchAuthenticatedDesktopApp({
      beforeLaunch: (userDataDir) => {
        seedCloudSessionDetailProfile(userDataDir, server.origin, {});
      },
      cloudReadReadiness: drainedCloudReadReadiness(),
      env: {
        CLAUDE_HOME: dirs.claudeHome,
        CL_AUTH_API_ORIGIN: server.origin,
        CODEX_HOME: dirs.codexHome,
      },
      userDataDir: dirs.userDataDir,
    });
    try {
      await expect
        .poll(() =>
          page.evaluate(() => window.desktopApi.getDesktopAuthState())
        )
        .toMatchObject({
          organizationId: AUTHENTICATED_ORGANIZATION_ID,
          status: DesktopAuthStatus.Authenticated,
          userId: AUTHENTICATED_USER_ID,
        });
      await gotoHash(page, `/sessions/${CLOUD_SESSION_DETAIL_ID}?tab=details`);

      const associated = page.locator(
        detailsTabGroupSelector(DetailsTabGroupId.Associated)
      );

      const legacyRow = associated.getByText(LEGACY_SLUG, { exact: true });
      await expect(legacyRow).toBeVisible({ timeout: MOUNT_TIMEOUT_MS });
      await expect(
        associated.getByText(SYNC_SLUG, { exact: true })
      ).toBeVisible();

      await expect(rowMenu(page, LEGACY_SLUG)).toBeVisible();
      await expect(rowMenu(page, SYNC_SLUG)).toHaveCount(0);

      await associated
        .getByRole("button", { exact: true, name: LINKED_ARTIFACT_ADD_LABEL })
        .click();
      await page
        .getByRole("menuitem", { exact: true, name: RELATED_TO })
        .click();
      const search = page.getByRole("textbox", {
        exact: true,
        name: LINKED_ARTIFACT_SEARCH_LABEL,
      });
      await search.fill(ADDED_QUERY);
      const candidate = page.getByRole("button", { name: ADDED_SLUG });
      await expect(candidate).toBeVisible();
      await candidate.click();
      await expect
        .poll(() => links.creates)
        .toEqual([
          {
            linkType: LinkType.RelatesTo,
            sourceId: CLOUD_SESSION_DETAIL_ID,
            targetId: ADDED_TARGET.id,
          },
        ]);
      await expect(candidate).toHaveAttribute("aria-pressed", "true");
      await page.keyboard.press("Escape");
      await expect(search).toBeHidden();

      const addedRow = associated.getByText(ADDED_SLUG, { exact: true });
      await expect(addedRow).toBeVisible();
      // A removable row is the box holding its destination and its menu; it
      // states no relationship (ISS-14863).
      await expect(rowMenu(page, ADDED_SLUG).locator("xpath=..")).toContainText(
        ADDED_TARGET.name
      );

      await rowMenu(page, ADDED_SLUG).click();
      await page
        .getByRole("menuitem", { exact: true, name: UNLINK_ITEM_NAME })
        .click();
      await expect
        .poll(() => links.deletes)
        .toEqual([`/artifact-links/${ADDED_LINK.id}`]);
      await expect(addedRow).toHaveCount(0);
      await expect(legacyRow).toBeVisible();
      expect(links.candidateSearches).toContainEqual({
        artifactId: CLOUD_SESSION_DETAIL_ID,
        query: ADDED_QUERY,
      });
      expect(pageErrors).toEqual([]);
    } finally {
      await cleanup();
    }
  } finally {
    await server.close();
    cleanupSeededSessionsDirs(dirs);
  }
});

function artifactLinkCloudRoutes() {
  let stored: ArtifactLinkWithEndpoints[] = [LEGACY_LINK, SYNC_LINK];
  const creates: unknown[] = [];
  const deletes: string[] = [];
  const candidateSearches: {
    artifactId: string | null;
    query: string | null;
  }[] = [];
  const knownLinkPaths = new Set(
    [LEGACY_LINK, SYNC_LINK, ADDED_LINK].map(
      (known) => `/artifact-links/${known.id}`
    )
  );

  const route = (
    request: IncomingMessage,
    response: ServerResponse
  ): boolean => {
    const url = URL.parse(`${REQUEST_ORIGIN}${request.url ?? "/"}`);
    const pathname = url?.pathname;
    const isResolved =
      request.method === "GET" && pathname === "/artifact-links/resolved";
    const isCandidates =
      request.method === "GET" && pathname === "/artifact-links/candidates";
    const isCreate =
      request.method === "POST" && pathname === "/artifact-links";
    const isDelete =
      request.method === "DELETE" &&
      pathname !== undefined &&
      knownLinkPaths.has(pathname);
    if (
      !(url && pathname && (isResolved || isCandidates || isCreate || isDelete))
    ) {
      return false;
    }
    if (
      request.headers.authorization !== `Bearer ${AUTHENTICATED_ACCESS_TOKEN}`
    ) {
      rejectUnauthorized(response);
      return true;
    }
    if (isResolved) {
      const subject = url.searchParams.get("artifactId");
      const items = stored.filter(
        (known) => known.sourceId === subject || known.targetId === subject
      );
      writeApiResult(
        response,
        url.searchParams.get("paginated") === "true" ? { items } : items
      );
      return true;
    }
    if (isCandidates) {
      const artifactId = url.searchParams.get("artifactId");
      const query = url.searchParams.get("query");
      candidateSearches.push({ artifactId, query });
      const matches =
        artifactId === CLOUD_SESSION_DETAIL_ID && query === ADDED_QUERY;
      writeApiResult(response, {
        hasMore: false,
        targets: matches ? [ADDED_CANDIDATE] : [],
      });
      return true;
    }
    if (isDelete) {
      deletes.push(pathname);
      stored = stored.filter(
        (known) => pathname !== `/artifact-links/${known.id}`
      );
      writeApiResult(response, { deleted: true });
      return true;
    }
    const chunks: Buffer[] = [];
    request.on("data", (chunk: Buffer) => chunks.push(chunk));
    request.on("end", () => {
      creates.push(JSON.parse(Buffer.concat(chunks).toString("utf8")));
      stored = [...stored, ADDED_LINK];
      writeApiResult(response, ADDED_LINK);
    });
    return true;
  };

  return { candidateSearches, creates, deletes, route };
}

const ADDED_CANDIDATE: CustomFieldReferenceTarget = {
  artifactType: ArtifactType.Document,
  id: ADDED_TARGET.id,
  name: ADDED_TARGET.name,
  slug: ADDED_SLUG,
  status: "",
  subtype: ArtifactSubtype.Prd,
};

const REQUEST_ORIGIN = "http://127.0.0.1";

function rowMenu(page: Page, slug: string) {
  return page
    .locator(detailsTabGroupSelector(DetailsTabGroupId.Associated))
    .getByRole("button", {
      description: new RegExp(`^${slug}\\b`),
      name: ROW_MENU_NAME,
    });
}

function endpoint(
  overrides: Pick<
    ArtifactLinkEndpoint,
    "id" | "name" | "slug" | "subtype" | "type"
  >
): ArtifactLinkEndpoint {
  return {
    assigneeId: null,
    createdAt: FIXED_DATE,
    createdById: null,
    dueDate: null,
    externalUrl: null,
    organizationId: ORG_ID,
    priority: null,
    projectId: null,
    sortOrder: null,
    status: "",
    updatedAt: FIXED_DATE,
    ...overrides,
  };
}

function link(
  id: string,
  linkType: LinkType,
  source: ArtifactLinkEndpoint,
  target: ArtifactLinkEndpoint
): ArtifactLinkWithEndpoints {
  return {
    createdAt: FIXED_DATE,
    id,
    linkType,
    metadata: null,
    organizationId: ORG_ID,
    source,
    sourceId: source.id,
    target,
    targetId: target.id,
  };
}
