import fs from "node:fs";
import type { IncomingMessage, ServerResponse } from "node:http";
import os from "node:os";
import path from "node:path";
import { expect, test } from "@playwright/test";
import {
  assertEditorDurableReload,
  readyConnectedEditor,
} from "../../../../e2e/helpers/editor-contract";
import {
  closeServer,
  createAuthenticatedDesktopSessionRecord,
  writeApiResult,
} from "./helpers/branch-details-authenticated-cloud";
import { readJsonBody } from "./helpers/branches-cloud-fixture";
import { gotoHash } from "./helpers/desktop-app";
import {
  DOC_SYNC_STAGE_URL,
  type DocSyncTestServer,
  startDocSyncServer,
} from "./helpers/doc-sync-server";
import {
  type EditorDocument,
  editorDocumentResponse,
  editorUser,
  routeEditorPrerequisites,
} from "./helpers/document-editor-cloud";
import {
  launchShellSidebarApp,
  startNavigationCloudServer,
} from "./helpers/shell-navigation-cloud";

const DOC_SYNC_TOKEN_PATH = "/doc-sync/token";
const FLAGS = { labsNav: true };

const ORGANIZATION_ID = "18500000-0000-4000-8000-0000000000a1";
const DOCUMENT: EditorDocument = {
  id: "18500000-0000-4000-8000-000000000001",
  organizationId: ORGANIZATION_ID,
  slug: "DOC-185",
  title: "Doc-sync connection",
};
const DOC_SYNC_ROOM = `${ORGANIZATION_ID}:artifact:${DOCUMENT.slug}`;
const TYPED_TEXT = "Typed into a packaged Desktop editor";
const CSP_HEADER = "content-security-policy";
const CSP_META = 'meta[http-equiv="Content-Security-Policy"]';
const CONNECT_SRC = /(?:^|;)\s*connect-src\s+([^;]*)/;
const WHITESPACE = /\s+/;

test("a packaged Desktop editor edits a document on doc-sync under the shipped CSP", async () => {
  test.setTimeout(180_000);
  const docSync = await startDocSyncServer();
  const routeErrors: unknown[] = [];
  const tokenRequests: unknown[] = [];
  const server = await startNavigationCloudServer({
    featureFlags: FLAGS,
    organizationId: ORGANIZATION_ID,
    extraRoutes: (request, response) =>
      routeDocument(request, response, {
        docSync,
        routeErrors,
        tokenRequests,
      }),
  });
  const userDataDir = fs.mkdtempSync(
    path.join(os.tmpdir(), "desktop-doc-sync-editor-")
  );
  try {
    const { page, pageErrors, cleanup } = await launchShellSidebarApp({
      apiOrigin: server.origin,
      flags: FLAGS,
      profileId: "doc-sync-editor",
      profileName: "Doc-sync editor E2E",
      sameProcessSessionSeed:
        createAuthenticatedDesktopSessionRecord(ORGANIZATION_ID),
      userDataDir,
    });
    try {
      await docSync.routeDocSync(page);
      await gotoHash(page, `/documents/${DOCUMENT.slug}`);
      const editor = await readyConnectedEditor(page);
      await page.keyboard.type(TYPED_TEXT);
      await expect.poll(() => editor.innerText()).toBe(TYPED_TEXT);
      let headerPolicy: string | null | undefined;
      await assertEditorDurableReload({
        page,
        reload: async () => {
          const reloaded = await page.reload();
          headerPolicy = await reloaded?.headerValue(CSP_HEADER);
        },
        content: TYPED_TEXT,
      });
      expect(connectSources(headerPolicy)).toContain(DOC_SYNC_STAGE_URL);
      expect(
        connectSources(await page.locator(CSP_META).getAttribute("content"))
      ).toContain(DOC_SYNC_STAGE_URL);
      expect(tokenRequests).not.toHaveLength(0);
      for (const body of tokenRequests) {
        expect(body).toEqual({ room: DOC_SYNC_ROOM });
      }
      expect(routeErrors).toEqual([]);
      expect(pageErrors).toEqual([]);
    } finally {
      await cleanup();
    }
  } finally {
    await closeServer(server.server);
    await docSync.stop();
    fs.rmSync(userDataDir, { force: true, recursive: true });
  }
});

function connectSources(policy: string | null | undefined): string[] {
  return CONNECT_SRC.exec(policy ?? "")?.[1]?.split(WHITESPACE) ?? [];
}

type DocumentRouteState = {
  readonly docSync: DocSyncTestServer;
  readonly routeErrors: unknown[];
  readonly tokenRequests: unknown[];
};

function routeDocument(
  request: IncomingMessage,
  response: ServerResponse,
  { docSync, routeErrors, tokenRequests }: DocumentRouteState
): boolean {
  const url = new URL(request.url ?? "/", "http://127.0.0.1");
  if (request.method === "POST" && url.pathname === DOC_SYNC_TOKEN_PATH) {
    readJsonBody(request)
      .then((body) => {
        tokenRequests.push(body);
        return docSync.mintToken(DOCUMENT.organizationId, DOCUMENT.slug);
      })
      .then(
        (issued) =>
          writeApiResult(response, { ...issued, url: DOC_SYNC_STAGE_URL }),
        (error: unknown) => {
          routeErrors.push(error);
          response.statusCode = 500;
          response.end();
        }
      );
    return true;
  }
  if (routeEditorPrerequisites(request, response, ORGANIZATION_ID)) {
    return true;
  }
  if (request.method !== "GET") {
    return false;
  }
  switch (url.pathname) {
    case "/users":
      writeApiResult(response, [editorUser(ORGANIZATION_ID)]);
      return true;
    case `/documents/by-slug/${DOCUMENT.slug}`:
      writeApiResult(response, editorDocumentResponse(DOCUMENT));
      return true;
    case "/artifact-links/resolved":
    case "/projects":
    case `/documents/${DOCUMENT.id}/versions`:
      writeApiResult(response, []);
      return true;
    default:
      return false;
  }
}
