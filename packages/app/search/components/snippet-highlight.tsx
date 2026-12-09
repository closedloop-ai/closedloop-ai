import type { SnippetSegment } from "../lib/search-display";

export function SnippetHighlight({
  segments,
}: Readonly<{ segments: SnippetSegment[] }>) {
  return (
    <>
      {segments.map((segment) =>
        segment.highlighted ? (
          <mark
            className="bg-transparent font-medium text-foreground"
            key={segment.key}
          >
            {segment.text}
          </mark>
        ) : (
          <span key={segment.key}>{segment.text}</span>
        )
      )}
    </>
  );
}
