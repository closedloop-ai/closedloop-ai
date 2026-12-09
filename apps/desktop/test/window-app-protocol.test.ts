import type * as Fs from "node:fs";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  afterAll,
  afterEach,
  beforeAll,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import type * as DocumentAssetProxy from "../src/main/ipc/document-asset-proxy.js";
import { resolveTranscriptCacheDir } from "../src/main/transcript/transcript-read-cache.js";
import { DesktopWindow } from "../src/main/window.js";
import { CONTENT_SECURITY_POLICY_HEADER } from "../src/shared/content-security-policy.js";

type ProtocolHandler = (request: Request) => Response | Promise<Response>;

const state = vi.hoisted(() => ({
  userDataDir: "",
  handle: vi.fn<(scheme: string, handler: ProtocolHandler) => void>(),
  serveDocumentAsset: vi.fn(
    (_request: Request, cors: Record<string, string>) =>
      new Response("doc", { status: 299, headers: cors })
  ),
  actualFs: null as typeof Fs | null,
}));

vi.mock("electron", () => ({
  app: {
    isPackaged: false,
    getPath: () => state.userDataDir,
    on: vi.fn(),
    off: vi.fn(),
    focus: vi.fn(),
  },
  protocol: { handle: state.handle },
  screen: { getDisplayMatching: vi.fn() },
  powerMonitor: { on: vi.fn(), off: vi.fn() },
  shell: { openExternal: vi.fn() },
}));

vi.mock("node:fs", async (importOriginal) => {
  const actual = await importOriginal<typeof Fs>();
  state.actualFs = actual;
  return {
    ...actual,
    default: actual,
    existsSync: vi.fn(actual.existsSync),
    realpathSync: vi.fn(actual.realpathSync),
    statSync: vi.fn(actual.statSync),
    readFileSync: vi.fn(actual.readFileSync),
  };
});

vi.mock("../src/main/lifecycle/create-desktop-browser-window.js", async () => {
  const { FakeBrowserWindow } = await import(
    "./helpers/fake-desktop-browser-window.js"
  );
  return {
    GOLDEN_WINDOW_TITLE: "golden",
    createDesktopBrowserWindow: (options: unknown) =>
      new FakeBrowserWindow(options),
  };
});

vi.mock("../src/main/ipc/document-asset-proxy.js", async (importOriginal) => {
  const actual = await importOriginal<typeof DocumentAssetProxy>();
  return { ...actual, serveDocumentAsset: state.serveDocumentAsset };
});

