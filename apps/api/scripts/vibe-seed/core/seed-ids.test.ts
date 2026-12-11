import { DocumentType } from "@repo/api/src/types/document";
import { beforeEach, describe, expect, it, vi } from "vitest";

const upsert = vi.hoisted(() => vi.fn(() => Promise.resolve({})));

vi.mock("@repo/database", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@repo/database")>()),
  withDb: (fn: (db: unknown) => unknown) => fn({ user: { upsert } }),
}));

import {
  reserveSeedUser,
  seedCustomFieldValueId,
  seedDocumentId,
  seedOrganizationId,
  seedTagId,
  seedTemplateSlug,
  seedUserId,
} from "./seed-ids";

const UUID =
  /^[0-9a-f]{8}-[0-9a-f]{4}-5[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const ORG_LOCAL_ID = "fefef74e-028c-57ae-81a7-143d4499ee4e";
const PINNED_NOW = new Date("2026-11-02T18:00:00.000Z");
const USER_A_ORG_ONE_ID = "1aa5f3c8-d3fe-511e-a6e8-237f5565d72c";

describe("seed ids (ISS-13164)", () => {
  beforeEach(() => {
    upsert.mockClear();
  });

  it("repeats an organization's id only for a seed at the same instant", () => {
    expect(seedOrganizationId("org_local", PINNED_NOW)).toBe(ORG_LOCAL_ID);
    expect(seedOrganizationId("org_local", PINNED_NOW)).toMatch(UUID);
    expect(seedOrganizationId("org_local", PINNED_NOW)).not.toBe(
      seedOrganizationId("org_other", PINNED_NOW)
    );
    expect(seedOrganizationId("org_local", PINNED_NOW)).not.toBe(
      seedOrganizationId("org_local", new Date("2026-11-02T18:00:00.001Z"))
    );
  });

  it("keys a person's id on the person and the organization", () => {
    expect(seedUserId("user_a", "org-1")).toBe(USER_A_ORG_ONE_ID);
    expect(seedUserId("user_a", "org-1")).not.toBe(
      seedUserId("user_b", "org-1")
    );
    expect(seedUserId("user_a", "org-1")).not.toBe(
      seedUserId("user_a", "org-2")
    );
  });

  it("creates a missing person under the stable id and leaves an existing one alone", async () => {
    await reserveSeedUser({
      clerkId: "user_a",
      organizationId: "org-1",
      email: "a@example.com",
    });
    expect(upsert).toHaveBeenCalledWith({
      where: {
        clerkId_organizationId: { clerkId: "user_a", organizationId: "org-1" },
      },
      create: {
        id: USER_A_ORG_ONE_ID,
        clerkId: "user_a",
        organizationId: "org-1",
        email: "a@example.com",
      },
      update: {},
    });
  });

  it("keys seed documents on organization, scope, subtype and title", () => {
    const input = {
      organizationId: "org-1",
      projectId: "project-1",
      subtype: DocumentType.Prd,
      title: "A planned document",
    };
    expect(seedDocumentId(input)).toMatch(UUID);
    expect(seedDocumentId(input)).toBe(seedDocumentId({ ...input }));
    expect(seedDocumentId(input)).not.toBe(
      seedDocumentId({ ...input, organizationId: "org-2" })
    );
    expect(seedDocumentId(input)).not.toBe(
      seedDocumentId({ ...input, projectId: "project-2" })
    );
    expect(seedDocumentId(input)).not.toBe(
      seedDocumentId({ ...input, subtype: DocumentType.ImplementationPlan })
    );
    expect(seedDocumentId(input)).not.toBe(
      seedDocumentId({ ...input, title: "Another document" })
    );
    expect(seedDocumentId({ ...input, projectId: null })).toMatch(UUID);
  });

  it("keeps tag and custom value identities distinct per owner", () => {
    expect(seedTagId("org-1", "billing")).toBe(seedTagId("org-1", "billing"));
    expect(seedTagId("org-1", "billing")).not.toBe(
      seedTagId("org-2", "billing")
    );
    expect(seedTagId("org-1", "billing")).not.toBe(
      seedTagId("org-1", "onboarding")
    );
    expect(seedCustomFieldValueId("org-1", "field-1", "artifact-1")).toBe(
      seedCustomFieldValueId("org-1", "field-1", "artifact-1")
    );
    expect(seedCustomFieldValueId("org-1", "field-1", "artifact-1")).not.toBe(
      seedCustomFieldValueId("org-1", "field-1", "artifact-2")
    );
  });

  it("gives a template a stable unique slug with the shipped length", () => {
    const slug = seedTemplateSlug("org-1", "template-1");
    expect(slug).toHaveLength(14);
    expect(slug).toBe(seedTemplateSlug("org-1", "template-1"));
    expect(slug).not.toBe(seedTemplateSlug("org-1", "template-2"));
  });
});
