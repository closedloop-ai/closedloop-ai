import { isPublicStorybookBase } from "@repo/api/src/types/storybook-origins";
import { storybookComponentIdOf } from "@repo/api/src/types/storybook-story-link";
import { log } from "@repo/observability/log";
import { z } from "zod";

const INDEX_TTL_MS = 5 * 60 * 1000;
const FAILED_INDEX_TTL_MS = 30 * 1000;
const INDEX_FETCH_TIMEOUT_MS = 5000;
const STORY_ENTRY_TYPE = "story";

const storybookIndexSchema = z.object({
  entries: z.record(
    z.string(),
    z.object({ id: z.string(), name: z.string(), type: z.string() })
  ),
});

export type StorybookIndexStory = { storyId: string; name: string };

type CachedIndex = {
  expiresAt: number;
  stories: Promise<readonly StorybookIndexStory[] | null>;
};

const indexCache = new Map<string, CachedIndex>();

export async function readStorybookComponentStories(
  baseUrl: string,
  componentId: string
): Promise<StorybookIndexStory[] | null> {
  if (!isPublicStorybookBase(baseUrl)) {
    return null;
  }
  const stories = await readIndexStories(baseUrl);
  if (stories === null) {
    return null;
  }
  return stories.filter(
    (story) => storybookComponentIdOf(story.storyId) === componentId
  );
}

export function clearStorybookIndexCache(): void {
  indexCache.clear();
}

function readIndexStories(
  baseUrl: string
): Promise<readonly StorybookIndexStory[] | null> {
  const now = Date.now();
  const cached = indexCache.get(baseUrl);
  if (cached !== undefined && cached.expiresAt > now) {
    return cached.stories;
  }
  const entry: CachedIndex = {
    expiresAt: now + INDEX_TTL_MS,
    stories: fetchIndexStories(baseUrl).then((value) => {
      if (value === null) {
        entry.expiresAt = Date.now() + FAILED_INDEX_TTL_MS;
      }
      return value;
    }),
  };
  indexCache.set(baseUrl, entry);
  return entry.stories;
}

async function fetchIndexStories(
  baseUrl: string
): Promise<readonly StorybookIndexStory[] | null> {
  try {
    const response = await fetch(`${baseUrl}/index.json`, {
      signal: AbortSignal.timeout(INDEX_FETCH_TIMEOUT_MS),
    });
    if (!response.ok) {
      logIndexUnavailable(baseUrl, `status ${response.status}`);
      return null;
    }
    const parsed = storybookIndexSchema.safeParse(await response.json());
    if (!parsed.success) {
      logIndexUnavailable(baseUrl, "unexpected index shape");
      return null;
    }
    return Object.values(parsed.data.entries)
      .filter((entry) => entry.type === STORY_ENTRY_TYPE)
      .map((entry) => ({ storyId: entry.id, name: entry.name }));
  } catch (error) {
    logIndexUnavailable(
      baseUrl,
      error instanceof Error ? error.message : String(error)
    );
    return null;
  }
}

function logIndexUnavailable(baseUrl: string, reason: string): void {
  log.warn("storybook_story_link.index_unavailable", {
    level: "warn",
    status: "warn",
    baseUrl,
    reason,
  });
}
