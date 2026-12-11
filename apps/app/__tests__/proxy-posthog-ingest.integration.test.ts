// @vitest-environment node

import { type ChildProcess, spawn } from "node:child_process";
import { createSign, generateKeyPairSync } from "node:crypto";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createServer, type IncomingHttpHeaders, type Server } from "node:http";
import { createRequire } from "node:module";
import type { AddressInfo } from "node:net";
import { join } from "node:path";
import {
  DESKTOP_AUTHORIZE_RUN_COOKIE,
  DesktopSignInMethod,
  encodeDesktopGatewayPublicKey,
} from "@repo/api/src/types/desktop-authorize-url";
import { AuthMode } from "@repo/auth/auth-mode";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import {
  createDesktopAuthorizeRun,
  encodeDesktopAuthorizeRunCookie,
} from "@/lib/desktop-authorize-run";

const PROXY_SOURCE = `
import appProxy from "../proxy";

export default async function proxy(request, event) {
  const response = await appProxy(request, event);
  const rewrite = response.headers.get("x-middleware-rewrite");
  const url = rewrite && new URL(rewrite);
  if (url && url.origin !== request.nextUrl.origin) {
    response.headers.set(
      "x-middleware-rewrite",
      process.env.INGEST_TEST_UPSTREAM + "/" + url.host + url.pathname + url.search
    );
  }
  return response;
}

export const config = { matcher: ["/ingest/:path*", "/claim-control"] };
`;
const NEXT_CONFIG_SOURCE =
  "export default { skipTrailingSlashRedirect: true };";
const JS_CONFIG_SOURCE = '{"compilerOptions":{"paths":{"@/*":["../*"]}}}';
const LAYOUT_SOURCE = `export default function Layout({ children }) {
  return <html><body>{children}</body></html>;
}`;
const PAGE_SOURCE = "export default function Page() { return null; }";

const APP_DIR = join(import.meta.dirname, "..");
const CLERK_FRONTEND_API = "example.clerk.accounts.dev";
const CLERK_KEY_ID = "ins_ingest_proxy";
const CLERK_PUBLISHABLE_KEY = `pk_test_${btoa(`${CLERK_FRONTEND_API}$`)}`;
const CLERK_SECRET_KEY = "sk_test_ingest_proxy_integration";
const JWKS_PATH = "/v1/jwks";
const SERVER_READY_PATTERN = /Local:\s+(http:\/\/\S+)/;
const SESSION_LIFETIME_SECONDS = 600;
const AUTHORIZE_SEARCH = `?${new URLSearchParams({
  code_challenge: "challenge-abc",
  code_challenge_method: "S256",
  gateway_id: "gateway-1",
  gateway_public_key: encodeDesktopGatewayPublicKey(
    "-----BEGIN PUBLIC KEY-----\nk\n-----END PUBLIC KEY-----"
  ),
  provider: DesktopSignInMethod.GitHub,
  redirect_uri: "http://127.0.0.1:49152/cb",
  state: "state-xyz",
}).toString()}`;
const NEXT_TIMEOUT_MS = 120_000;
const NEXT_READY_TIMEOUT_MS = NEXT_TIMEOUT_MS - 10_000;

const { privateKey, publicKey } = generateKeyPairSync("rsa", {
  modulusLength: 2048,
});

type UpstreamRequest = {
  body: string;
  headers: IncomingHttpHeaders;
  method: string | undefined;
  url: string | undefined;
};

const received: UpstreamRequest[] = [];
let upstream: Server;
let next: ChildProcess | undefined;
let nextOrigin: string;
let appDir: string | undefined;

beforeAll(async () => {
  upstream = await startUpstream();
  const { port } = upstream.address() as AddressInfo;
  const upstreamOrigin = `http://127.0.0.1:${port}`;

  appDir = mkdtempSync(join(APP_DIR, ".ingest-proxy-app-"));
  mkdirSync(join(appDir, "app"));
  writeFileSync(join(appDir, "jsconfig.json"), JS_CONFIG_SOURCE);
  writeFileSync(join(appDir, "next.config.mjs"), NEXT_CONFIG_SOURCE);
  writeFileSync(join(appDir, "proxy.js"), PROXY_SOURCE);
  writeFileSync(join(appDir, "app", "layout.js"), LAYOUT_SOURCE);
  writeFileSync(join(appDir, "app", "page.js"), PAGE_SOURCE);

  next = spawnNext(appDir, {
    AUTH_MODE: AuthMode.Clerk,
    CLERK_API_URL: upstreamOrigin,
    CLERK_SECRET_KEY,
    CSP_ENABLED: "true",
    INGEST_TEST_UPSTREAM: upstreamOrigin,
    NEXT_PUBLIC_API_URL: "http://localhost:3002",
    NEXT_PUBLIC_APP_URL: "http://localhost:3000",
    NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY: CLERK_PUBLISHABLE_KEY,
    NEXT_PUBLIC_CLERK_TELEMETRY_DISABLED: "1",
    NEXT_PUBLIC_POSTHOG_KEY: "phc_test",
    NEXT_PUBLIC_WEB_URL: "http://localhost:3001",
    NEXT_TELEMETRY_DISABLED: "1",
  });
  nextOrigin = await waitForOrigin(next);
}, NEXT_TIMEOUT_MS);

afterAll(async () => {
  await stopNext(next);
  await new Promise((resolve) => upstream?.close(resolve));
  if (appDir) {
    rmSync(appDir, { force: true, recursive: true });
  }
}, NEXT_TIMEOUT_MS);

beforeEach(() => {
  received.length = 0;
});

