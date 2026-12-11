import { HocuspocusProvider } from "@hocuspocus/provider";
import { createInternalOidcVerifier } from "@repo/http-service/internal-oidc";
import {
  createOidcFixture,
  OIDC_CONFIG,
  type OidcFixture,
} from "@repo/http-service/test-support/oidc-fixture";
import { log } from "@repo/observability/log";
import { DOC_SYNC_REVOKE_PATH } from "@repo/realtime-contract/doc-sync-internal";
import { RealtimeErrorCode } from "@repo/realtime-contract/error-codes";
import type { RevokeTarget } from "@repo/realtime-contract/internal";
import pg from "pg";
import {
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import { DOC_SYNC_REVOKE_APPEND_FAILED_EVENT } from "../commands/connection-control";
import { DEFAULT_DOC_SYNC_SHUTDOWN_DEADLINE_MS } from "../env";
import {
  createDocSyncServer,
  DOC_SYNC_INTERNAL_OIDC_JWKS_UNAVAILABLE_EVENT,
} from "../server";
import { pgDocumentStorage } from "../storage/document-storage";
import { MIGRATIONS_DIR, runMigrations } from "../storage/migrate";
import { poolConfig } from "../storage/pool";
import {
  DOC_SYNC_REVOCATIONS_LOAD_FAILED_EVENT,
  loadRevocationsOrExit,
  pgRevocationLog,
} from "../storage/revocation-log";
import { ORG, OTHER_ORG, PUBLIC_KEYS } from "../test-support/test-tokens";
import { integrationPg } from "./integration/integration-env";
import { createTestSchema, type TestSchema } from "./integration/test-schema";
import {
  SLUG_X,
  tokenIssuedAt,
  USER_A,
  USER_B,
  USER_C,
  X,
  Z,
} from "./support/revoke-server";

type AuthOutcome = { authenticated: boolean; reason?: string };
type Started = ReturnType<typeof createDocSyncServer> & { port: number };

const UNREACHABLE_PG_PORT = 1;

describe.skipIf(!integrationPg)("revokes across a restart", () => {
  let fixture: OidcFixture;
  let schema: TestSchema;
  let running: Started | undefined;
  const providers: HocuspocusProvider[] = [];

  beforeAll(async () => {
    fixture = await createOidcFixture();
  });

  beforeEach(async () => {
    if (!integrationPg) {
      return;
    }
    vi.spyOn(log, "info").mockImplementation(() => undefined);
    schema = await createTestSchema(integrationPg);
    await runMigrations(schema.connect(), MIGRATIONS_DIR);
  });

  afterEach(async () => {
    destroyProviders();
    await running?.shutdown();
    running = undefined;
    await schema?.drop();
    vi.restoreAllMocks();
  });

  function destroyProviders(): void {
    for (const provider of providers.splice(0)) {
      provider.configuration.websocketProvider.destroy();
      provider.destroy();
    }
  }

  async function boot({
    loadLog = true,
    logPool,
  }: {
    loadLog?: boolean;
    logPool?: pg.Pool;
  } = {}): Promise<Started> {
    const pool = schema.connect();
    const revocationLog = pgRevocationLog(logPool ?? pool);
    const bootRevocations = loadLog
      ? await loadRevocationsOrExit(revocationLog, {
          exit: (code) => {
            throw new Error(`the boot exited ${code}`);
          },
          flushLogs: () => Promise.resolve(),
        })
      : undefined;
    const started = createDocSyncServer(
      {
        port: 0,
        shutdownDeadlineMs: DEFAULT_DOC_SYNC_SHUTDOWN_DEADLINE_MS,
        tokenPublicKeys: PUBLIC_KEYS,
        allowedOrigins: [],
        internalOidc: OIDC_CONFIG,
      },
      pgDocumentStorage(pool),
      {
        verifyInternalOidc: createInternalOidcVerifier(OIDC_CONFIG, {
          unavailableEvent: DOC_SYNC_INTERNAL_OIDC_JWKS_UNAVAILABLE_EVENT,
          fetch: fixture.servingJwks(),
        }),
        flushLogs: () => Promise.resolve(),
        bootRevocations,
        revocationLog,
      }
    );
    await started.server.listen();
    running = { ...started, port: started.server.address.port };
    return running;
  }

  async function stop(started: Started): Promise<void> {
    destroyProviders();
    await started.shutdown();
    running = undefined;
  }

  function authenticate(
    started: Started,
    name: string,
    token: string
  ): Promise<AuthOutcome> {
    return new Promise((resolve) => {
      providers.push(
        new HocuspocusProvider({
          url: `ws://127.0.0.1:${started.port}`,
          name,
          token,
          onAuthenticated: () => resolve({ authenticated: true }),
          onAuthenticationFailed: ({ reason }) =>
            resolve({ authenticated: false, reason }),
        })
      );
    });
  }

  async function revoke(
    started: Started,
    target: RevokeTarget
  ): Promise<Response> {
    return fetch(`http://127.0.0.1:${started.port}${DOC_SYNC_REVOKE_PATH}`, {
      method: "POST",
      headers: {
        authorization: `Bearer ${await fixture.mint()}`,
        "content-type": "application/json",
      },
      body: JSON.stringify({ target }),
    });
  }

  async function heldTokens() {
    const issuedAt = Date.now() - 5000;
    return {
      aOnX: await tokenIssuedAt(issuedAt, USER_A, ORG, SLUG_X),
      bOnX: await tokenIssuedAt(issuedAt, USER_B, ORG, SLUG_X),
      cOnZ: await tokenIssuedAt(issuedAt, USER_C, OTHER_ORG, "PLN-3"),
    };
  }

  const FORBIDDEN = {
    authenticated: false,
    reason: RealtimeErrorCode.Forbidden,
  };
  const ADMITTED = { authenticated: true };

  it("refuses, after a restart, the held tokens a revoke before it binds, and admits the others", async () => {
    const held = await heldTokens();
    const first = await boot();
    await expect(authenticate(first, X, held.aOnX)).resolves.toEqual(ADMITTED);
    expect((await revoke(first, { userId: USER_A })).status).toBe(200);
    expect((await revoke(first, { orgId: OTHER_ORG })).status).toBe(200);
    await stop(first);

    const second = await boot();

    await expect(authenticate(second, X, held.aOnX)).resolves.toEqual(
      FORBIDDEN
    );
    await expect(authenticate(second, Z, held.cOnZ)).resolves.toEqual(
      FORBIDDEN
    );
    await expect(authenticate(second, X, held.bOnX)).resolves.toEqual(ADMITTED);
  });

  it("admits that held token after a restart when the revokes were kept in memory only", async () => {
    const held = await heldTokens();
    const first = await boot();
    expect((await revoke(first, { userId: USER_A })).status).toBe(200);
    await expect(authenticate(first, X, held.aOnX)).resolves.toEqual(FORBIDDEN);
    await stop(first);

    const second = await boot({ loadLog: false });

    await expect(authenticate(second, X, held.aOnX)).resolves.toEqual(ADMITTED);
  });

  it("still closes and refuses what a revoke binds while the database refuses its append, and answers 503", async () => {
    const warn = vi.spyOn(log, "warn").mockImplementation(() => undefined);
    vi.spyOn(log, "error").mockImplementation(() => undefined);
    const held = await heldTokens();
    const unreachable = unreachablePool();
    const started = await boot({ loadLog: false, logPool: unreachable });
    await expect(authenticate(started, X, held.aOnX)).resolves.toEqual(
      ADMITTED
    );

    const response = await revoke(started, { userId: USER_A });

    expect(response.status).toBe(503);
    expect(started.server.hocuspocus.getConnectionsCount()).toBe(0);
    await expect(authenticate(started, X, held.aOnX)).resolves.toEqual(
      FORBIDDEN
    );
    expect(warn).toHaveBeenCalledWith(
      "Doc sync revoke not appended to the revocation log",
      {
        event: DOC_SYNC_REVOKE_APPEND_FAILED_EVENT,
        target: { userId: USER_A },
        code: "ECONNREFUSED",
      }
    );
    await unreachable.end();
  });

  it("refuses to boot while the database does not answer the read", async () => {
    const error = vi.spyOn(log, "error").mockImplementation(() => undefined);
    const exit = vi.fn();
    const unreachable = unreachablePool();

    await expect(
      loadRevocationsOrExit(pgRevocationLog(unreachable), {
        exit,
        flushLogs: () => Promise.resolve(),
      })
    ).resolves.toBeUndefined();

    expect(exit).toHaveBeenCalledWith(1);
    expect(error).toHaveBeenCalledWith(
      "Doc sync refused to boot: revocation log read failed",
      {
        event: DOC_SYNC_REVOCATIONS_LOAD_FAILED_EVENT,
        fatal: true,
        code: "ECONNREFUSED",
      }
    );
    await unreachable.end();
  });
});

function unreachablePool(): pg.Pool {
  if (!integrationPg) {
    throw new Error("the integration Postgres is not configured");
  }
  return new pg.Pool(
    poolConfig({ ...integrationPg, port: UNREACHABLE_PG_PORT })
  );
}
