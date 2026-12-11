/** ISS-14303: the sync lane's handling of the two payload fields a desktop must
 * not be trusted with — a credential-bearing `sourceUrl` and a
 * `metadata.cloudAuthored` claim. Split from service.test.ts, which is at the
 * 1000-line Biome ceiling; both share the harness under
 * `@/__tests__/support/desktop/components/sync/`. */
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@repo/database", async () => {
  const { databaseModuleMock } = await import(
    "@/__tests__/support/desktop/components/sync/service.test-mocks"
  );
  return databaseModuleMock();
});

vi.mock("@/app/compute-targets/service", async () => {
  const { computeTargetsModuleMock } = await import(
    "@/__tests__/support/desktop/components/sync/service.test-mocks"
  );
  return computeTargetsModuleMock();
});

vi.mock("@repo/observability/log", async () => {
  const { logModuleMock } = await import(
    "@/__tests__/support/desktop/components/sync/service.test-mocks"
  );
  return logModuleMock();
});

vi.mock("@repo/observability/telemetry/metrics", async () => {
  const { telemetryModuleMock } = await import(
    "@/__tests__/support/desktop/components/sync/service.test-mocks"
  );
  return telemetryModuleMock();
});

vi.mock("@/app/agent-sessions/service/component-invocations", async () => {
  const { componentInvocationsModuleMock } = await import(
    "@/__tests__/support/desktop/components/sync/service.test-mocks"
  );
  return componentInvocationsModuleMock();
});

vi.mock("@/app/definition-registry/service", async () => {
  const { definitionRegistryModuleMock } = await import(
    "@/__tests__/support/desktop/components/sync/service.test-mocks"
  );
  return definitionRegistryModuleMock();
});

vi.mock("@/app/search/search-index-service", async (importOriginal) => {
  const { searchIndexModuleMock } = await import(
    "@/__tests__/support/desktop/components/sync/service.test-mocks"
  );
  return searchIndexModuleMock(
    await importOriginal<typeof import("@/app/search/search-index-service")>()
  );
});

import {
  buildComponent,
  buildInput,
  installOwnedTarget,
} from "@/__tests__/support/desktop/components/sync/service.test-harness";
import { mocks } from "@/__tests__/support/desktop/components/sync/service.test-mocks";
import {
  CLOUD_AUTHORED_METADATA_KEY,
  isCloudAuthoredRow,
} from "@/app/agent-components/identity";
import { desktopComponentsSyncService } from "./service";

const CREDENTIALED_URL = "https://alice:ghp_secret@github.com/acme/skills";
const CREDENTIAL_FREE_URL = "https://github.com/acme/skills";

function upsertArgsFor(externalComponentId: string) {
  const call = mocks.upsert.mock.calls.find(
    ([args]) =>
      args.where.computeTargetId_componentKind_externalComponentId
        .externalComponentId === externalComponentId
  );
  return call?.[0];
}

describe("desktopComponentsSyncService.sync — untrusted payload fields (ISS-14303)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    installOwnedTarget();
  });

  describe("sourceUrl", () => {
    it("strips userinfo from a credential-bearing URL on both upsert arms", async () => {
      const result = await desktopComponentsSyncService.sync(
        buildInput([buildComponent({ sourceUrl: CREDENTIALED_URL })])
      );

      expect(result.ok).toBe(true);
      const args = upsertArgsFor("skill::my-skill");
      expect(args?.create.sourceUrl).toBe(CREDENTIAL_FREE_URL);
      expect(args?.update.sourceUrl).toBe(CREDENTIAL_FREE_URL);
    });

    it("stores a URL with no userinfo unchanged, and an absent one as null", async () => {
      await desktopComponentsSyncService.sync(
        buildInput([
          buildComponent({ sourceUrl: CREDENTIAL_FREE_URL }),
          buildComponent({ externalId: "skill::no-url", sourceUrl: null }),
        ])
      );

      const withUrl = upsertArgsFor("skill::my-skill");
      expect(withUrl?.create.sourceUrl).toBe(CREDENTIAL_FREE_URL);
      expect(withUrl?.update.sourceUrl).toBe(CREDENTIAL_FREE_URL);
      const withoutUrl = upsertArgsFor("skill::no-url");
      expect(withoutUrl?.create.sourceUrl).toBeNull();
      expect(withoutUrl?.update.sourceUrl).toBeNull();
    });
  });

  describe("metadata.cloudAuthored", () => {
    it("drops a payload's claim and keeps the rest of its metadata, without rejecting the sync", async () => {
      const result = await desktopComponentsSyncService.sync(
        buildInput([
          buildComponent({
            metadata: { [CLOUD_AUTHORED_METADATA_KEY]: true, plugin: "gstack" },
          }),
        ])
      );

      expect(result.ok).toBe(true);
      const args = upsertArgsFor("skill::my-skill");
      expect(args?.create.metadata).toEqual({ plugin: "gstack" });
      expect(args?.update.metadata).toEqual({ plugin: "gstack" });
      expect(
        isCloudAuthoredRow({
          metadata: args?.create.metadata,
          computeTarget: { isCloudSentinel: true },
        })
      ).toBe(false);
      expect(
        isCloudAuthoredRow({
          metadata: args?.update.metadata,
          computeTarget: { isCloudSentinel: true },
        })
      ).toBe(false);
    });

    it("leaves stored metadata untouched when the payload carries none", async () => {
      await desktopComponentsSyncService.sync(
        buildInput([buildComponent({ metadata: null })])
      );

      expect(upsertArgsFor("skill::my-skill")?.update.metadata).toBeUndefined();
    });
  });
});
