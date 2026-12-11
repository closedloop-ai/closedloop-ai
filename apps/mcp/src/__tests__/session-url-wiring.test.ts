import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import {
  DOCUMENT_ROUTE_PREFIX,
  DocumentType,
} from "@repo/api/src/types/document.js";
import { afterAll, describe, expect, it, vi } from "vitest";

const { originalInternalApiSecret } = vi.hoisted(() => {
  const original = process.env.INTERNAL_API_SECRET;
  process.env.INTERNAL_API_SECRET = "test-internal-secret";
  return { originalInternalApiSecret: original };
});

vi.mock("../api-client.js", () => ({
  checkApiReachable: vi.fn(),
  createApiClient: vi.fn(() => ({
    put: vi.fn(async () => ({ slug: "PRD-7", type: DocumentType.Prd })),
  })),
  verifyApiKey: vi.fn(),
}));

const RENAMED_ORG_ID = "org-renamed-id";
const RENEWED_ORG_ID = "org-renewed-id";
const DB_FAILURE_ORG_ID = "org-db-failure-id";
const DB_FAILURE_MESSAGE = "connection terminated unexpectedly";

const ORG_SLUGS_BY_ID: Record<string, string> = {
  "org-a-id": "org-a",
  "org-b-id": "org-b",
  [RENAMED_ORG_ID]: "before-rename",
  [RENEWED_ORG_ID]: "renew-before",
};

function flushPendingRefresh(): Promise<void> {
  return new Promise((resolve) => {
    setImmediate(resolve);
  });
}

vi.mock("@repo/database", () => {
  const db = {
    organization: {
      findUnique: ({ where }: { where: { id: string } }) => {
        if (where.id === DB_FAILURE_ORG_ID) {
          return Promise.reject(new Error(DB_FAILURE_MESSAGE));
        }
        const slug = ORG_SLUGS_BY_ID[where.id];
        return Promise.resolve(slug ? { slug } : null);
      },
    },
  };
  const withDb = Object.assign(
    async <T>(fn: (client: typeof db) => Promise<T> | T): Promise<T> => fn(db),
    {
      tx: async <T>(fn: (client: typeof db) => Promise<T>): Promise<T> =>
        fn(db),
    }
  );
  return { withDb };
});

import { __testables } from "../index.js";
import { READ_SCOPE, WRITE_SCOPE } from "../oauth-scopes.js";
import { ORG_SLUG_TTL_MS } from "../session-urls.js";

const { createMcpServer } = __testables;

afterAll(() => {
  if (originalInternalApiSecret === undefined) {
    Reflect.deleteProperty(process.env, "INTERNAL_API_SECRET");
    return;
  }
  process.env.INTERNAL_API_SECRET = originalInternalApiSecret;
});

type ToolHandler = (
  input: Record<string, unknown>,
  extra: Record<string, unknown>
) => Promise<{ content: { text?: string }[]; isError?: boolean }>;

async function captureUpdateDocumentHandler(
  organizationId: string
): Promise<ToolHandler> {
  let handler: ToolHandler | undefined;
  const spy = vi
    .spyOn(McpServer.prototype, "registerTool")
    .mockImplementation((name: string, _config: unknown, callback: unknown) => {
      if (name === "update-document") {
        handler = callback as ToolHandler;
      }
      return undefined as never;
    });
  try {
    await createMcpServer(
      {
        organizationId,
        scopes: [READ_SCOPE, WRITE_SCOPE],
        userId: "user_1",
      },
      "sk_live_test",
      [READ_SCOPE, WRITE_SCOPE]
    );
  } finally {
    spy.mockRestore();
  }
  if (!handler) {
    throw new Error("update-document was not registered");
  }
  return handler;
}

async function drivenWebUrl(handler: ToolHandler): Promise<string> {
  const result = await handler({ documentId: "PRD-7", title: "status" }, {});
  if (result.isError) {
    throw new Error(`tool handler errored: ${result.content[0]?.text}`);
  }
  const payload = JSON.parse(result.content[0]?.text ?? "{}") as {
    webUrl?: string;
  };
  return payload.webUrl ?? "";
}

