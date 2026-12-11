import { createServer } from "node:net";
import type { Server } from "@hocuspocus/server";
import { OIDC_CONFIG } from "@repo/http-service/test-support/oidc-fixture";
import { log } from "@repo/observability/log";
import pg from "pg";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DEFAULT_DOC_SYNC_SHUTDOWN_DEADLINE_MS } from "../env";
import { HealthPath } from "../http/health";
import {
  DOC_SYNC_DEPENDENCY_LOST_EVENT,
  DOC_SYNC_DEPENDENCY_RESTORED_EVENT,
} from "../http/health-probe";
import { createDocSyncServer } from "../server";
import { pgDocumentStorage } from "../storage/document-storage";
import { PUBLIC_KEYS } from "../test-support/test-tokens";
import { integrationPg } from "./integration/integration-env";
import { createTestSchema, type TestSchema } from "./integration/test-schema";

const UNREACHABLE_CONNECT_TIMEOUT_MS = 500;

let schema: TestSchema | undefined;
let started: { server: Server; shutdown: () => Promise<void> } | undefined;

async function healthStatus(
  pool: pg.Pool,
  probePool: pg.Pool = pool
): Promise<number> {
  started = createDocSyncServer(
    {
      port: 0,
      shutdownDeadlineMs: DEFAULT_DOC_SYNC_SHUTDOWN_DEADLINE_MS,
      tokenPublicKeys: PUBLIC_KEYS,
      allowedOrigins: [],
      internalOidc: OIDC_CONFIG,
    },
    pgDocumentStorage(pool, probePool),
    { flushLogs: () => Promise.resolve() }
  );
  await started.server.listen();
  const response = await fetch(
    `http://127.0.0.1:${started.server.address.port}${HealthPath.Health}`
  );
  return response.status;
}

function unusedPort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const probe = createServer();
    probe.once("error", reject);
    probe.listen(0, "127.0.0.1", () => {
      const address = probe.address();
      const port = typeof address === "object" && address ? address.port : 0;
      probe.close(() => resolve(port));
    });
  });
}

describe.skipIf(!integrationPg)("GET /health against Postgres", () => {
  beforeEach(async () => {
    if (integrationPg) {
      schema = await createTestSchema(integrationPg);
    }
  });

  afterEach(async () => {
    await started?.shutdown();
    started = undefined;
    await schema?.drop();
    schema = undefined;
    vi.restoreAllMocks();
  });

  it("answers 200 while the document database answers", async () => {
    if (!schema) {
      throw new Error("no schema");
    }

    await expect(healthStatus(schema.connect())).resolves.toBe(200);
  });

  it("checks the database apart from the stores, so a store pool with every connection checked out is not reported lost", async () => {
    if (!schema) {
      throw new Error("no schema");
    }
    const error = vi.spyOn(log, "error").mockImplementation(() => undefined);
    const info = vi.spyOn(log, "info").mockImplementation(() => undefined);
    const stores = schema.connect();
    const held = await Promise.all(
      Array.from({ length: stores.options.max }, () => stores.connect())
    );

    try {
      await expect(healthStatus(stores, schema.connect())).resolves.toBe(200);
      await vi.waitFor(() =>
        expect(info).toHaveBeenCalledWith(
          "Doc sync dependency restored",
          expect.objectContaining({ event: DOC_SYNC_DEPENDENCY_RESTORED_EVENT })
        )
      );
      expect(error).not.toHaveBeenCalledWith(
        "Doc sync dependency lost",
        expect.objectContaining({ event: DOC_SYNC_DEPENDENCY_LOST_EVENT })
      );
    } finally {
      for (const client of held) {
        client.release();
      }
    }
  });

  it("answers 200 while the document database is unreachable, and logs the loss", async () => {
    const error = vi.spyOn(log, "error").mockImplementation(() => undefined);
    const unreachable = new pg.Pool({
      host: "127.0.0.1",
      port: await unusedPort(),
      user: "doc_sync",
      database: "doc_sync",
      connectionTimeoutMillis: UNREACHABLE_CONNECT_TIMEOUT_MS,
    });

    await expect(healthStatus(unreachable)).resolves.toBe(200);
    await vi.waitFor(() =>
      expect(error).toHaveBeenCalledWith(
        "Doc sync dependency lost",
        expect.objectContaining({ event: DOC_SYNC_DEPENDENCY_LOST_EVENT })
      )
    );
  });
});
