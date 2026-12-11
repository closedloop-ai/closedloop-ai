import {
  baseUrlDuplicatesDeliveryPath,
  isPenseroTokenShape,
  isSecureHttpsUrl,
  PENSERO_DELIVERY_PATH,
} from "@repo/pensero/credential";
import { z } from "zod";

const MAX_TOKEN_LENGTH = 500;
const MAX_BASE_URL_LENGTH = 2048;

const MAX_TEAM_IDENTIFIERS = 50;
const MAX_TEAM_IDENTIFIER_LENGTH = 200;

export const setPenseroCredentialValidator = z.object({
  token: z
    .string()
    .min(1, "Pensero token is required")
    .max(MAX_TOKEN_LENGTH, "Pensero token is too long")
    .refine(isPenseroTokenShape, {
      message:
        "Pensero token must look like tk_<public>:sk_<secret> with no surrounding whitespace.",
    }),
  baseUrl: z
    .string()
    .trim()
    .max(MAX_BASE_URL_LENGTH, "Base URL is too long")
    .refine(isSecureHttpsUrl, {
      message:
        "Pensero base URL must be an absolute https:// URL on a public host, with no query string, fragment, or embedded username/password.",
    })
    .refine((value) => !baseUrlDuplicatesDeliveryPath(value), {
      message: `Pensero base URL already ends in ${PENSERO_DELIVERY_PATH}, which would be requested twice. Enter the API base (for example https://pensero.ai/api), not the full request URL.`,
    })
    .nullish(),
  teamIdentifiers: z
    .array(
      z
        .string()
        .trim()
        .max(MAX_TEAM_IDENTIFIER_LENGTH, "Team identifier is too long")
    )
    .max(MAX_TEAM_IDENTIFIERS, "Too many team identifiers")
    .transform((values) => values.filter((value) => value.length > 0))
    .optional(),
});
