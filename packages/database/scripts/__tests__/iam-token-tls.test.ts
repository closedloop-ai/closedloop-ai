import { beforeEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { cloneDataFromPublic } from "../clone-schema";
import { createSslClient } from "../db-utils";
import { createSchemaUrlMinter } from "../iam-database-url";
import { sweepInvalidIndexes } from "../invalid-index-sweep";
import { defaultEnumeratePreviewSchemas } from "../migrate-all-previews";
import { withMigrationSerializeLock } from "../migration-lock";
import { assertMigrateRoleOwnsSchema } from "../ownership-preflight";
import { probePreviewSchemaAtHead } from "../preview-at-head";
import {
  clearIncompletePreviewBuild,
  readIncompletePreviewBuild,
} from "../preview-build-state";
import { plainBuildPreviewConcurrentIndexes } from "../preview-plain-index";
import { prestampSkippableMigrationsViaSql } from "../preview-prestamp";
import {
  dropSchema,
  ensureSchemaExists,
  upsertSchemaRegistry,
} from "../preview-schema";
import { replayPendingMigrationsViaSql } from "../preview-sql-replay";
import { AWS_RDS_CA_BUNDLE } from "../rds-ca-bundle";
import {
  initialVibeEnvironmentMarker,
  readVibeEnvironmentMarker,
  VibeEnvironmentMode,
  writeVibeEnvironmentMarker,
} from "../vibe-environment";

const recordedClients = vi.hoisted((): { ssl: unknown }[] => []);

vi.mock("pg", async (importOriginal) => {
  const actual = await importOriginal<typeof import("pg")>();
  class RecordingClient extends actual.default.Client {
    constructor(
      config?: ConstructorParameters<typeof actual.default.Client>[0]
    ) {
      super(config);
      recordedClients.push(this);
    }
    override connect(): Promise<never> {
      return Promise.reject(new Error("connect refused by test double"));
    }
    override end(): Promise<void> {
      return Promise.resolve();
    }
  }
  return { ...actual, default: { ...actual.default, Client: RecordingClient } };
});

vi.mock("@aws-sdk/rds-signer", () => ({
  Signer: class {
    getAuthToken(): Promise<string> {
      return Promise.resolve(FIXTURE_IAM_TOKEN);
    }
  },
}));

const FIXTURE_IAM_TOKEN =
  "fixture-rds-host:5432/?Action=connect&DBUser=migrator&X-Amz-Signature=fixture";
const PREVIEW_SCHEMA = "preview_iss13239";

const VerifiedSsl = z.object({
  rejectUnauthorized: z.literal(true),
  ca: z.array(z.string()),
});

const mintSchemaUrl = createSchemaUrlMinter({
  roleArn: undefined,
  region: "us-east-1",
  host: "stage-db.fixture.us-east-1.rds.amazonaws.com",
  port: "5432",
  user: "migrator",
  database: "app",
});

const silentLogger = { log: vi.fn(), warn: vi.fn(), error: vi.fn() };

const IAM_TOKEN_CALLERS: {
  name: string;
  schema: string | null;
  run: (url: string) => Promise<unknown>;
}[] = [
  {
    name: "preview-schema ensureSchemaExists",
    schema: PREVIEW_SCHEMA,
    run: (url) => ensureSchemaExists(url, PREVIEW_SCHEMA),
  },
  {
    name: "preview-schema upsertSchemaRegistry",
    schema: PREVIEW_SCHEMA,
    run: (url) => upsertSchemaRegistry(url, PREVIEW_SCHEMA, "iss-13239"),
  },
  {
    name: "preview-schema dropSchema",
    schema: PREVIEW_SCHEMA,
    run: (url) => dropSchema(url, PREVIEW_SCHEMA),
  },
  {
    name: "preview-at-head probePreviewSchemaAtHead",
    schema: PREVIEW_SCHEMA,
    run: (url) =>
      probePreviewSchemaAtHead(url, PREVIEW_SCHEMA, { logger: silentLogger }),
  },
  {
    name: "migration-lock withMigrationSerializeLock",
    schema: PREVIEW_SCHEMA,
    run: (url) =>
      withMigrationSerializeLock(
        { databaseUrl: url, logger: silentLogger },
        () => Promise.resolve()
      ),
  },
  {
    name: "preview-prestamp prestampSkippableMigrationsViaSql",
    schema: PREVIEW_SCHEMA,
    run: (url) =>
      prestampSkippableMigrationsViaSql(url, PREVIEW_SCHEMA, {
        freshSchema: true,
        logger: silentLogger,
      }),
  },
  {
    name: "preview-sql-replay replayPendingMigrationsViaSql",
    schema: PREVIEW_SCHEMA,
    run: (url) =>
      replayPendingMigrationsViaSql(url, PREVIEW_SCHEMA, {
        logger: silentLogger,
      }),
  },
  {
    name: "preview-plain-index plainBuildPreviewConcurrentIndexes",
    schema: PREVIEW_SCHEMA,
    run: (url) =>
      plainBuildPreviewConcurrentIndexes(url, PREVIEW_SCHEMA, {
        logger: silentLogger,
      }),
  },
  {
    name: "invalid-index-sweep sweepInvalidIndexes",
    schema: PREVIEW_SCHEMA,
    run: (url) =>
      sweepInvalidIndexes(url, PREVIEW_SCHEMA, { logger: silentLogger }),
  },
  {
    name: "clone-schema cloneDataFromPublic",
    schema: PREVIEW_SCHEMA,
    run: (url) =>
      cloneDataFromPublic(url, PREVIEW_SCHEMA, { logger: silentLogger }),
  },
  {
    name: "vibe-environment readVibeEnvironmentMarker",
    schema: PREVIEW_SCHEMA,
    run: (url) => readVibeEnvironmentMarker(url, PREVIEW_SCHEMA),
  },
  {
    name: "vibe-environment writeVibeEnvironmentMarker",
    schema: PREVIEW_SCHEMA,
    run: (url) =>
      writeVibeEnvironmentMarker(
        url,
        PREVIEW_SCHEMA,
        initialVibeEnvironmentMarker(VibeEnvironmentMode.Blank)
      ),
  },
  {
    name: "preview-build-state readIncompletePreviewBuild",
    schema: PREVIEW_SCHEMA,
    run: (url) => readIncompletePreviewBuild(url, PREVIEW_SCHEMA),
  },
  {
    name: "preview-build-state clearIncompletePreviewBuild",
    schema: PREVIEW_SCHEMA,
    run: (url) => clearIncompletePreviewBuild(url, PREVIEW_SCHEMA),
  },
  {
    name: "ownership-preflight assertMigrateRoleOwnsSchema",
    schema: null,
    run: (url) =>
      assertMigrateRoleOwnsSchema(url, null, { logger: silentLogger }),
  },
  {
    name: "migrate-all-previews defaultEnumeratePreviewSchemas",
    schema: null,
    run: (url) => defaultEnumeratePreviewSchemas(url),
  },
];

beforeEach(() => {
  recordedClients.length = 0;
});

describe("minted RDS IAM URLs ride verified TLS (ISS-13239)", () => {
  it("mints the sslmode=require URL the strip has to keep verified", async () => {
    const url = new URL(await mintSchemaUrl(PREVIEW_SCHEMA));
    expect(url.searchParams.get("sslmode")).toBe("require");
  });

  it("verifies the server certificate when the caller passes no options", async () => {
    const client = createSslClient(await mintSchemaUrl(PREVIEW_SCHEMA));
    expect(verifiedCa(client.ssl)).toContain(AWS_RDS_CA_BUNDLE);
  });

  it.each(IAM_TOKEN_CALLERS)("$name dials verified TLS", async (caller) => {
    const url = await mintSchemaUrl(caller.schema);
    await settle(() => caller.run(url));
    expect(recordedClients.length).toBeGreaterThan(0);
    for (const client of recordedClients) {
      expect(verifiedCa(client.ssl)).toContain(AWS_RDS_CA_BUNDLE);
    }
  });
});

describe("createSslClient TLS policy at the URL boundary", () => {
  const RDS_URL =
    "postgresql://user:pass@db.fixture.rds.amazonaws.com:5432/app";

  it.each([
    "require",
    "prefer",
    "allow",
    "verify-ca",
    "verify-full",
    "no-verify",
    "DISABLE",
    "",
    "bogus",
  ])("treats sslmode=%j on a remote host as verified TLS", (sslmode) => {
    const client = createSslClient(
      `${RDS_URL}?sslmode=${encodeURIComponent(sslmode)}`
    );
    expect(verifiedCa(client.ssl)).toContain(AWS_RDS_CA_BUNDLE);
  });

  it("keeps a remote sslmode=disable URL on plaintext", () => {
    expect(createSslClient(`${RDS_URL}?sslmode=disable`).ssl).toBe(false);
  });

  it.each([
    "postgresql://postgres:postgres@localhost:5432/app",
    "postgresql://postgres:postgres@127.0.0.1:55432/app?sslmode=disable",
    "postgresql://postgres:postgres@[::1]:5432/app?sslmode=require",
  ])("keeps local test databases on plaintext: %s", (url) => {
    expect(createSslClient(url).ssl).toBe(false);
  });

  it("still honors an explicit allowInsecure: true opt-in", () => {
    const client = createSslClient(RDS_URL, { allowInsecure: true });
    expect(client.ssl).toEqual({ rejectUnauthorized: false });
  });
});

function verifiedCa(ssl: unknown): string[] {
  const parsed = VerifiedSsl.safeParse(ssl);
  return parsed.success ? parsed.data.ca : [];
}

async function settle(run: () => Promise<unknown>): Promise<void> {
  try {
    await run();
  } catch {}
}
