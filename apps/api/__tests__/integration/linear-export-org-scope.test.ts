import { randomUUID } from "node:crypto";
import { DocumentStatus } from "@repo/api/src/types/document";
import { ArtifactSubtype, ArtifactType, withDb } from "@repo/database";
import { keys } from "@repo/database/keys";
import { afterEach, describe, expect, it, vi } from "vitest";
import { linearService } from "@/app/integrations/linear/service";
import {
  autoRollbackTransaction,
  createTestOrganization,
  createTestProject,
  createTestUser,
} from "../utils/db-helpers";

const env = keys();
const hasDatabase = !!env.DATABASE_URL;

vi.mock("@/lib/integration-encryption", () => ({
  encryptIntegrationToken: vi.fn().mockResolvedValue("mock-encrypted-token"),
  decryptIntegrationToken: vi
    .fn()
    .mockImplementation((token: string) => Promise.resolve(token)),
  resolveEncryptedIntegrationToken: vi
    .fn()
    .mockImplementation((encrypted: string | null) =>
      Promise.resolve(encrypted)
    ),
  encryptTokenPair: vi.fn().mockResolvedValue({
    encryptedAccessToken: "mock-encrypted-access",
    encryptedRefreshToken: "mock-encrypted-refresh",
  }),
}));

async function seedApprovedPlan(
  organizationId: string,
  options: { parented?: boolean } = {}
): Promise<string> {
  const user = await createTestUser(organizationId);
  const parented = options.parented ?? true;
  const projectId = parented
    ? await createTestProject(organizationId, user.id)
    : null;

  const artifact = await withDb((db) =>
    db.artifact.create({
      data: {
        organizationId,
        projectId,
        createdById: user.id,
        type: ArtifactType.DOCUMENT,
        subtype: ArtifactSubtype.IMPLEMENTATION_PLAN,
        name: "Cross-org export probe",
        slug: `PLN-probe-${randomUUID().slice(0, 8)}`,
        status: DocumentStatus.Approved,
      },
    })
  );

  return artifact.id;
}

describe.skipIf(!hasDatabase)(
  "Linear export org-scoping (FEA-1749 Phase 5)",
  () => {
    afterEach(() => {
      vi.clearAllMocks();
    });

    it("does not resolve a plan belonging to another organization", async () => {
      await autoRollbackTransaction(async () => {
        const ownerOrgId = await createTestOrganization();
        const attackerOrgId = await createTestOrganization();

        const planId = await seedApprovedPlan(ownerOrgId);

        const result = await linearService.exportImplementationPlan(
          planId,
          "team-irrelevant",
          attackerOrgId,
          "user-irrelevant"
        );

        expect(result).toMatchObject({
          success: false,
          error: "Artifact not found",
          status: 404,
        });
      });
    });

    it("resolves an UNPARENTED plan (project_id IS NULL) — the case the fix was for", async () => {
      await autoRollbackTransaction(async () => {
        const orgId = await createTestOrganization();
        const planId = await seedApprovedPlan(orgId, { parented: false });

        const result = await linearService.exportImplementationPlan(
          planId,
          "team-irrelevant",
          orgId,
          "user-irrelevant"
        );

        expect(result).not.toMatchObject({ error: "Artifact not found" });
        expect(result).toMatchObject({
          success: false,
          error: "Artifact has no content to export",
          status: 400,
        });
      });
    });

    it("resolves a plan owned by the caller's organization", async () => {
      await autoRollbackTransaction(async () => {
        const orgId = await createTestOrganization();
        const planId = await seedApprovedPlan(orgId);

        const result = await linearService.exportImplementationPlan(
          planId,
          "team-irrelevant",
          orgId,
          "user-irrelevant"
        );

        expect(result).toMatchObject({
          success: false,
          error: "Artifact has no content to export",
          status: 400,
        });
      });
    });
  }
);
