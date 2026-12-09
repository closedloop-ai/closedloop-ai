import { OrgInviteRole } from "@repo/api/src/types/onboarding";
import {
  ORGANIZATION_MEMBERS_OFFSET_MAX,
  ORGANIZATION_MEMBERS_PAGE_LIMIT_DEFAULT,
  ORGANIZATION_MEMBERS_PAGE_LIMIT_MAX,
} from "@repo/api/src/types/organization-members";
import { clampPageLimit } from "@repo/api/src/types/page-limit-bounds";
import { orgSlugSchema } from "@repo/api/src/types/reserved-slugs";
import { z } from "zod";
import { jsonObjectValidator } from "@/lib/validators/json";
import {
  clampPageOffset,
  pageBoundValidator,
} from "@/lib/validators/pagination";

export const updateOrganizationValidator = z.object({
  name: z.string().min(1).max(255).optional(),
  slug: z.string().min(1).optional(),
  settings: jsonObjectValidator.optional(),
  searchIncludeTranscripts: z.boolean().optional(),
});

export type UpdateOrganizationBody = z.infer<
  typeof updateOrganizationValidator
>;

const MAX_INVITES_PER_REQUEST = 50;

export const inviteMembersValidator = z.object({
  emailAddresses: z
    .array(z.email().transform((value) => value.trim().toLowerCase()))
    .min(1, "At least one email address is required")
    .max(
      MAX_INVITES_PER_REQUEST,
      `A maximum of ${MAX_INVITES_PER_REQUEST} invitations may be sent at once`
    )
    .transform((emails) => [...new Set(emails)]),
  role: z.enum(OrgInviteRole).optional(),
});

export const organizationListQueryValidator = z
  .object({
    limit: pageBoundValidator,
    offset: pageBoundValidator,
  })
  .strict()
  .refine(
    (query) =>
      query.offset === undefined ||
      query.offset <= ORGANIZATION_MEMBERS_OFFSET_MAX,
    {
      message: `must not exceed ${ORGANIZATION_MEMBERS_OFFSET_MAX}`,
      path: ["offset"],
    }
  )
  .transform((query) => ({
    limit: clampPageLimit(query.limit, {
      defaultLimit: ORGANIZATION_MEMBERS_PAGE_LIMIT_DEFAULT,
      maxLimit: ORGANIZATION_MEMBERS_PAGE_LIMIT_MAX,
    }),
    offset: clampPageOffset(query.offset, ORGANIZATION_MEMBERS_OFFSET_MAX),
  }));

export function validateChangedOrganizationSlug(
  slug: string
): { success: true; slug: string } | { success: false; error: string } {
  const result = orgSlugSchema.safeParse(slug);

  if (result.success) {
    return { success: true, slug: result.data };
  }

  return {
    success: false,
    error: result.error.issues
      .map((issue) => `slug: ${issue.message}`)
      .join(", "),
  };
}
