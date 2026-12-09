import { ShareAudience } from "@repo/app/shared/lib/share-audience";
import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { withProviders } from "../../detail/__tests__/agent-session-detail-view.test-helpers";
import { createAgentSessionDetailFixture } from "../../detail/agent-session-detail-fixtures";
import { AgentSessionShellView } from "../../detail/agent-session-shell-view";
import {
  resolveSessionShareAudienceState,
  SessionShareAudienceIndicator,
  type SessionShareAudienceIndicatorCopy,
  SessionShareAudienceState,
} from "../session-share-audience-indicator";

const COPY: SessionShareAudienceIndicatorCopy = {
  label: "audience label",
  audienceLabel: {
    [SessionShareAudienceState.OnlyMe]: "only-me name",
    [SessionShareAudienceState.Organization]: "organization name",
    [SessionShareAudienceState.Unknown]: "unknown name",
  },
};

function indicator() {
  return screen.getByTestId("session-share-audience");
}

describe("resolveSessionShareAudienceState (ISS-12536 AC-002)", () => {
  it.each(Object.values(ShareAudience))("keeps a reported %s", (audience) => {
    expect(resolveSessionShareAudienceState(audience)).toBe(audience);
  });

  it.each([undefined, null, "", "team"])(
    "renders %p as unknown, never a guessed audience",
    (audience) => {
      expect(resolveSessionShareAudienceState(audience)).toBe(
        SessionShareAudienceState.Unknown
      );
    }
  );
});

describe("SessionShareAudienceIndicator (ISS-12536)", () => {
  it.each([
    [SessionShareAudienceState.OnlyMe, "only-me name"],
    [SessionShareAudienceState.Organization, "organization name"],
  ] as const)(
    "shows the %s audience by its host-supplied name (AC-001)",
    (audience, name) => {
      render(<SessionShareAudienceIndicator audience={audience} copy={COPY} />);
      expect(indicator()).toHaveAttribute("data-audience", audience);
      expect(indicator()).toHaveTextContent("audience label");
      expect(indicator()).toHaveTextContent(name);
    }
  );

  it("states an unknown audience explicitly, not as either audience (AC-002)", () => {
    render(
      <SessionShareAudienceIndicator
        audience={resolveSessionShareAudienceState(undefined)}
        copy={COPY}
      />
    );
    expect(indicator()).toHaveAttribute(
      "data-audience",
      SessionShareAudienceState.Unknown
    );
    expect(indicator()).toHaveTextContent("unknown name");
    expect(indicator()).not.toHaveTextContent("only-me name");
    expect(indicator()).not.toHaveTextContent("organization name");
  });

  it("shows on session detail through titleActions (AC-001)", () => {
    render(
      withProviders(
        <AgentSessionShellView
          backHref="/sessions"
          isLoading={false}
          session={createAgentSessionDetailFixture()}
          titleActions={
            <SessionShareAudienceIndicator
              audience={SessionShareAudienceState.Organization}
              copy={COPY}
            />
          }
        />
      )
    );
    expect(
      screen.getByRole("heading", { level: 1 }).closest("header")
    ).toContainElement(indicator());
    expect(indicator()).toHaveTextContent("organization name");
  });
});
