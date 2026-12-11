import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { createAgentSessionDetailFixture } from "../agent-session-detail-fixtures";
import { AgentSessionShellView } from "../agent-session-shell-view";
import { withProviders } from "./agent-session-detail-view.test-helpers";

describe("ISS-12539: AgentSessionShellView titleActions", () => {
  it("renders the actions in the session's title row", () => {
    render(
      withProviders(
        <AgentSessionShellView
          backHref="/sessions"
          isLoading={false}
          session={createAgentSessionDetailFixture()}
          titleActions={<button type="button">fixture-title-action</button>}
        />
      )
    );
    const action = screen.getByRole("button", {
      name: "fixture-title-action",
    });
    const titleRow = screen
      .getByRole("heading", { level: 1 })
      .closest("header");
    expect(titleRow).not.toBeNull();
    expect(titleRow).toContainElement(action);
  });

  it("renders nothing extra when a host passes no actions", () => {
    render(
      withProviders(
        <AgentSessionShellView
          backHref="/sessions"
          isLoading={false}
          session={createAgentSessionDetailFixture()}
        />
      )
    );
    const titleRow = screen
      .getByRole("heading", { level: 1 })
      .closest("header");
    expect(titleRow?.querySelector(".ml-auto")).toBeNull();
  });
});
