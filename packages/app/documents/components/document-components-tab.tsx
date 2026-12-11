"use client";

import { StorybookStoryLocationKind } from "@repo/api/src/types/storybook-story-link";
import type {
  DocumentStorybookComponent,
  DocumentStorybookStory,
  DocumentStorybookStoryLocation,
} from "@repo/app/documents/hooks/use-storybook-story-links";
import { ArtifactPlainPanel } from "@repo/app/shared/components/artifact-detail-shell/artifact-plain-panel";
import {
  ARTIFACT_DETAIL_TAB_LABELS,
  ArtifactDetailTab,
} from "@repo/app/shared/lib/artifact-detail-tab";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@repo/design-system/components/ui/select";
import { useId, useState } from "react";

type EmbeddedStory = DocumentStorybookStory & {
  location: Extract<
    DocumentStorybookStoryLocation,
    { kind: typeof StorybookStoryLocationKind.Embed }
  >;
};

export function DocumentComponentsTab({
  components,
}: Readonly<{ components: readonly DocumentStorybookComponent[] }>) {
  return (
    <ArtifactPlainPanel
      label={ARTIFACT_DETAIL_TAB_LABELS[ArtifactDetailTab.Components]}
    >
      <ul className="flex flex-col gap-6">
        {components.map((component) => (
          <li className="flex flex-col gap-2" key={component.componentId}>
            <ComponentEntry component={component} />
          </li>
        ))}
      </ul>
    </ArtifactPlainPanel>
  );
}

function ComponentEntry({
  component,
}: Readonly<{ component: DocumentStorybookComponent }>) {
  const embedded = component.stories.filter(isEmbedded);
  const others = component.stories.filter((story) => !isEmbedded(story));
  return (
    <>
      {embedded.length > 0 ? (
        <EmbeddedStories
          componentId={component.componentId}
          stories={embedded}
        />
      ) : null}
      {others.map((story) => (
        <StoryReference
          key={`${story.storyId} ${story.location?.url ?? ""}`}
          story={story}
        />
      ))}
    </>
  );
}

function EmbeddedStories({
  componentId,
  stories,
}: Readonly<{ componentId: string; stories: readonly EmbeddedStory[] }>) {
  const labelId = useId();
  const valueId = useId();
  const [selectedUrl, setSelectedUrl] = useState<string | undefined>();
  const selected =
    stories.find((story) => story.location.url === selectedUrl) ?? stories[0];
  if (selected === undefined) {
    return null;
  }
  const repeatedNames = repeatedStoryNames(stories);
  return (
    <>
      {stories.length > 1 ? (
        <div className="flex flex-wrap items-center gap-2">
          <span
            className="font-mono text-muted-foreground text-xs"
            id={labelId}
          >
            {componentId}
          </span>
          <Select onValueChange={setSelectedUrl} value={selected.location.url}>
            <SelectTrigger aria-labelledby={`${labelId} ${valueId}`} size="sm">
              <SelectValue id={valueId} />
            </SelectTrigger>
            <SelectContent>
              {stories.map((story) => (
                <SelectItem key={story.location.url} value={story.location.url}>
                  {storyName(story)}
                  {repeatedNames.has(storyName(story)) ? (
                    <>
                      {" "}
                      <span className="text-muted-foreground text-xs">
                        {new URL(story.location.url).host}
                      </span>
                    </>
                  ) : null}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      ) : (
        <span className="font-mono text-muted-foreground text-xs">
          {selected.storyId}
        </span>
      )}
      <iframe
        className="h-96 w-full rounded-md border border-border bg-background"
        loading="lazy"
        referrerPolicy="no-referrer"
        sandbox="allow-scripts allow-same-origin"
        src={selected.location.url}
        title={selected.storyId}
      />
    </>
  );
}

function StoryReference({
  story,
}: Readonly<{ story: DocumentStorybookStory }>) {
  if (story.location?.kind === StorybookStoryLocationKind.LinkOut) {
    return (
      <a
        className="font-mono text-primary text-xs underline-offset-4 hover:underline"
        href={story.location.url}
        rel="noopener noreferrer"
        target="_blank"
      >
        {story.storyId}
      </a>
    );
  }
  return (
    <span className="font-mono text-muted-foreground text-xs">
      {story.storyId}
    </span>
  );
}

function isEmbedded(story: DocumentStorybookStory): story is EmbeddedStory {
  return story.location?.kind === StorybookStoryLocationKind.Embed;
}

function storyName(story: DocumentStorybookStory): string {
  return story.name ?? story.storyId;
}

function repeatedStoryNames(
  stories: readonly DocumentStorybookStory[]
): ReadonlySet<string> {
  const seen = new Set<string>();
  const repeated = new Set<string>();
  for (const story of stories) {
    const name = storyName(story);
    if (seen.has(name)) {
      repeated.add(name);
    }
    seen.add(name);
  }
  return repeated;
}
