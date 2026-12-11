import type { DocumentType } from "@repo/api/src/types/document";
import { withDb } from "@repo/database";
import { deterministicUuid } from "@repo/database/scripts/seed/helpers";

/**
 * ISS-13164: a seed's organization and people get the same ids whenever the
 * seed runs at the same instant, and fresh ids otherwise. Their ids were
 * `uuid(7)`, and both reach the screen: base-seed comment threads take their
 * ids from the organization's (`deterministicUuid` over it), and avatar stacks
 * list people in user-id order, so two pixel captures pinned to one `VIBE_NOW`
 * showed different collaborators and avatar orders. Salting with the seed
 * instant keeps those captures identical while every other environment, each
 * seeded at its own wall-clock instant, keeps a fresh organization id.
 */
export function seedOrganizationId(clerkId: string, seededAt: Date): string {
  return deterministicUuid(
    `vibe-seed:organization:${clerkId}:${seededAt.toISOString()}`
  );
}

export function seedUserId(clerkId: string, organizationId: string): string {
  return deterministicUuid(`vibe-seed:user:${organizationId}:${clerkId}`);
}

export async function reserveSeedUser(input: {
  readonly clerkId: string;
  readonly organizationId: string;
  readonly email: string;
}): Promise<void> {
  await withDb((db) =>
    db.user.upsert({
      where: {
        clerkId_organizationId: {
          clerkId: input.clerkId,
          organizationId: input.organizationId,
        },
      },
      create: {
        id: seedUserId(input.clerkId, input.organizationId),
        clerkId: input.clerkId,
        organizationId: input.organizationId,
        email: input.email,
      },
      update: {},
    })
  );
}

export function seedDocumentId(input: {
  readonly organizationId: string;
  readonly projectId: string | null;
  readonly subtype: DocumentType;
  readonly title: string;
}): string {
  return deterministicUuid(
    `vibe-seed:document:${input.organizationId}:${input.projectId ?? "organization"}:${input.subtype}:${input.title}`
  );
}

export function seedTagId(organizationId: string, name: string): string {
  return deterministicUuid(`vibe-seed:tag:${organizationId}:${name}`);
}

export function seedCustomFieldValueId(
  organizationId: string,
  fieldId: string,
  entityId: string
): string {
  return deterministicUuid(
    `vibe-seed:custom-field-value:${organizationId}:${fieldId}:${entityId}`
  );
}

export function seedTemplateSlug(
  organizationId: string,
  artifactId: string
): string {
  return deterministicUuid(
    `vibe-seed:template-slug:${organizationId}:${artifactId}`
  )
    .replaceAll("-", "")
    .slice(0, 14);
}
