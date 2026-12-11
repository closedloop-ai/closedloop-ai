import assert from "node:assert/strict";
import {
  createServer,
  request as httpRequest,
  type IncomingHttpHeaders,
  type IncomingMessage,
  type Server,
} from "node:http";
import { createRequire } from "node:module";
import { narrowDesktopUpdaterHeadersForRedirect } from "@repo/api/src/types/desktop-client-attribution";
import { afterAll, beforeAll, describe, test } from "vitest";

const COMPUTE_TARGET_ID_HEADER = "x-desktop-compute-target-id";
const CLIENT_VERSION_HEADER = "x-desktop-client-version";
const AUTHORIZATION_HEADER = "authorization";

const COMPUTE_TARGET_ID = "01a06a86-56fa-7213-ae2d-3f5fe0932ec5";
const CLIENT_VERSION = "1.24.3";
const SENTINEL_AUTHORIZATION = "Bearer synthetic-sentinel-not-a-credential";

const FEED_PATH = "/feed";
const SAME_ORIGIN_FEED_PATH = "/feed-same-origin";
const ASSET_PATH = "/asset";
const MAX_HOPS = 4;

type RedirectOptions = {
  protocol?: string;
  hostname?: string;
  port?: string;
  path?: string;
  headers?: Record<string, string>;
};

type PinnedBuilderUtilRuntime = {
  HttpExecutor: {
    prepareRedirectUrlOptions: (
      redirectUrl: string,
      options: RedirectOptions
    ) => RedirectOptions;
  };
  configureRequestUrl: (url: URL, options: RedirectOptions) => void;
  addSensitiveRedirectHeader?: (header: string) => void;
};

const requireFromHere = createRequire(import.meta.url);
const requireFromUpdater = createRequire(
  requireFromHere.resolve("electron-updater")
);
const pinnedRuntime: PinnedBuilderUtilRuntime = requireFromUpdater(
  "builder-util-runtime"
);
const pinnedVersion: string = requireFromUpdater(
  "builder-util-runtime/package.json"
).version;

type CapturedLeg = {
  origin: string;
  path: string;
  headers: IncomingHttpHeaders;
};

let captured: CapturedLeg[] = [];
let originA: Server;
let originB: Server;

let originAUrl = "";
let originBUrl = "";

function listen(server: Server): Promise<string> {
  return new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      if (address === null || typeof address === "string") {
        reject(new Error("listening server reported no TCP port"));
        return;
      }
      resolve(`http://127.0.0.1:${address.port}`);
    });
  });
}

function close(server: Server | undefined): Promise<void> {
  return new Promise((resolve) => {
    if (!server) {
      resolve();
      return;
    }
    server.close(() => {
      resolve();
    });
  });
}

beforeAll(async () => {
  originA = createServer((req, res) => {
    captured.push({
      origin: originAUrl,
      path: req.url ?? "",
      headers: req.headers,
    });
    if (req.url === FEED_PATH) {
      res.writeHead(302, { location: `${originBUrl}${ASSET_PATH}` });
    } else if (req.url === SAME_ORIGIN_FEED_PATH) {
      res.writeHead(302, { location: `${originAUrl}${ASSET_PATH}` });
    } else {
      res.writeHead(200, { "content-type": "text/plain" });
    }
    res.end("ok");
  });
  originB = createServer((req, res) => {
    captured.push({
      origin: originBUrl,
      path: req.url ?? "",
      headers: req.headers,
    });
    res.writeHead(200, { "content-type": "text/plain" });
    res.end("ok");
  });
  originAUrl = await listen(originA);
  originBUrl = await listen(originB);
});

afterAll(async () => {
  await close(originA);
  await close(originB);
});

function sendOnce(options: RedirectOptions): Promise<IncomingMessage> {
  return new Promise((resolve, reject) => {
    const request = httpRequest({ ...options, method: "GET" }, (response) => {
      response.resume();
      resolve(response);
    });
    request.on("error", reject);
    request.end();
  });
}

async function followWithPinnedRedirectHandling(
  startUrl: string,
  headers: Record<string, string>
): Promise<void> {
  let options: RedirectOptions = { headers: { ...headers } };
  pinnedRuntime.configureRequestUrl(new URL(startUrl), options);
  for (let hop = 0; hop <= MAX_HOPS; hop++) {
    const response = await sendOnce(options);
    const status = response.statusCode ?? 0;
    const location = response.headers.location;
    if (status < 300 || status >= 400 || location === undefined) {
      return;
    }
    options = pinnedRuntime.HttpExecutor.prepareRedirectUrlOptions(
      location,
      options
    );
  }
  throw new Error(`redirect chain did not terminate within ${MAX_HOPS} hops`);
}

function leg(origin: string, path: string): IncomingHttpHeaders {
  const match = captured.find((c) => c.origin === origin && c.path === path);
  if (!match) {
    throw new Error(
      `no request reached ${origin}${path}; captured ${JSON.stringify(
        captured.map((c) => `${c.origin}${c.path}`)
      )}`
    );
  }
  return match.headers;
}

function resetCaptured(): void {
  captured = [];
}

