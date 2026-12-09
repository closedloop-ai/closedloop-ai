import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useCallback, useMemo, useState } from "react";
import { describe, expect, it, vi } from "vitest";
import { branchTimelineCommentTarget } from "../../../branches/components/comments/branch-comments-model";
import type { RenderedSessions } from "../../../shared/components/comments/sessions/comments-scope-model";
import { AppCoreStoryProviders } from "../../../shared/storybook/decorators";
import { prd830SessionsResponse } from "../../../test/fixtures/document-sessions/prd-830-sessions";
import { DOCUMENT_SESSION_GROUP_LABELS } from "../../lib/document-session-contribution";
import { DocumentSessionsPanel } from "../document-sessions-tab";

function Host({ onReport }: { onReport: (value: RenderedSessions) => void }) {
  const [, setRendered] = useState<RenderedSessions | null>(null);
  const onRenderedSessionsChange = useCallback(
    (value: RenderedSessions) => {
      onReport(value);
      setRendered({ ...value });
    },
    [onReport]
  );
  const timelineComments = useMemo(
    () => ({
      fallbackCommentTarget: branchTimelineCommentTarget("document-a"),
      onComposerTargetChange: () => undefined,
      onRenderedSessionsChange,
      pendingJumpAnchor: null,
    }),
    [onRenderedSessionsChange]
  );
  return (
    <DocumentSessionsPanel
      data={prd830SessionsResponse}
      isError={false}
      isLoading={false}
      onRetry={ON_RETRY}
      timelineComments={timelineComments}
    />
  );
}

const ON_RETRY = vi.fn();

describe("Sessions tab group toggle with the comments rail's state above it", () => {
  it("settles after a group is picked instead of re-reporting every render", async () => {
    const user = userEvent.setup();
    const onReport = vi.fn();
    render(
      <AppCoreStoryProviders>
        <Host onReport={onReport} />
      </AppCoreStoryProviders>
    );
    onReport.mockClear();

    await user.click(
      screen.getByRole("radio", {
        name: new RegExp(DOCUMENT_SESSION_GROUP_LABELS.related.split(" ")[0]),
      })
    );

    expect(onReport.mock.calls.length).toBeGreaterThan(0);
    expect(onReport.mock.calls.length).toBeLessThan(5);
  });
});
