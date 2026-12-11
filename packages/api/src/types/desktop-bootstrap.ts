import { z } from "zod";

export type DesktopBootstrapMintRequest = {
  webAppOrigin: string;
  gatewayId: string;
  gatewayPublicKeyPem: string;
  codeChallenge: string;
  codeChallengeMethod: string;
  redirectUri: string;
};

export const desktopBootstrapMintResultSchema = z.object({
  code: z.string().min(1),
  expiresAt: z.string().min(1),
});

export type DesktopBootstrapMintResult = z.infer<
  typeof desktopBootstrapMintResultSchema
>;

export const desktopBootstrapRedeemResultSchema = z.object({
  bootstrapToken: z.string().min(1),
  expiresAt: z.string().min(1),
  pendingUserId: z.string().min(1),
});

export type DesktopBootstrapRedeemResult = z.infer<
  typeof desktopBootstrapRedeemResultSchema
>;

export type DesktopBootstrapOrganizationRequest = z.infer<
  typeof desktopBootstrapOrganizationRequestSchema
>;

export const DESKTOP_BOOTSTRAP_ORGANIZATION_NAME_MAX_LENGTH = 100;
export const DESKTOP_BOOTSTRAP_ORGANIZATION_SLUG_MAX_LENGTH = 100;

export const DesktopBootstrapErrorCode = {
  PendingSessionRequired: "PENDING_SESSION_REQUIRED",
  InvalidBody: "INVALID_DESKTOP_BOOTSTRAP",
  Forbidden: "DESKTOP_BOOTSTRAP_FORBIDDEN",
  ServiceRejected: "DESKTOP_BOOTSTRAP_INVALID_REQUEST",
  Failed: "DESKTOP_BOOTSTRAP_FAILED",
  TokenInvalidBody: "INVALID_DESKTOP_BOOTSTRAP_TOKEN",
  TokenFailed: "DESKTOP_BOOTSTRAP_TOKEN_FAILED",
  ProofOfPossessionRequired: "DESKTOP_SESSION_POP_REQUIRED",
  TokenInvalid: "DESKTOP_BOOTSTRAP_TOKEN_INVALID",
  BootstrapRequired: "DESKTOP_BOOTSTRAP_REQUIRED",
  OrganizationInvalidBody: "INVALID_DESKTOP_ORGANIZATION",
  OrganizationFailed: "DESKTOP_ORGANIZATION_FAILED",
  OrganizationAlreadyExists: "DESKTOP_ORGANIZATION_ALREADY_EXISTS",
  BootstrapInvalid: "DESKTOP_BOOTSTRAP_INVALID",
} as const;
export type DesktopBootstrapErrorCode =
  (typeof DesktopBootstrapErrorCode)[keyof typeof DesktopBootstrapErrorCode];

export const CLERK_SESSION_TASK_CHOOSE_ORGANIZATION =
  "choose-organization" as const;

export const ORGANIZATION_LOGO_MAX_SIZE_BYTES = 10 * 1024 * 1024;
export const DESKTOP_BOOTSTRAP_LOGO_MAX_BASE64_CHARS =
  4 * Math.ceil(ORGANIZATION_LOGO_MAX_SIZE_BYTES / 3);

export const desktopBootstrapOrganizationLogoSchema = z
  .object({
    name: z.string().min(1).max(255),
    type: z.string().startsWith("image/").max(255),
    base64: z
      .string()
      .min(4)
      .max(DESKTOP_BOOTSTRAP_LOGO_MAX_BASE64_CHARS)
      .regex(/^[A-Za-z0-9+/]+={0,2}$/)
      .refine((value) => {
        const padding = value.length - value.replaceAll("=", "").length;
        return (
          value.length % 4 === 0 &&
          (value.length / 4) * 3 - padding <= ORGANIZATION_LOGO_MAX_SIZE_BYTES
        );
      }),
  })
  .strict();
export type DesktopBootstrapOrganizationLogo = z.infer<
  typeof desktopBootstrapOrganizationLogoSchema
>;

export const desktopBootstrapOrganizationRequestSchema = z
  .object({
    name: z
      .string()
      .trim()
      .min(1)
      .max(DESKTOP_BOOTSTRAP_ORGANIZATION_NAME_MAX_LENGTH),
    slug: z
      .string()
      .trim()
      .min(1)
      .max(DESKTOP_BOOTSTRAP_ORGANIZATION_SLUG_MAX_LENGTH),
    logo: desktopBootstrapOrganizationLogoSchema.optional(),
  })
  .strict();

export const desktopBootstrapLogoReferenceSchema =
  desktopBootstrapOrganizationLogoSchema.omit({ base64: true }).extend({
    size: z.number().int().positive().max(ORGANIZATION_LOGO_MAX_SIZE_BYTES),
    sha256: z.string().regex(/^[a-f0-9]{64}$/),
  });
export type DesktopBootstrapLogoReference = z.infer<
  typeof desktopBootstrapLogoReferenceSchema
>;

export const desktopBootstrapOrganizationHttpRequestSchema =
  desktopBootstrapOrganizationRequestSchema
    .omit({ logo: true })
    .extend({ logo: desktopBootstrapLogoReferenceSchema.optional() });
export type DesktopBootstrapOrganizationHttpRequest = z.infer<
  typeof desktopBootstrapOrganizationHttpRequestSchema
>;

export const desktopBootstrapLogoUploadResultSchema = z.object({
  uploadUrl: z.url().refine((value) => new URL(value).protocol === "https:"),
});
