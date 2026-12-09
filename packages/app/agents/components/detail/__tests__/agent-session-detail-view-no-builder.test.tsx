import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { createAgentSessionDetailFixture } from "../agent-session-detail-fixtures";
import { AgentSessionShellView } from "../agent-session-shell-view";
import { buildSessionDetailContent } from "../detail-content";
import { withProviders } from "./agent-session-detail-view.test-helpers";

vi.mock("../detail-content", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../detail-content")>();
  return {
    ...actual,
    buildSessionDetailContent: vi.fn(actual.buildSessionDetailContent),
  };
});

describe("ISS-5072: session detail never builds the discarded view-model", () => {
  it("does not call buildSessionDetailContent during render or refetch", () => {
    const spy = vi.mocked(buildSessionDetailContent);
    const view = render(
      withProviders(
        <AgentSessionShellView
          backHref="/sessions"
          isLoading={false}
          session={createAgentSessionDetailFixture()}
        />
      )
    );

    view.rerender(
      withProviders(
        <AgentSessionShellView
          backHref="/sessions"
          isLoading={false}
          session={createAgentSessionDetailFixture()}
        />
      )
    );

    expect(
      screen.getByRole("heading", { name: "Session Trace" })
    ).toBeInTheDocument();
    expect(spy).not.toHaveBeenCalled();
  });
});