describe("what the pinned builder-util-runtime does on a real cross-origin hop", () => {
  test("replays every header onto the new origin, deleting only authorization", async () => {
    resetCaptured();

    await followWithPinnedRedirectHandling(`${originAUrl}${FEED_PATH}`, {
      [COMPUTE_TARGET_ID_HEADER]: COMPUTE_TARGET_ID,
      [CLIENT_VERSION_HEADER]: CLIENT_VERSION,
      [AUTHORIZATION_HEADER]: SENTINEL_AUTHORIZATION,
    });

    const first = leg(originAUrl, FEED_PATH);
    assert.equal(first[COMPUTE_TARGET_ID_HEADER], COMPUTE_TARGET_ID);
    assert.equal(first[CLIENT_VERSION_HEADER], CLIENT_VERSION);
    assert.equal(first[AUTHORIZATION_HEADER], SENTINEL_AUTHORIZATION);

    const second = leg(originBUrl, ASSET_PATH);
    assert.equal(second[COMPUTE_TARGET_ID_HEADER], COMPUTE_TARGET_ID);
    assert.equal(second[CLIENT_VERSION_HEADER], CLIENT_VERSION);
    assert.equal(
      second[AUTHORIZATION_HEADER],
      undefined,
      "the one header this version strips is no longer being stripped"
    );
  });

  test("a same-origin hop keeps everything, authorization included", async () => {
    resetCaptured();

    await followWithPinnedRedirectHandling(
      `${originAUrl}${SAME_ORIGIN_FEED_PATH}`,
      {
        [COMPUTE_TARGET_ID_HEADER]: COMPUTE_TARGET_ID,
        [AUTHORIZATION_HEADER]: SENTINEL_AUTHORIZATION,
      }
    );

    const first = leg(originAUrl, SAME_ORIGIN_FEED_PATH);
    assert.equal(first[COMPUTE_TARGET_ID_HEADER], COMPUTE_TARGET_ID);

    const second = leg(originAUrl, ASSET_PATH);
    assert.equal(second[COMPUTE_TARGET_ID_HEADER], COMPUTE_TARGET_ID);
    assert.equal(second[AUTHORIZATION_HEADER], SENTINEL_AUTHORIZATION);
  });

  test("a scheme downgrade and a hostname change both count as cross-origin", () => {
    const options = (): RedirectOptions => ({
      protocol: "https:",
      hostname: "updates.example.test",
      path: "/feed",
      headers: { [AUTHORIZATION_HEADER]: SENTINEL_AUTHORIZATION },
    });

    const downgraded = pinnedRuntime.HttpExecutor.prepareRedirectUrlOptions(
      "http://updates.example.test/asset",
      options()
    );
    assert.equal(downgraded.headers?.[AUTHORIZATION_HEADER], undefined);

    const rehosted = pinnedRuntime.HttpExecutor.prepareRedirectUrlOptions(
      "https://objects.example-cdn.test/asset",
      options()
    );
    assert.equal(rehosted.headers?.[AUTHORIZATION_HEADER], undefined);

    const sameOrigin = pinnedRuntime.HttpExecutor.prepareRedirectUrlOptions(
      "https://updates.example.test/asset",
      options()
    );
    assert.equal(
      sameOrigin.headers?.[AUTHORIZATION_HEADER],
      SENTINEL_AUTHORIZATION
    );
  });
});

describe("the narrowed header set on a real cross-origin hop", () => {
  test("the id reaches neither origin and the version reaches both", async () => {
    resetCaptured();
    const stamped = {
      [COMPUTE_TARGET_ID_HEADER]: COMPUTE_TARGET_ID,
      [CLIENT_VERSION_HEADER]: CLIENT_VERSION,
    };

    assert.equal(stamped[COMPUTE_TARGET_ID_HEADER], COMPUTE_TARGET_ID);

    await followWithPinnedRedirectHandling(
      `${originAUrl}${FEED_PATH}`,
      narrowDesktopUpdaterHeadersForRedirect(stamped)
    );

    const first = leg(originAUrl, FEED_PATH);
    assert.equal(
      first[CLIENT_VERSION_HEADER],
      CLIENT_VERSION,
      "the narrowed set reached no origin at all, so the absences below prove nothing"
    );
    assert.equal(first[COMPUTE_TARGET_ID_HEADER], undefined);

    const second = leg(originBUrl, ASSET_PATH);
    assert.equal(second[CLIENT_VERSION_HEADER], CLIENT_VERSION);
    assert.equal(second[COMPUTE_TARGET_ID_HEADER], undefined);
  });

  test("a header nothing classified is dropped rather than forwarded", async () => {
    resetCaptured();
    const unclassified = "x-desktop-future-header";

    await followWithPinnedRedirectHandling(
      `${originAUrl}${FEED_PATH}`,
      narrowDesktopUpdaterHeadersForRedirect({
        [unclassified]: "whatever-the-next-person-adds",
        [CLIENT_VERSION_HEADER]: CLIENT_VERSION,
      })
    );

    const first = leg(originAUrl, FEED_PATH);
    assert.equal(first[CLIENT_VERSION_HEADER], CLIENT_VERSION);
    assert.equal(
      first[unclassified],
      undefined,
      "fail-closed is what stops this ticket recurring; an unclassified header got through"
    );
    assert.equal(leg(originBUrl, ASSET_PATH)[unclassified], undefined);
  });
});

describe("the removal condition for this mechanism", () => {
  test("the pinned builder-util-runtime still has no sensitive-header seam", () => {
    assert.equal(
      pinnedRuntime.addSensitiveRedirectHeader,
      undefined,
      `builder-util-runtime ${pinnedVersion} now exports addSensitiveRedirectHeader. ` +
        "ISS-9790 chose the local narrowing BECAUSE that seam was unreachable; with it " +
        "reachable, register each FirstPartyOnly header with it and re-scope the narrowing " +
        "to whatever it still does not cover (it strips per hop; the narrowing removes " +
        "the header from the download leg entirely, which also covers a retry)."
    );
  });
});
