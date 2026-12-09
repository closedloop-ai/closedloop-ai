import type { DesktopIdentity } from "@repo/api/src/types/desktop-identity";
import { z } from "zod";
import {
  fetchSessionJson,
  type SessionFetchOptions,
} from "../util/api-response-utils.js";

export type DesktopIdentityFetchOptions = SessionFetchOptions;

const REQUEST_TIMEOUT_MS = 10_000;

const desktopIdentitySchema = z
  .object({
    userId: z.string(),
    organizationId: z.string(),
    email: z.string(),
    firstName: z.string().nullable(),
    lastName: z.string().nullable(),
    organizationName: z.string().nullable(),
    organizationSlug: z.string().nullable().optional(),
    organizationImageUrl: z.string().nullable().optional(),
    userImageUrl: z.string().nullable().optional(),
  })
  .passthrough();

export function fetchDesktopIdentity(
  options: DesktopIdentityFetchOptions
): Promise<DesktopIdentity | null> {
  return fetchSessionJson(options, "/desktop/identity", desktopIdentitySchema, {
    headers: { Accept: "application/json" },
    timeoutMs: REQUEST_TIMEOUT_MS,
  });
}
