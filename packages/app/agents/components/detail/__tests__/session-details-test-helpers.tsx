import type { AgentSessionDetail } from "@repo/api/src/types/agent-session";
import { foldToDisplayedSessionStatus } from "@repo/api/src/types/session-status";
import { AppCoreStoryProviders } from "@repo/app/shared/storybook/decorators";
import { type RenderResult, render, screen } from "@testing-library/react";
import {
  SessionShellDetails,
  type SessionShellDetailsProps,
} from "../session-shell-details";

export function renderCanonicalSessionDetails(
  session: AgentSessionDetail,
  enabledFlags: string[] = [],
  hosts: Partial<
    Omit<SessionShellDetailsProps, "session" | "displayedStatus">
  > = {}
): RenderResult {
  return render(
    <AppCoreStoryProviders enabledFlags={enabledFlags}>
      <SessionShellDetails
        {...hosts}
        displayedStatus={foldToDisplayedSessionStatus(session.status)}
        session={session}
      />
    </AppCoreStoryProviders>
  );
}

export function sessionDetailsRow(label: string): HTMLElement {
  return screen.getByRole("group", { name: label });
}

export function sessionDetailsValue(label: string): HTMLElement {
  const row = sessionDetailsRow(label);
  let value = row.lastElementChild;
  if (row.hasAttribute("aria-describedby")) {
    value = value?.firstElementChild ?? null;
  }
  if (!(value instanceof HTMLElement)) {
    throw new Error(`Missing Details value for ${label}`);
  }
  return value;
}
