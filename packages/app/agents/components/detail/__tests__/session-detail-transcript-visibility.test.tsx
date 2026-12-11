import { render } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { AppCoreStoryProviders } from "../../../../shared/storybook/decorators";
import { populatedAgentSessionDetailFixture } from "../agent-session-detail-fixtures";
import { AgentSessionShellView } from "../agent-session-shell-view";
import { SESSION_TIMELINE_HEADING_ID } from "../session-timeline-header";

describe("session detail transcript visibility (FEA-4025)", () => {
  it("pins only the timeline and keeps the transcript outside that small block", () => {
    const { container } = render(
      <AppCoreStoryProviders>
        <AgentSessionShellView
          backHref="/sessions"
          isLoading={false}
          session={populatedAgentSessionDetailFixture}
        />
      </AppCoreStoryProviders>
    );

    const scroll = container.querySelector<HTMLElement>(".sd3-scroll");
    const stickyHead = container.querySelector<HTMLElement>(
      ".sd3-stickyhead.is-sticky"
    );
    const trace = container.querySelector<HTMLElement>(".sd3-trace");

    expect(scroll, "scroll container present").not.toBeNull();
    expect(stickyHead, "pinned metadata header present").not.toBeNull();
    expect(trace, "Session Trace region present").not.toBeNull();

    expect(
      Array.from(stickyHead?.children ?? [], (row) => row.className)
    ).toEqual(["sd3-bars2-wrap", "sd3-act-axis"]);
    expect(stickyHead?.querySelector(".sd3-drail")).not.toBeNull();
    expect(
      stickyHead?.querySelector(`#${SESSION_TIMELINE_HEADING_ID}`),
      "the timeline heading must not ride pinned"
    ).toBeNull();
    expect(
      stickyHead?.querySelector("h1"),
      "the session title must not ride pinned"
    ).toBeNull();

    expect(
      stickyHead?.querySelector(".sd3-props"),
      "Properties must not ride pinned"
    ).toBeNull();

    expect(container.querySelector(".sd3-props")).toBeNull();
    expect(scroll?.contains(stickyHead as Node)).toBe(true);
    expect(scroll?.contains(trace as Node)).toBe(true);

    expect(stickyHead?.contains(trace as Node)).toBe(false);
    const position = stickyHead?.compareDocumentPosition(trace as Node) ?? 0;
    expect(position).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
  });
});
