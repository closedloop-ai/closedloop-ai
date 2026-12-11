import { OIDC_CONFIG } from "@repo/http-service/test-support/oidc-fixture";
import { EnvValidationError } from "@repo/observability/boot-env";
import { describe, expect, it, vi } from "vitest";
import { DocSyncPgAuth, parseDocSyncEnv } from "../env";

vi.mock("@repo/realtime-contract/token-public-keys", () => ({
  parseRealtimeTokenPublicKeys: () => {
    const thrown: unknown = "unparseable";
    throw thrown;
  },
}));

const TOKEN_KEYS = "REALTIME_TOKEN_PUBLIC_KEYS";
const LOCAL_KEYS = "DOC_SYNC_INTERNAL_LOCAL_PUBLIC_KEYS";

const ENV: Record<string, string> = {
  DOC_SYNC_INTERNAL_OIDC_ISSUER: OIDC_CONFIG.issuer,
  DOC_SYNC_INTERNAL_OIDC_AUDIENCE: OIDC_CONFIG.audience,
  DOC_SYNC_INTERNAL_OIDC_OWNER_ID: OIDC_CONFIG.ownerId,
  DOC_SYNC_INTERNAL_OIDC_PROJECT_ID: OIDC_CONFIG.projectId,
  DOC_SYNC_INTERNAL_OIDC_ENVIRONMENT: OIDC_CONFIG.environment,
  DOC_SYNC_PG_AUTH: DocSyncPgAuth.Password,
  DOC_SYNC_PG_HOST: "localhost",
  DOC_SYNC_PG_USER: "postgres",
  DOC_SYNC_PG_DATABASE: "doc_sync",
  DOC_SYNC_PG_PASSWORD: "local-password",
  [TOKEN_KEYS]: "{}",
  [LOCAL_KEYS]: "{}",
};

describe("parseDocSyncEnv when a public-key parser throws a non-Error", () => {
  it("names each key as invalid instead of passing the thrown value on", () => {
    let issues: EnvValidationError["issues"] = [];
    try {
      parseDocSyncEnv(ENV);
    } catch (error) {
      if (!(error instanceof EnvValidationError)) {
        throw error;
      }
      issues = error.issues;
    }

    expect(issues).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          key: TOKEN_KEYS,
          message: `${TOKEN_KEYS} is invalid`,
        }),
        expect.objectContaining({
          key: LOCAL_KEYS,
          message: `${LOCAL_KEYS} is invalid`,
        }),
      ])
    );
  });
});
