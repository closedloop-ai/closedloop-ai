import { Server } from "@hocuspocus/server";
import { DOCUMENT_FRAGMENT_FIELD } from "@repo/document-schema/collaboration-field";
import { afterEach, describe, expect, it } from "vitest";
import { type Doc, XmlElement, XmlText } from "yjs";
import { connectDocSyncDocumentWitness } from "./doc-sync-document";

const ROOM = "org-1:artifact:DOC-1";
const TOKEN = "token-witness";

let server: Server | undefined;

afterEach(async () => {
  await server?.destroy();
  server = undefined;
});

describe("connectDocSyncDocumentWitness", () => {
  it("reads the remote document's text and marks, and follows later edits", async () => {
    const url = await startServer((document) => {
      writeParagraph(document, [
        ["alpha ", {}],
        ["beta", { bold: {} }],
      ]);
    });

    const witness = await connectDocSyncDocumentWitness({
      url,
      room: ROOM,
      token: TOKEN,
    });
    try {
      expect(witness.snapshot()).toEqual({
        text: "alpha beta",
        marks: [
          { text: "alpha ", types: [] },
          { text: "beta", types: ["bold"] },
        ],
      });

      const connection = await requireServer().openDirectConnection(ROOM);
      await connection.transact((document) => {
        const fragment = document.getXmlFragment(DOCUMENT_FRAGMENT_FIELD);
        const paragraph = fragment.get(0);
        if (paragraph instanceof XmlElement) {
          const text = paragraph.get(0);
          if (text instanceof XmlText) {
            text.insert(text.length, " gamma");
          }
        }
      });
      await connection.disconnect();

      await expect.poll(() => witness.snapshot().text).toBe("alpha beta gamma");
    } finally {
      witness.close();
    }
  });

  it("rejects when doc-sync refuses the token", async () => {
    const url = await startServer(() => undefined);

    await expect(
      connectDocSyncDocumentWitness({ url, room: ROOM, token: "refused" })
    ).rejects.toThrow("doc-sync refused the witness token");
  });
});

async function startServer(seed: (document: Doc) => void): Promise<string> {
  server = new Server({
    port: 0,
    quiet: true,
    onAuthenticate: ({ token }) =>
      token === TOKEN ? Promise.resolve() : Promise.reject(new Error("bad")),
    onLoadDocument: ({ document }) => {
      seed(document);
      return Promise.resolve(document);
    },
  });
  await server.listen();
  return `ws://127.0.0.1:${server.address.port}`;
}

function requireServer() {
  if (!server) {
    throw new Error("the server is not started");
  }
  return server.hocuspocus;
}

function writeParagraph(
  document: Doc,
  runs: [text: string, attributes: Record<string, unknown>][]
): void {
  const fragment = document.getXmlFragment(DOCUMENT_FRAGMENT_FIELD);
  const paragraph = new XmlElement("paragraph");
  const text = new XmlText();
  paragraph.insert(0, [text]);
  fragment.insert(0, [paragraph]);
  let offset = 0;
  for (const [value, attributes] of runs) {
    text.insert(offset, value, attributes);
    offset += value.length;
  }
}
