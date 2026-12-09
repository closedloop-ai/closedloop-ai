"use client";

import { DESKTOP_BOOTSTRAP_ORGANIZATION_NAME_MAX_LENGTH } from "@repo/api/src/types/desktop-bootstrap";
import {
  ORG_SLUG_MAX_LENGTH,
  orgSlugSchema,
} from "@repo/api/src/types/reserved-slugs";
import { Input } from "@repo/design-system/components/ui/input";
import { Label } from "@repo/design-system/components/ui/label";
import type { ChangeEvent } from "react";

export function GuidedOnboardingOrganizationFields({
  autoFocusName = false,
  name,
  nameInputId,
  onNameChange,
  onSlugChange,
  slug,
  slugInputId,
}: {
  autoFocusName?: boolean;
  name: string;
  nameInputId: string;
  onNameChange: (name: string) => void;
  onSlugChange: (slug: string) => void;
  slug: string;
  slugInputId: string;
}) {
  const slugError = organizationSlugError(slug);
  const slugErrorId = `${slugInputId}-error`;
  return (
    <>
      <div className="grid gap-2">
        <Label htmlFor={nameInputId}>Name</Label>
        <Input
          autoComplete="organization"
          autoFocus={autoFocusName}
          id={nameInputId}
          maxLength={DESKTOP_BOOTSTRAP_ORGANIZATION_NAME_MAX_LENGTH}
          onChange={(event: ChangeEvent<HTMLInputElement>) =>
            onNameChange(event.target.value)
          }
          placeholder="Organization name"
          value={name}
        />
      </div>
      <div className="grid gap-2">
        <div className="flex flex-wrap items-baseline justify-between gap-x-4">
          <Label htmlFor={slugInputId}>Slug</Label>
          <span className="min-w-0 break-all text-muted-foreground text-xs">
            Used in your organization URL
            {slug ? (
              <>
                {": "}
                <a
                  className="underline decoration-muted-foreground/40 underline-offset-4 transition-colors hover:text-foreground"
                  href={`https://app.closedloop.ai/${slug}`}
                  rel="noreferrer"
                  target="_blank"
                >
                  {`https://app.closedloop.ai/${slug}`}
                </a>
              </>
            ) : null}
          </span>
        </div>
        <Input
          aria-describedby={slugError ? slugErrorId : undefined}
          aria-invalid={slugError !== null}
          id={slugInputId}
          maxLength={ORG_SLUG_MAX_LENGTH}
          onChange={(event: ChangeEvent<HTMLInputElement>) =>
            onSlugChange(normalizeOrganizationSlugInput(event.target.value))
          }
          placeholder="my-organization"
          value={slug}
        />
        {slugError ? (
          <p className="text-destructive text-sm" id={slugErrorId}>
            {slugError}
          </p>
        ) : null}
      </div>
    </>
  );
}

export function createOrganizationSlug(name: string) {
  return submittedOrganizationSlug(
    normalizeOrganizationSlugInput(name).slice(0, ORG_SLUG_MAX_LENGTH)
  );
}

export function submittedOrganizationSlug(slug: string) {
  return normalizeOrganizationSlugInput(slug).replace(TRAILING_HYPHENS, "");
}

export function isSubmittableOrganizationSlug(slug: string): boolean {
  return orgSlugSchema.safeParse(submittedOrganizationSlug(slug)).success;
}

/** `orgSlugSchema`'s own message, the rule the API enforces on a rename; empty is unsubmittable, not an error. */
export function organizationSlugError(slug: string): string | null {
  const submitted = submittedOrganizationSlug(slug);
  if (submitted.length === 0) {
    return null;
  }
  const validation = orgSlugSchema.safeParse(submitted);
  return validation.success
    ? null
    : (validation.error.issues[0]?.message ?? null);
}

/** Clerk's organization-creation defaults suffix the slug with a nanosecond timestamp (ISS-11258). */
export function isGeneratedOrganizationSlug(slug: string): boolean {
  return GENERATED_SLUG_SUFFIX.test(slug);
}

export function normalizeOrganizationSlugInput(value: string) {
  return value
    .trim()
    .toLowerCase()
    .replace(/['’]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(LEADING_HYPHENS, "");
}

const LEADING_HYPHENS = /^-+/;
const TRAILING_HYPHENS = /-+$/;
const GENERATED_SLUG_SUFFIX = /-\d{10,}$/;
