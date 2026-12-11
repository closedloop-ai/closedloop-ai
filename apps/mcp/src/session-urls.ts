import { withDb } from "@repo/database";
import { log } from "@repo/observability/log";
import { createUrlBuilder, type McpUrlBuilder } from "./tools/tool-utils.js";

export async function createSessionUrlBuilder(
  organizationId: string
): Promise<McpUrlBuilder> {
  let slug = await resolveOrgSlug(organizationId);
  let resolvedAtMs = Date.now();
  let refreshing = false;

  const refresh = (): void => {
    if (refreshing) {
      return;
    }
    refreshing = true;
    resolveOrgSlug(organizationId)
      .then((next) => {
        slug = next;
        resolvedAtMs = Date.now();
      })
      .finally(() => {
        refreshing = false;
      });
  };

  return createUrlBuilder(() => {
    const ageMs = Date.now() - resolvedAtMs;
    if (ageMs > ORG_SLUG_REVALIDATE_AFTER_MS) {
      refresh();
    }
    if (ageMs <= ORG_SLUG_TTL_MS) {
      return slug;
    }
    return null;
  });
}

async function resolveOrgSlug(organizationId: string): Promise<string | null> {
  try {
    const org = await withDb((db) =>
      db.organization.findUnique({
        where: { id: organizationId },
        select: { slug: true },
      })
    );
    return org?.slug ?? null;
  } catch (error) {
    log.warn("[mcp] org slug resolution failed; webUrls degrade to org-less", {
      organizationId,
      error: error instanceof Error ? error.message : String(error),
    });
    return null;
  }
}

export const ORG_SLUG_TTL_MS = 60_000;

const ORG_SLUG_REVALIDATE_AFTER_MS = ORG_SLUG_TTL_MS / 2;
