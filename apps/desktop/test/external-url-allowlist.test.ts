import assert from "node:assert/strict";
import { afterAll, afterEach, beforeAll, describe, test } from "vitest";
import type {
  WithDb,
  WithPrisma,
} from "../src/main/dashboard/agent-dashboard-ipc-handler-wrappers.js";
import {
  isAllowedDesktopVerificationUrl,
  isAllowedExternalUrl,
} from "../src/main/settings/external-url-allowlist.js";
import {
  type ElectronModuleMock,
  registerElectronModuleMock,
} from "./helpers/electron-module-mock.js";
import {
  openedExternalUrls,
  registeredInvokeHandler,
  resetElectronModuleStub,
} from "./helpers/electron-module-stub.js";

test("isAllowedExternalUrl allows https URLs on known hosts", () => {
  assert.equal(isAllowedExternalUrl("https://github.com/closedloop-ai"), true);
  assert.equal(isAllowedExternalUrl("https://app.closedloop.ai/loops"), true);
  assert.equal(isAllowedExternalUrl("https://closedloop.ai"), true);
  assert.equal(isAllowedExternalUrl("https://docs.closedloop.ai/start"), true);
});

test("isAllowedExternalUrl rejects non-https schemes forwarded to the OS", () => {
  assert.equal(isAllowedExternalUrl("file:///etc/passwd"), false);
  assert.equal(isAllowedExternalUrl("http://github.com"), false);
  assert.equal(isAllowedExternalUrl("javascript:alert(1)"), false);
  assert.equal(isAllowedExternalUrl("custom-scheme://github.com"), false);
});

test("isAllowedExternalUrl rejects unknown hosts", () => {
  assert.equal(isAllowedExternalUrl("https://evil.com"), false);
  assert.equal(isAllowedExternalUrl("https://github.com.evil.com"), false);
});

test("isAllowedExternalUrl rejects embedded credentials", () => {
  assert.equal(isAllowedExternalUrl("https://user:pass@github.com"), false);
  assert.equal(isAllowedExternalUrl("https://user@github.com"), false);
});

test("isAllowedExternalUrl rejects unparseable input", () => {
  assert.equal(isAllowedExternalUrl("not a url"), false);
  assert.equal(isAllowedExternalUrl(""), false);
});

const CONNECT_PATH = "/settings/integrations/desktop/connect?code=ABCD";

test("isAllowedDesktopVerificationUrl accepts the configured origin (prod, stage, or any https host)", () => {
  assert.equal(
    isAllowedDesktopVerificationUrl(
      `https://app.closedloop.ai${CONNECT_PATH}`,
      "https://app.closedloop.ai"
    ),
    true
  );
  assert.equal(
    isAllowedDesktopVerificationUrl(
      `https://app.stage.closedloop.dev${CONNECT_PATH}`,
      "https://app.stage.closedloop.dev"
    ),
    true
  );
});

test("isAllowedDesktopVerificationUrl allows http only for loopback dev origins", () => {
  assert.equal(
    isAllowedDesktopVerificationUrl(
      `http://localhost:3000${CONNECT_PATH}`,
      "http://localhost:3000"
    ),
    true
  );
  assert.equal(
    isAllowedDesktopVerificationUrl(
      `http://127.0.0.1:3000${CONNECT_PATH}`,
      "http://127.0.0.1:3000"
    ),
    true
  );
  assert.equal(
    isAllowedDesktopVerificationUrl(
      `http://app.example.com${CONNECT_PATH}`,
      "http://app.example.com"
    ),
    false
  );
});

test("isAllowedDesktopVerificationUrl rejects a URL whose origin differs from the configured one", () => {
  assert.equal(
    isAllowedDesktopVerificationUrl(
      `https://evil.com${CONNECT_PATH}`,
      "https://app.closedloop.ai"
    ),
    false
  );
  assert.equal(
    isAllowedDesktopVerificationUrl(
      `http://localhost:9999${CONNECT_PATH}`,
      "http://localhost:3000"
    ),
    false
  );
  assert.equal(
    isAllowedDesktopVerificationUrl(
      `http://app.closedloop.ai${CONNECT_PATH}`,
      "https://app.closedloop.ai"
    ),
    false
  );
});