describe("per-session webUrl org slugs (ISS-6570)", () => {
  it("keeps each session's webUrls on its own org slug across interleaved session creation", async () => {
    const orgA = await captureUpdateDocumentHandler("org-a-id");
    const orgB = await captureUpdateDocumentHandler("org-b-id");

    expect(await drivenWebUrl(orgB)).toBe(
      `https://app.closedloop.ai/org-b/${DOCUMENT_ROUTE_PREFIX}/PRD-7`
    );
    expect(await drivenWebUrl(orgA)).toBe(
      `https://app.closedloop.ai/org-a/${DOCUMENT_ROUTE_PREFIX}/PRD-7`
    );
  });

  it("degrades to org-less webUrls when the org slug cannot be resolved", async () => {
    const handler = await captureUpdateDocumentHandler("unknown-org-id");
    expect(await drivenWebUrl(handler)).toBe(
      `https://app.closedloop.ai/${DOCUMENT_ROUTE_PREFIX}/PRD-7`
    );
  });

  it("still initializes with org-less webUrls when the org slug lookup rejects", async () => {
    const handler = await captureUpdateDocumentHandler(DB_FAILURE_ORG_ID);
    expect(await drivenWebUrl(handler)).toBe(
      `https://app.closedloop.ai/${DOCUMENT_ROUTE_PREFIX}/PRD-7`
    );
  });

  it("drops a stale org slug rather than emit it, then adopts the org's renamed slug", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    try {
      const handler = await captureUpdateDocumentHandler(RENAMED_ORG_ID);
      expect(await drivenWebUrl(handler)).toBe(
        `https://app.closedloop.ai/before-rename/${DOCUMENT_ROUTE_PREFIX}/PRD-7`
      );

      ORG_SLUGS_BY_ID[RENAMED_ORG_ID] = "after-rename";
      vi.setSystemTime(Date.now() + ORG_SLUG_TTL_MS + 1);

      expect(await drivenWebUrl(handler)).toBe(
        `https://app.closedloop.ai/${DOCUMENT_ROUTE_PREFIX}/PRD-7`
      );

      const refreshed = await vi.waitFor(async () => {
        const url = await drivenWebUrl(handler);
        expect(url).not.toBe(
          `https://app.closedloop.ai/${DOCUMENT_ROUTE_PREFIX}/PRD-7`
        );
        return url;
      });
      expect(refreshed).toBe(
        `https://app.closedloop.ai/after-rename/${DOCUMENT_ROUTE_PREFIX}/PRD-7`
      );
    } finally {
      ORG_SLUGS_BY_ID[RENAMED_ORG_ID] = "before-rename";
      vi.useRealTimers();
    }
  });

  it("renews a live session's slug before expiry instead of degrading", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    try {
      const handler = await captureUpdateDocumentHandler(RENEWED_ORG_ID);
      expect(await drivenWebUrl(handler)).toBe(
        `https://app.closedloop.ai/renew-before/${DOCUMENT_ROUTE_PREFIX}/PRD-7`
      );

      ORG_SLUGS_BY_ID[RENEWED_ORG_ID] = "renew-after";

      vi.setSystemTime(Date.now() + ORG_SLUG_TTL_MS / 2 + 1);
      expect(await drivenWebUrl(handler)).toBe(
        `https://app.closedloop.ai/renew-before/${DOCUMENT_ROUTE_PREFIX}/PRD-7`
      );
      await flushPendingRefresh();

      vi.setSystemTime(Date.now() + ORG_SLUG_TTL_MS / 2 + 1);
      expect(await drivenWebUrl(handler)).toBe(
        `https://app.closedloop.ai/renew-after/${DOCUMENT_ROUTE_PREFIX}/PRD-7`
      );
    } finally {
      ORG_SLUGS_BY_ID[RENEWED_ORG_ID] = "renew-before";
      vi.useRealTimers();
    }
  });
});