describe("/ingest through real Next and the real apps/app proxy", () => {
  it(
    "reaches PostHog without the cookie header, and with the rest of the request",
    async () => {
      const response = await fetch(`${nextOrigin}/ingest/e/?ip=1`, {
        body: '{"event":"probe"}',
        headers: {
          "content-type": "application/json",
          cookie: sessionCookie(),
          "x-ingest-probe": "kept",
        },
        method: "POST",
      });

      expect(response.status).toBe(200);
      expect(received).toHaveLength(1);
      const [request] = received;
      expect(request.url).toBe("/us.i.posthog.com/e/?ip=1");
      expect(request.method).toBe("POST");
      expect(request.body).toBe('{"event":"probe"}');
      expect(request.headers["x-ingest-probe"]).toBe("kept");
      expect(request.headers.cookie).toBeUndefined();
    },
    NEXT_TIMEOUT_MS
  );

  it.each([
    "/ingest/static/array.js",
    "/ingest/%73tatic/array.js",
    "/ingest//static/array.js",
    "/ingest/e/..%2fstatic/array.js",
    "/ingest/array/phc_test/config.js",
  ])(
    "does not forward PostHog's scripts: %s",
    async (path) => {
      await fetch(`${nextOrigin}${path}`, {
        headers: { cookie: sessionCookie() },
      });

      expect(received.map(({ url }) => url)).toEqual([]);
    },
    NEXT_TIMEOUT_MS
  );

  it(
    "does not send PostHog a desktop run that this signed-in request could claim",
    async () => {
      const run = createDesktopAuthorizeRun(AUTHORIZE_SEARCH, Date.now());
      if (run === null) {
        throw new Error("fixture query must parse");
      }
      const cookie = `${sessionCookie()}; ${DESKTOP_AUTHORIZE_RUN_COOKIE}=${encodeDesktopAuthorizeRunCookie(run)}`;

      const control = await fetch(`${nextOrigin}/claim-control`, {
        headers: { cookie },
      });
      expect(control.headers.get("set-cookie")).toContain(
        DESKTOP_AUTHORIZE_RUN_COOKIE
      );

      const response = await fetch(
        `${nextOrigin}/ingest/array/phc_test/config`,
        { headers: { cookie } }
      );

      expect(response.status).toBe(200);
      expect(received).toHaveLength(1);
      expect(JSON.stringify(received[0].headers)).not.toContain(
        DESKTOP_AUTHORIZE_RUN_COOKIE
      );
    },
    NEXT_TIMEOUT_MS
  );
});

function sessionCookie(): string {
  const now = Math.floor(Date.now() / 1000);
  const issuedAt = now - 10;
  const header = base64Url({ alg: "RS256", kid: CLERK_KEY_ID, typ: "JWT" });
  const claims = base64Url({
    exp: now + SESSION_LIFETIME_SECONDS,
    iat: issuedAt,
    iss: `https://${CLERK_FRONTEND_API}`,
    nbf: issuedAt,
    sid: "sess_ingest_proxy",
    sub: "user_ingest_proxy",
  });
  const signature = createSign("RSA-SHA256")
    .update(`${header}.${claims}`)
    .sign(privateKey, "base64url");
  return `__session=${header}.${claims}.${signature}; __client_uat=${issuedAt}; __clerk_db_jwt=dvb_ingest_proxy`;
}

function base64Url(value: object): string {
  return Buffer.from(JSON.stringify(value)).toString("base64url");
}

function startUpstream(): Promise<Server> {
  const server = createServer((request, response) => {
    if (request.url === JWKS_PATH) {
      response.writeHead(200, { "content-type": "application/json" });
      response.end(
        JSON.stringify({
          keys: [
            {
              ...publicKey.export({ format: "jwk" }),
              alg: "RS256",
              kid: CLERK_KEY_ID,
              use: "sig",
            },
          ],
        })
      );
      return;
    }
    const chunks: Buffer[] = [];
    request.on("data", (chunk: Buffer) => chunks.push(chunk));
    request.on("end", () => {
      received.push({
        body: Buffer.concat(chunks).toString(),
        headers: request.headers,
        method: request.method,
        url: request.url,
      });
      response.writeHead(200, { "content-type": "application/json" });
      response.end("{}");
    });
  });
  return new Promise((resolve) => {
    server.listen(0, "127.0.0.1", () => resolve(server));
  });
}

function spawnNext(dir: string, env: Record<string, string>): ChildProcess {
  const nextBin = createRequire(import.meta.url).resolve("next/dist/bin/next");
  return spawn(process.execPath, [nextBin, "dev", "--port", "0", dir], {
    env: { ...process.env, ...env, NODE_ENV: "development" },
    stdio: ["ignore", "pipe", "pipe"],
  });
}

function waitForOrigin(child: ChildProcess): Promise<string> {
  let output = "";
  return new Promise((resolve, reject) => {
    const deadline = setTimeout(() => {
      reject(new Error(`next dev was not ready:\n${output}`));
    }, NEXT_READY_TIMEOUT_MS);
    const collect = (chunk: Buffer) => {
      output += chunk;
      const origin = SERVER_READY_PATTERN.exec(output)?.[1];
      if (origin) {
        clearTimeout(deadline);
        resolve(origin);
      }
    };
    child.stdout?.on("data", collect);
    child.stderr?.on("data", collect);
    child.once("error", (error) => {
      clearTimeout(deadline);
      reject(error);
    });
    child.once("exit", (code) => {
      clearTimeout(deadline);
      reject(new Error(`next dev exited with ${code}:\n${output}`));
    });
  });
}

function stopNext(child: ChildProcess | undefined): Promise<void> {
  if (!child || child.exitCode !== null) {
    return Promise.resolve();
  }
  return new Promise((resolve) => {
    child.once("exit", () => resolve());
    child.kill("SIGTERM");
  });
}
