import { randomUUID } from "node:crypto";
import fs from "node:fs";
import type { IncomingMessage, ServerResponse } from "node:http";
import os from "node:os";
import path from "node:path";
import { expect, test } from "@playwright/test";
import { UNDO_KEYBINDINGS_FLAG_KEY } from "@repo/api/src/types/undo-keybindings-flag.ts";
import { z } from "zod";
import {
  assertEditorCaret,
  assertEditorDurableReload,
  assertEditorUndoRedo,
  EditorFormatting,
  formatEditorSelection,
  pasteEditorReplacement,
  readyConnectedEditor,
  selectEditorText,
} from "../../../../e2e/helpers/editor-contract";
import {
  AUTHENTICATED_ACCESS_TOKEN,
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
const ORGANIZATION_ID = "12432000-0000-4000-8000-0000000000a1";
const INITIAL_CONTENT = "alpha beta gamma";
const REPLACEMENT = "delta";
const FLAGS = {
  [UNDO_KEYBINDINGS_FLAG_KEY]: true,
  labsNav: true,
};
const TOKEN_REQUEST = z.object({ room: z.string().min(1) });

type QualificationDocument = EditorDocument & {
  readonly room: string;
};

test("connected Electron document on doc-sync preserves native formatting, paste and Yjs undo", async () => {
  test.setTimeout(180_000);
  const formatting = qualificationDocument("formatting");
  const pasting = qualificationDocument("pasting");
  const documents = [formatting, pasting];
  const routeErrors: unknown[] = [];
  const tokenRooms: string[] = [];
  const failures: unknown[] = [];
  let activeDocument = formatting;
  let docSync: DocSyncTestServer | undefined;
  let launched: Awaited<ReturnType<typeof launchShellSidebarApp>> | undefined;
  let server:
    | Awaited<ReturnType<typeof startNavigationCloudServer>>
    | undefined;
  let clipboardBefore:
    | { text: string; html: string; rtf: string; image: string }
    | undefined;
  const userDataDir = fs.mkdtempSync(
    path.join(os.tmpdir(), "desktop-editor-shortcuts-")
  );
  try {
    const started = await startDocSyncServer();
    docSync = started;
    for (const document of documents) {
      await started.seedDocument(
        ORGANIZATION_ID,
        document.slug,
        INITIAL_CONTENT
      );
    }
    const snapshot = (document: QualificationDocument) =>
      started.snapshotDocument(ORGANIZATION_ID, document.slug);
    server = await startNavigationCloudServer({
      featureFlags: FLAGS,
      organizationId: ORGANIZATION_ID,
      extraRoutes: (request, response) =>
        routeEditorFixture(request, response, {
          docSync: started,
          documents,
          activeDocument: () => activeDocument,
          routeErrors,
          tokenRooms,
        }),
    });
    launched = await launchShellSidebarApp({
      apiOrigin: server.origin,
      flags: FLAGS,
      profileId: "editor-shortcuts",
      profileName: "Editor shortcuts qualification",
      sameProcessSessionSeed:
        createAuthenticatedDesktopSessionRecord(ORGANIZATION_ID),
      userDataDir,
    });
    const { app, page, pageErrors } = launched;
    clipboardBefore = await app.evaluate(({ clipboard }) => ({
      text: clipboard.readText(),
      html: clipboard.readHTML(),
      rtf: clipboard.readRTF(),
      image: clipboard.readImage().toDataURL(),
    }));
    await started.routeDocSync(page);
    await gotoHash(page, `/documents/${formatting.slug}`);
    const editor = await readyConnectedEditor(page);
    await expect.poll(() => editor.innerText()).toBe(INITIAL_CONTENT);
    await expect.poll(() => tokenRooms).toContain(formatting.room);
    const selections = [
      { from: 0, to: 5, text: "alpha", mark: EditorFormatting.Bold },
      { from: 6, to: 10, text: "beta", mark: EditorFormatting.Italic },
      { from: 11, to: 16, text: "gamma", mark: EditorFormatting.Underline },
    ];
    for (const selection of selections) {
      await selectEditorText(
        page,
        editor,
        INITIAL_CONTENT,
        selection.from,
        selection.to
      );
      await formatEditorSelection(page, editor, selection.mark, selection.text);
      if (selection.mark === EditorFormatting.Bold) {
        await page.keyboard.press("ControlOrMeta+z");
        await expect(editor.locator("strong")).toHaveCount(0);
        await expect(editor).toHaveText(INITIAL_CONTENT);
        await page.keyboard.press("ControlOrMeta+Shift+z");
        await expect(editor.locator("strong")).toHaveText("alpha");
        await expect(editor).toHaveText(INITIAL_CONTENT);
      }
    }
    await expect
      .poll(async () => {
        const remote = await snapshot(formatting);
        return selections.every((selection) =>
          remote.marks.some(
            (mark) =>
              mark.text === selection.text &&
              mark.types.includes(selection.mark)
          )
        );
      })
      .toBe(true);
    await expect
      .poll(async () => (await snapshot(formatting)).text)
      .toBe(INITIAL_CONTENT);
    const reloaded = await assertEditorDurableReload({
      page,
      reload: async () => {
        await page.reload();
      },
      content: INITIAL_CONTENT,
    });
    await expect(reloaded.locator("strong")).toHaveText("alpha");
    await expect(reloaded.locator("em")).toHaveText("beta");
    await expect(reloaded.locator("u")).toHaveText("gamma");

    const nextUrl = new URL(page.url());
    nextUrl.hash = `/documents/${pasting.slug}`;
    await page.goto("about:blank");
    activeDocument = pasting;
    await page.goto(nextUrl.href);
    const pasteEditor = await readyConnectedEditor(page);
    await expect.poll(() => pasteEditor.innerText()).toBe(INITIAL_CONTENT);
    await expect.poll(() => tokenRooms).toContain(pasting.room);
    const after = await pasteEditorReplacement({
      page,
      editor: pasteEditor,
      content: INITIAL_CONTENT,
      from: 6,
      to: 10,
      replacement: REPLACEMENT,
      clipboard: (text) =>
        app.evaluate(({ clipboard }, value) => {
          clipboard.writeText(value);
          return clipboard.readText();
        }, text),
    });
    await expect.poll(async () => (await snapshot(pasting)).text).toBe(after);
    await assertEditorUndoRedo({
      page,
      editor: pasteEditor,
      before: INITIAL_CONTENT,
      after,
    });
    await assertEditorCaret(pasteEditor, 6 + REPLACEMENT.length);
    await expect.poll(async () => (await snapshot(pasting)).text).toBe(after);
    await expect
      .poll(async () =>
        (await snapshot(pasting)).marks.every((mark) => mark.types.length === 0)
      )
      .toBe(true);
    await assertEditorDurableReload({
      page,
      reload: async () => {
        await page.reload();
      },
      content: after,
    });
    expect(new Set(tokenRooms)).toEqual(
      new Set(documents.map((document) => document.room))
    );
    expect(routeErrors).toEqual([]);
    expect(pageErrors).toEqual([]);
  } catch (error) {
    failures.push(error);
  } finally {
    if (launched) {
      if (clipboardBefore !== undefined) {
        try {
          await launched.app.evaluate(
            ({ clipboard, nativeImage }, previous) =>
              clipboard.write({
                text: previous.text,
                html: previous.html,
                rtf: previous.rtf,
                image: nativeImage.createFromDataURL(previous.image),
              }),
            clipboardBefore
          );
        } catch (error) {
          failures.push(error);
        }
      }
      try {
        await launched.cleanup();
      } catch (error) {
        failures.push(error);
      }
    }
    if (server) {
      try {
        await closeServer(server.server);
      } catch (error) {
        failures.push(error);
      }
    }
    try {
      await docSync?.stop();
    } catch (error) {
      failures.push(error);
    }
    fs.rmSync(userDataDir, { recursive: true, force: true });
  }
  failures.push(...routeErrors);
  if (launched && launched.pageErrors.length > 0) {
    failures.push(
      new Error("The native renderer recorded qualification errors")
    );
  }
  if (failures.length === 1) {
    throw failures[0];
  }
  if (failures.length > 1) {
    throw new AggregateError(
      failures,
      "Connected Electron editor qualification failed"
    );
  }
});

function qualificationDocument(label: string): QualificationDocument {
  const slug = `DOC-iss12432-${label}-${randomUUID()}`;
  return {
    id: randomUUID(),
    organizationId: ORGANIZATION_ID,
    slug,
    title: `ISS-12432 ${label}`,
    room: `${ORGANIZATION_ID}:artifact:${slug}`,
  };
}

type EditorFixtureState = {
  readonly docSync: DocSyncTestServer;
  readonly documents: readonly QualificationDocument[];
  readonly activeDocument: () => QualificationDocument;
  readonly routeErrors: unknown[];
  readonly tokenRooms: string[];
};

function routeEditorFixture(
  request: IncomingMessage,
  response: ServerResponse,
  state: EditorFixtureState
): boolean {
  const url = new URL(request.url ?? "/", "http://127.0.0.1");
  if (request.method === "POST" && url.pathname === DOC_SYNC_TOKEN_PATH) {
    mintFixtureToken(request, state).then(
      (issued) =>
        writeApiResult(response, { ...issued, url: DOC_SYNC_STAGE_URL }),
      (error: unknown) => {
        state.routeErrors.push(error);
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
  if (url.pathname === "/users") {
    writeApiResult(response, [editorUser(ORGANIZATION_ID)]);
    return true;
  }
  const document = state.documents.find(
    (entry) => url.pathname === `/documents/by-slug/${entry.slug}`
  );
  if (document) {
    writeApiResult(response, editorDocumentResponse(document));
    return true;
  }
  if (
    url.pathname === "/artifact-links/resolved" ||
    url.pathname === "/projects" ||
    state.documents.some((entry) =>
      url.pathname.startsWith(`/documents/${entry.id}/versions`)
    )
  ) {
    writeApiResult(response, []);
    return true;
  }
  return false;
}

async function mintFixtureToken(
  request: IncomingMessage,
  state: EditorFixtureState
) {
  if (
    request.headers.authorization !== `Bearer ${AUTHENTICATED_ACCESS_TOKEN}`
  ) {
    throw new Error("The token request carried no desktop session bearer");
  }
  const { room } = TOKEN_REQUEST.parse(await readJsonBody(request));
  state.tokenRooms.push(room);
  const document = state.activeDocument();
  if (room !== document.room) {
    throw new Error(`The token request named a room outside ${document.slug}`);
  }
  return await state.docSync.mintToken(ORGANIZATION_ID, document.slug);
}
