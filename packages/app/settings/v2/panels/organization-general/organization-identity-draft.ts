import type { Organization } from "@repo/api/src/types/organization";
import { orgSlugSchema } from "@repo/api/src/types/reserved-slugs";

const WHITESPACE_RUN = /\s+/g;
const NON_SLUG_CHARS = /[^a-z0-9-]/g;
const HYPHEN_RUN = /-{2,}/g;
const TRAILING_SLASH = /\/$/;
const SCHEME_PREFIX = /^https?:\/\//;
const DEFAULT_APP_ORIGIN = "http://localhost:3000";

export function normalizeOrgSlug(value: string): string {
  return value
    .toLowerCase()
    .replace(WHITESPACE_RUN, "-")
    .replace(NON_SLUG_CHARS, "")
    .replace(HYPHEN_RUN, "-");
}

export function resolveWorkspaceUrlPrefix(): string {
  const configured =
    typeof process === "undefined"
      ? undefined
      : process.env.NEXT_PUBLIC_APP_URL;
  const origin = (configured || DEFAULT_APP_ORIGIN)
    .replace(TRAILING_SLASH, "")
    .replace(SCHEME_PREFIX, "");
  return `${origin}/`;
}

export type OrganizationIdentityDraftInput = {
  organization: Pick<Organization, "name" | "slug">;
  name: string;
  slug: string;
  canEditName: boolean;
  canEditSlug: boolean;
  conflictError: string | null;
  isSaving: boolean;
};

export type OrganizationIdentityDraft = {
  changedName: string | null;
  changedSlug: string | null;
  slugMessage: string | null;
  slugPrefix: string;
  canSave: boolean;
};

export function organizationIdentityDraftState(
  input: OrganizationIdentityDraftInput
): OrganizationIdentityDraft {
  const trimmedName = input.name.trim();
  const trimmedSlug = input.slug.trim();
  const storedName = input.organization.name.trim();
  const storedSlug = input.organization.slug.trim();

  const changedName =
    input.canEditName && trimmedName.length > 0 && trimmedName !== storedName
      ? trimmedName
      : null;
  const changedSlug =
    input.canEditSlug && trimmedSlug !== storedSlug ? trimmedSlug : null;

  const slugMessage = resolveSlugMessage(changedSlug, input.conflictError);
  const hasEmptyName = input.canEditName && trimmedName.length === 0;

  return {
    canSave:
      !(input.isSaving || hasEmptyName) &&
      slugMessage === null &&
      (changedName !== null || changedSlug !== null),
    changedName,
    changedSlug,
    slugMessage,
    slugPrefix: resolveWorkspaceUrlPrefix(),
  };
}

function resolveSlugMessage(
  changedSlug: string | null,
  conflictError: string | null
): string | null {
  if (changedSlug === null) {
    return conflictError;
  }

  const validation = orgSlugSchema.safeParse(changedSlug);
  if (validation.success) {
    return conflictError;
  }
  return validation.error.issues[0]?.message ?? "Invalid organization URL";
}
