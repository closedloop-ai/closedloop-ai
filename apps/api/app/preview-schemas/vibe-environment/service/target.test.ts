import { AWS_RDS_CA_BUNDLE } from "@repo/database/scripts/rds-ca-bundle";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { withVibeEnvironment } from "./target";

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

const PREVIEW_SCHEMA = "preview_iss13239";
const FIXTURE_IAM_TOKEN =
  "fixture-rds-host:5432/?Action=connect&DBUser=migrator&X-Amz-Signature=fixture";
const MINTED_URL = `postgresql://migrator:${encodeURIComponent(FIXTURE_IAM_TOKEN)}@stage-db.fixture.us-east-1.rds.amazonaws.com:5432/app?sslmode=require&schema=${PREVIEW_SCHEMA}`;

const VerifiedSsl = z.object({
  rejectUnauthorized: z.literal(true),
  ca: z.array(z.string()),
});

beforeEach(() => {
  recordedClients.length = 0;
});

describe("withVibeEnvironment TLS (ISS-13239)", () => {
  it("opens its minted-URL connection with server certificate verification", async () => {
    const work = vi.fn();
    const result = await withVibeEnvironment(
      { schema: PREVIEW_SCHEMA, databaseUrl: MINTED_URL },
      { accepts: () => true, notAccepted: "not accepted" },
      work
    );

    expect(result).toMatchObject({ ok: false });
    expect(work).not.toHaveBeenCalled();
    expect(recordedClients).toHaveLength(1);
    const ssl = VerifiedSsl.safeParse(recordedClients[0]?.ssl);
    expect(ssl.success).toBe(true);
    expect(ssl.data?.ca).toContain(AWS_RDS_CA_BUNDLE);
  });
});
