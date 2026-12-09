import type { AgentSessionDetail } from "@repo/api/src/types/agent-session";
import { SESSION_STATUS } from "@repo/api/src/types/session-status";
import { artifactStatusLabel } from "@repo/app/shared/components/artifact-status/artifact-status-presentation";
import { sessionStatusView } from "@repo/app/shared/lib/artifact-status-adapter";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import { AppCoreStoryProviders } from "../../../../shared/storybook/decorators";
import { agentSessionToSessionTableRow } from "../../../lib/session-table-row";
import { SessionStatusBadge } from "../../session-status-badges";
import { createAgentSessionListItemFixture } from "../../sessions/session-list-fixtures";
import {
  populatedAgentSessionDetailFixture,
  UNRECOGNIZED_AGENT_SESSION_STATUS,
  unknownStateAgentSessionDetailFixture,
} from "../agent-session-detail-fixtures";
import { AgentSessionShellView } from "../agent-session-shell-view";

const WHITESPACE_RUN = /\s+/g;

function normalize(text: string | null | undefined): string {
  return (text ?? "").replace(WHITESPACE_RUN, " ").trim();
}

async function renderDetailStatusRowName(
  session: AgentSessionDetail
): Promise<string> {
  render(
    <AppCoreStoryProviders>
      <AgentSessionShellView
        backHref="/sessions"
        isLoading={false}
        session={session}
      />
    </AppCoreStoryProviders>
  );
  await userEvent.click(screen.getByRole("tab", { name: "Details" }));
  const row = screen.getByRole("group", { name: "Status" });
  const value = row.querySelector('[data-slot="badge"]');
  return normalize(value?.textContent);
}

describe("unknown session-status copy parity, list vs detail (ISS-4654)", () => {
  it("gives the detail Status row the same plain name the list pill folds an unparsable status to", async () => {
    const detailName = await renderDetailStatusRowName(
      unknownStateAgentSessionDetailFixture
    );

    expect(
      screen
        .getByRole("group", { name: "Status" })
        .querySelector('[data-slot="badge"]')
    ).toBeVisible();
    const listRow = agentSessionToSessionTableRow(
      createAgentSessionListItemFixture({
        status: UNRECOGNIZED_AGENT_SESSION_STATUS,
      }),
      "owner/repo"
    );
    expect(listRow.status).toBe(SESSION_STATUS.ACTIVE);
    const { container } = render(
      <SessionStatusBadge artifactId={listRow.id} status={listRow.status} />
    );
    const listName = normalize(container.textContent);

    expect(listName).toContain(SESSION_ACTIVE_LABEL);
    expect(detailName).toBe(listName);
  });

  it("leaves a recognized state's Status row plain, with no borrowed disclosure", async () => {
    const detailName = await renderDetailStatusRowName(
      populatedAgentSessionDetailFixture
    );

    expect(detailName).toContain(SESSION_INACTIVE_LABEL);
  });
});

const SESSION_ACTIVE_LABEL = artifactStatusLabel(
  sessionStatusView("status-label", SESSION_STATUS.ACTIVE)
);
const SESSION_INACTIVE_LABEL = artifactStatusLabel(
  sessionStatusView("status-label", SESSION_STATUS.INACTIVE)
);