vi.mock("../src/main/logging/gateway-logger.js", () => ({
  gatewayLog: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));

vi.mock("../src/main/telemetry/renderer-health-telemetry.js", () => ({
  createRendererHealthReporter: () => ({
    installListeners: vi.fn(),
    reportReloadBudgetExhausted: vi.fn(),
    dispose: vi.fn(),
  }),
}));

const existsSyncMock = vi.mocked(existsSync);
const realpathSyncMock = vi.mocked(realpathSync);
const statSyncMock = vi.mocked(statSync);
const readFileSyncMock = vi.mocked(readFileSync);

const TEST_DIR = path.dirname(fileURLToPath(import.meta.url));
const DESIGN_INDEX_HTML = path.resolve(
  TEST_DIR,
  "..",
  "src",
  "renderer",
  "design-system",
  "index.html"
);
const LOOPBACK_ORIGIN = "http://127.0.0.1:5173";
const TRANSCRIPT_SHA = "a".repeat(64);
const TRANSCRIPT_BODY = '{"type":"user"}\n';

let handler: ProtocolHandler;
let registrationCalls: unknown[][] = [];

function request(url: string, init?: RequestInit): Request {
  return new Request(url, init);
}

beforeAll(() => {
  state.userDataDir = mkdtempSync(path.join(tmpdir(), "window-app-protocol-"));
  const first = new DesktopWindow();
  first.init();
  const second = new DesktopWindow();
  second.init();
  registrationCalls = [...state.handle.mock.calls];
  const [, registered] = state.handle.mock.calls[0] ?? [];
  if (!registered) {
    throw new Error("app:// protocol handler was not registered");
  }
  handler = registered;
});

afterAll(() => {
  rmSync(state.userDataDir, { recursive: true, force: true });
});

afterEach(() => {
  const actual = state.actualFs;
  if (!actual) {
    throw new Error("node:fs mock did not capture the real module");
  }
  existsSyncMock.mockImplementation(actual.existsSync);
  realpathSyncMock.mockImplementation(actual.realpathSync);
  statSyncMock.mockImplementation(actual.statSync);
  readFileSyncMock.mockImplementation(actual.readFileSync);
  state.serveDocumentAsset.mockClear();
});

describe("app:// protocol registration", () => {
  it("registers the app scheme once across two windows' initial loads", () => {
    expect(registrationCalls).toHaveLength(1);
    expect(registrationCalls[0]?.[0]).toBe("app");
  });
});

describe("app:// request validation", () => {
  it("answers 400 when the request URL cannot be parsed", async () => {
    const bad = request("app://renderer/design-system/index.html");
    Object.defineProperty(bad, "url", { value: "not a url" });
    const response = await handler(bad);
    expect(response.status).toBe(400);
    expect(await response.text()).toBe("Bad request");
  });

  it("answers 404 for a foreign scheme", async () => {
    const response = await handler(
      request("http://renderer/design-system/index.html")
    );
    expect(response.status).toBe(404);
  });

  it("answers 404 for a foreign host", async () => {
    const response = await handler(
      request("app://other/design-system/index.html")
    );
    expect(response.status).toBe(404);
  });

  it("answers 400 when the pathname is not valid percent-encoding", async () => {
    const response = await handler(
      request("app://renderer/design-system/%E0%A4%A")
    );
    expect(response.status).toBe(400);
  });

  it("answers 404 for an encoded NUL byte before the method check", async () => {
    const response = await handler(
      request("app://renderer/design-system/index%00.html", { method: "POST" })
    );
    expect(response.status).toBe(404);
  });

  it("answers 404 for an encoded backslash before the method check", async () => {
    const response = await handler(
      request("app://renderer/design-system/a%5Cindex.html", {
        method: "POST",
      })
    );
    expect(response.status).toBe(404);
  });

  it("answers 405 for a non-GET outside document assets", async () => {
    const response = await handler(
      request("app://renderer/design-system/index.html", { method: "POST" })
    );
    expect(response.status).toBe(405);
    expect(state.serveDocumentAsset).not.toHaveBeenCalled();
  });
});

describe("app:// document assets", () => {
  it("hands a non-GET document-asset request to the proxy with dev CORS headers", async () => {
    const req = request("app://renderer/document-assets/x", {
      method: "POST",
      headers: { Origin: LOOPBACK_ORIGIN },
    });
    const response = await handler(req);
    expect(response.status).toBe(299);
    expect(state.serveDocumentAsset).toHaveBeenCalledWith(req, {
      "Access-Control-Allow-Origin": LOOPBACK_ORIGIN,
      Vary: "Origin",
    });
  });

  it("hands a GET document-asset request to the proxy with no CORS headers", async () => {
    const req = request("app://renderer/document-assets/y");
    await handler(req);
    expect(state.serveDocumentAsset).toHaveBeenCalledWith(req, {});
  });
});

describe("app:// cached transcripts", () => {
  const transcriptUrl = `app://renderer/transcripts/${TRANSCRIPT_SHA}.jsonl`;

  it("answers 404 without CORS when the transcript is not cached", async () => {
    const response = await handler(request(transcriptUrl));
    expect(response.status).toBe(404);
    expect(response.headers.get("Access-Control-Allow-Origin")).toBeNull();
    expect(state.serveDocumentAsset).not.toHaveBeenCalled();
  });

  it("echoes a loopback origin on the 404", async () => {
    const response = await handler(
      request(transcriptUrl, { headers: { Origin: LOOPBACK_ORIGIN } })
    );
    expect(response.status).toBe(404);
    expect(response.headers.get("Access-Control-Allow-Origin")).toBe(
      LOOPBACK_ORIGIN
    );
    expect(response.headers.get("Vary")).toBe("Origin");
  });

  it("streams a cached transcript from userData with no-store headers", async () => {
    const cacheDir = resolveTranscriptCacheDir(state.userDataDir);
    mkdirSync(cacheDir, { recursive: true });
    writeFileSync(
      path.join(cacheDir, `${TRANSCRIPT_SHA}.jsonl`),
      TRANSCRIPT_BODY
    );
    const response = await handler(
      request(transcriptUrl, { headers: { Origin: "https://evil.example" } })
    );
    expect(response.status).toBe(200);
    expect(response.headers.get("Content-Type")).toBe("application/x-ndjson");
    expect(response.headers.get("Content-Length")).toBe(
      String(Buffer.byteLength(TRANSCRIPT_BODY))
    );
    expect(response.headers.get("Cache-Control")).toBe("no-store");
    expect(response.headers.get("Access-Control-Allow-Origin")).toBeNull();
    expect(await response.text()).toBe(TRANSCRIPT_BODY);
  });
});

describe("app:// bundled renderer assets", () => {
  it("answers 404 for a path outside design-system and assets", async () => {
    const response = await handler(request("app://renderer/other/index.html"));
    expect(response.status).toBe(404);
  });

  it("answers 403 for an encoded traversal segment", async () => {
    const response = await handler(
      request("app://renderer/design-system/%2E%2E%2Fsecret.html")
    );
    expect(response.status).toBe(403);
  });

  it("answers 404 for an extension the scheme does not serve", async () => {
    existsSyncMock.mockReturnValue(true);
    const response = await handler(
      request("app://renderer/design-system/renderer-ready-signal.ts")
    );
    expect(response.status).toBe(404);
  });

  it("answers 404 when the file does not exist", async () => {
    const response = await handler(
      request("app://renderer/design-system/missing.js")
    );
    expect(response.status).toBe(404);
    expect(existsSyncMock).toHaveBeenCalledWith(
      path.join(path.dirname(DESIGN_INDEX_HTML), "missing.js")
    );
  });

  it("answers 404 when resolving the real path throws", async () => {
    existsSyncMock.mockReturnValue(true);
    realpathSyncMock.mockImplementation(() => {
      throw new Error("ENOENT");
    });
    const response = await handler(request("app://renderer/assets/app.js"));
    expect(response.status).toBe(404);
  });

  it("answers 403 when the real file escapes the asset root", async () => {
    existsSyncMock.mockReturnValue(true);
    realpathSyncMock.mockImplementation((target) =>
      String(target).endsWith("escape.js") ? "/etc/escape.js" : String(target)
    );
    statSyncMock.mockReturnValue(statSync(DESIGN_INDEX_HTML));
    const response = await handler(
      request("app://renderer/design-system/escape.js")
    );
    expect(response.status).toBe(403);
  });

  it("answers 403 when the real path is not a regular file", async () => {
    const response = await handler(
      request("app://renderer/design-system/dir.js")
    );
    expect(response.status).toBe(404);
    existsSyncMock.mockReturnValue(true);
    realpathSyncMock.mockImplementation((target) => String(target));
    statSyncMock.mockReturnValue(statSync(path.dirname(DESIGN_INDEX_HTML)));
    const directory = await handler(
      request("app://renderer/design-system/dir.js")
    );
    expect(directory.status).toBe(403);
  });

  it("serves the real index.html with its MIME type, CSP, and dev CORS", async () => {
    const response = await handler(
      request("app://renderer/design-system/index.html", {
        headers: { Origin: LOOPBACK_ORIGIN },
      })
    );
    expect(response.status).toBe(200);
    expect(response.headers.get("Content-Type")).toBe("text/html");
    expect(response.headers.get("Content-Security-Policy")).toBe(
      CONTENT_SECURITY_POLICY_HEADER
    );
    expect(response.headers.get("Access-Control-Allow-Origin")).toBe(
      LOOPBACK_ORIGIN
    );
    expect(await response.text()).toBe(readFileSync(DESIGN_INDEX_HTML, "utf8"));
  });

  it("serves a non-HTML asset by extension without a CSP header", async () => {
    existsSyncMock.mockReturnValue(true);
    realpathSyncMock.mockImplementation((target) => String(target));
    statSyncMock.mockReturnValue(statSync(DESIGN_INDEX_HTML));
    readFileSyncMock.mockReturnValue(Buffer.from("<svg/>"));
    const response = await handler(
      request("app://renderer/design-system/ICON.SVG")
    );
    expect(response.status).toBe(200);
    expect(response.headers.get("Content-Type")).toBe("image/svg+xml");
    expect(response.headers.get("Content-Security-Policy")).toBeNull();
    expect(await response.text()).toBe("<svg/>");
  });
});
