import { API_KEY_SCOPES, ApiKeyScope } from "@repo/api/src/types/api-key";
import type { BadgeProps } from "@repo/design-system/components/ui/badge";
import { capitalize } from "@repo/design-system/lib/utils";
import { z } from "zod";

export type ApiKeyScopeDisplay = {
  label: string;
  variant: NonNullable<BadgeProps["variant"]> | null;
  tooltip?: string;
};

const API_KEY_SCOPE_WORDS: Record<ApiKeyScope, string> = {
  [ApiKeyScope.Read]: "read",
  [ApiKeyScope.Write]: "write",
  [ApiKeyScope.Delete]: "delete",
  [ApiKeyScope.Admin]: "admin",
};

const KNOWN_API_KEY_SCOPES: ReadonlySet<string> = new Set(API_KEY_SCOPES);

const apiKeyScopesSchema = z.array(z.string());

const UNKNOWN_API_KEY_SCOPE_DISPLAY: ApiKeyScopeDisplay = {
  label: "Unknown",
  variant: "warning",
  tooltip: "We can't confirm this key's access. It may have more than shown.",
};

const READ_ONLY_API_KEY_SCOPE_DISPLAY: ApiKeyScopeDisplay = {
  label: "Read only",
  variant: null,
};

export function getRecognizedApiKeyScopes(
  scopes: unknown
): ApiKeyScope[] | null {
  const parsed = apiKeyScopesSchema.safeParse(scopes);
  if (!parsed.success || parsed.data.length === 0) {
    return null;
  }
  for (const scope of parsed.data) {
    if (!KNOWN_API_KEY_SCOPES.has(scope)) {
      return null;
    }
  }
  return API_KEY_SCOPES.filter((scope) => parsed.data.includes(scope));
}

export function getApiKeyScopeDisplay(scopes: unknown): ApiKeyScopeDisplay {
  const held = getRecognizedApiKeyScopes(scopes);
  if (held === null || held.length === 0) {
    return UNKNOWN_API_KEY_SCOPE_DISPLAY;
  }
  if (held.length === 1 && held[0] === ApiKeyScope.Read) {
    return READ_ONLY_API_KEY_SCOPE_DISPLAY;
  }
  return {
    label: capitalize(
      held.map((scope) => API_KEY_SCOPE_WORDS[scope]).join(", ")
    ),
    variant: held.includes(ApiKeyScope.Admin) ? "accent" : null,
  };
}
