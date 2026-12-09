import { z } from "zod";

export const RESERVED_ORG_SLUGS = [
  "sign-in",
  "sign-up",
  "onboarding",

  "api",
  "d",
  "rum-validation",
  "health",

  "auth",
  "sso",
  "oauth",
  "callback",
  "connect",
  "sso-callback",
  // ISS-15033: where an emailed organization invitation lands.
  "accept-invitation",

  "_next",
] as const;

const reservedOrgSlugSet = new Set<string>(RESERVED_ORG_SLUGS);

export function isReservedOrgSlug(slug: string): boolean {
  return reservedOrgSlugSet.has(slug.toLowerCase());
}

const ORG_SLUG_MIN_LENGTH = 2;
export const ORG_SLUG_MAX_LENGTH = 64;
const ORG_SLUG_FORMAT = /^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/;

export const orgSlugSchema = z
  .string()
  .min(
    ORG_SLUG_MIN_LENGTH,
    `Slug must be at least ${ORG_SLUG_MIN_LENGTH} characters`
  )
  .max(
    ORG_SLUG_MAX_LENGTH,
    `Slug must be at most ${ORG_SLUG_MAX_LENGTH} characters`
  )
  .regex(
    ORG_SLUG_FORMAT,
    "Slug must contain only lowercase letters, numbers, and hyphens, and cannot start or end with a hyphen"
  )
  .refine(
    (s) => !isReservedOrgSlug(s),
    "This slug is reserved and cannot be used"
  );

const SLUG_UNSAFE_CHARS = /[/\\?#%]/;
const CONTROL_CHAR_MAX_CODE_POINT = 0x1f;
const DEL_CODE_POINT = 0x7f;

function hasControlCharacter(value: string): boolean {
  for (const char of value) {
    const code = char.codePointAt(0) ?? 0;
    if (code <= CONTROL_CHAR_MAX_CODE_POINT || code === DEL_CODE_POINT) {
      return true;
    }
  }
  return false;
}

export function isPathSafeSlug(slug: string): boolean {
  return (
    slug.length > 0 &&
    !slug.startsWith(".") &&
    !SLUG_UNSAFE_CHARS.test(slug) &&
    !hasControlCharacter(slug)
  );
}
