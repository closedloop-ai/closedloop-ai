"use client";

import { isPublicStorybookFrameUrl } from "@repo/api/src/types/storybook-origins";
import {
  StorybookStoryLocationKind,
  storybookComponentIdOf,
  storybookComponentStoryWireSchema,
  storybookStoryLinkListWireSchema,
} from "@repo/api/src/types/storybook-story-link";
import { useApiClient } from "@repo/app/shared/api/use-api-client";
import { useQuery } from "@tanstack/react-query";
import { artifactLinkKeys } from "./use-artifact-links";

export type DocumentStorybookStory = {
  storyId: string;
  name: string | null;
  location: DocumentStorybookStoryLocation | null;
};

export type DocumentStorybookComponent = {
  componentId: string;
  stories: DocumentStorybookStory[];
};

export type DocumentStorybookStoryLocation =
  | { kind: typeof StorybookStoryLocationKind.Embed; url: string }
  | { kind: typeof StorybookStoryLocationKind.LinkOut; url: string };

export const storybookStoryLinkKeys = {
  forDocument: (documentId: string) =>
    [...artifactLinkKeys.all, "storybook-stories", documentId] as const,
};

export function useStorybookStoryLinks(
  documentId: string,
  options: { enabled: boolean }
) {
  const apiClient = useApiClient();
  return useQuery({
    queryKey: storybookStoryLinkKeys.forDocument(documentId),
    queryFn: async () =>
      toDocumentComponents(
        await apiClient.get<unknown>(
          `/artifact-links/storybook-stories?${new URLSearchParams({ documentId }).toString()}`
        )
      ),
    enabled: options.enabled && documentId !== "",
    staleTime: 5 * 60 * 1000,
  });
}

export function toDocumentComponents(
  response: unknown
): DocumentStorybookComponent[] {
  const groups = new Map<
    string,
    { listed: DocumentStorybookStory[]; linked: DocumentStorybookStory[] }
  >();
  for (const link of storybookStoryLinkListWireSchema.parse(response).links) {
    const componentId =
      link.componentId ?? storybookComponentIdOf(link.story.storyId);
    let group = groups.get(componentId);
    if (group === undefined) {
      group = { listed: [], linked: [] };
      groups.set(componentId, group);
    }
    const listed = listedStories(link.stories);
    if (listed.length > 0) {
      group.listed.push(...listed);
    } else {
      group.linked.push({
        storyId: link.story.storyId,
        name: null,
        location: toLocation(link.location ?? null),
      });
    }
  }
  return [...groups].map(([componentId, group]) => {
    const stories: DocumentStorybookStory[] = [];
    for (const story of [...group.listed, ...group.linked]) {
      if (!stories.some((known) => isSameStory(known, story))) {
        stories.push(story);
      }
    }
    return { componentId, stories };
  });
}

function listedStories(
  stories: readonly unknown[] | undefined
): DocumentStorybookStory[] {
  const listed: DocumentStorybookStory[] = [];
  for (const candidate of stories ?? []) {
    const story = storybookComponentStoryWireSchema.safeParse(candidate);
    if (story.success) {
      listed.push({
        storyId: story.data.storyId,
        name: story.data.name ?? null,
        location: toLocation(story.data.location ?? null),
      });
    }
  }
  return listed;
}

function isSameStory(
  a: DocumentStorybookStory,
  b: DocumentStorybookStory
): boolean {
  return a.storyId === b.storyId && a.location?.url === b.location?.url;
}

function toLocation(
  location: { kind: string; url: string } | null
): DocumentStorybookStoryLocation | null {
  if (location === null) {
    return null;
  }
  if (
    location.kind === StorybookStoryLocationKind.Embed &&
    isPublicStorybookFrameUrl(location.url)
  ) {
    return { kind: StorybookStoryLocationKind.Embed, url: location.url };
  }
  if (
    location.kind === StorybookStoryLocationKind.LinkOut &&
    URL.canParse(location.url) &&
    new URL(location.url).protocol === "https:"
  ) {
    return { kind: StorybookStoryLocationKind.LinkOut, url: location.url };
  }
  return null;
}