test("isAllowedDesktopVerificationUrl rejects non-web schemes, credentials, and unparseable input", () => {
  assert.equal(
    isAllowedDesktopVerificationUrl(
      "file:///etc/passwd",
      "https://app.closedloop.ai"
    ),
    false
  );
  assert.equal(
    isAllowedDesktopVerificationUrl(
      "app-evil://app.closedloop.ai",
      "https://app.closedloop.ai"
    ),
    false
  );
  assert.equal(
    isAllowedDesktopVerificationUrl(
      `https://user:pass@app.closedloop.ai${CONNECT_PATH}`,
      "https://app.closedloop.ai"
    ),
    false
  );
  assert.equal(
    isAllowedDesktopVerificationUrl("not a url", "https://app.closedloop.ai"),
    false
  );
  assert.equal(
    isAllowedDesktopVerificationUrl(
      `https://app.closedloop.ai${CONNECT_PATH}`,
      "garbage"
    ),
    false
  );
});

describe("desktop:db:open-pr only opens an allowlisted URL", () => {
  const OPEN_PR_CHANNEL = "desktop:db:open-pr";
  const TRUSTED_EVENT = { sender: {} };
  const PR_ID = "pr-1";

  let mock: ElectronModuleMock;
  let registerCatalogAndPackIpcHandlers: (deps: {
    withDb: WithDb;
    withPrisma: WithPrisma;
    invokeStoreOp: (name: string, args?: unknown[]) => Promise<unknown>;
  }) => void;

  beforeAll(async () => {
    mock = registerElectronModuleMock();
    const registrar = await import(
      "../src/main/dashboard/agent-dashboard-catalog-pack-ipc.js"
    );
    registerCatalogAndPackIpcHandlers =
      registrar.registerCatalogAndPackIpcHandlers as typeof registerCatalogAndPackIpcHandlers;
  });

  afterAll(() => {
    mock.deregister();
  });

  afterEach(() => {
    resetElectronModuleStub();
  });

  function registerWithPrUrl(prUrl: string | null): {
    reads: () => number;
  } {
    let reads = 0;
    const prisma = {
      client: {
        artifact: {
          findMany: () => {
            reads += 1;
            return Promise.resolve([
              {
                id: PR_ID,
                url: prUrl,
                prNumber: 1,
                repoFullName: "owner/repo",
                branchName: "feature",
                headSha: "abc",
                title: "A pull request",
                harness: "claude",
                observedAt: "2026-01-01T00:00:00.000Z",
                createdAt: "2026-01-01T00:00:00.000Z",
              },
            ]);
          },
        },
      },
    };
    const withPrisma: WithPrisma =
      (handler) =>
      async (_event, ...args) =>
        await handler(
          prisma as unknown as Parameters<typeof handler>[0],
          ...args
        );
    const withDb: WithDb =
      (handler) =>
      async (_event, ...args) =>
        await handler(
          undefined as unknown as Parameters<typeof handler>[0],
          ...args
        );
    registerCatalogAndPackIpcHandlers({
      withDb,
      withPrisma,
      invokeStoreOp: () => Promise.resolve(undefined),
    });
    return { reads: () => reads };
  }

  for (const prUrl of [
    "javascript:alert(1)",
    "file:///etc/passwd",
    "https://evil.example/x",
    "https://user:pass@github.com/owner/repo/pull/1",
    "not a url at all",
  ]) {
    test(`refuses ${prUrl}`, async () => {
      registerWithPrUrl(prUrl);

      await registeredInvokeHandler(OPEN_PR_CHANNEL)(TRUSTED_EVENT, PR_ID);

      assert.deepEqual(openedExternalUrls(), []);
    });
  }

  test("opens an allowlisted URL exactly once, unmodified", async () => {
    const allowed = "https://github.com/closedloop-ai/closedloop-ai/pull/1";
    registerWithPrUrl(allowed);

    await registeredInvokeHandler(OPEN_PR_CHANNEL)(TRUSTED_EVENT, PR_ID);

    assert.deepEqual(openedExternalUrls(), [allowed]);
  });

  test("a non-string id is refused BEFORE the store is read", async () => {
    const { reads } = registerWithPrUrl(
      "https://github.com/closedloop-ai/closedloop-ai/pull/1"
    );

    await registeredInvokeHandler(OPEN_PR_CHANNEL)(TRUSTED_EVENT, 42);

    assert.equal(reads(), 0, "the guard must return before listPullRequests");
    assert.deepEqual(openedExternalUrls(), []);
  });

  test("a well-formed id matching no stored row reads, then opens nothing", async () => {
    const { reads } = registerWithPrUrl(
      "https://github.com/closedloop-ai/closedloop-ai/pull/1"
    );

    await registeredInvokeHandler(OPEN_PR_CHANNEL)(TRUSTED_EVENT, "missing");

    assert.equal(reads(), 1);
    assert.deepEqual(openedExternalUrls(), []);
  });
});
