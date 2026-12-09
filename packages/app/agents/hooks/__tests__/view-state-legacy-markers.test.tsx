import {
  AgentComponentSortDir,
  AgentComponentSortKey,
} from "@repo/api/src/types/agent-component";
import { renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { ViewStateAxis } from "../../../shared/lib/view-state-axes";
import {
  AGENTS_SAVED_VIEW_VERSION,
  USAGE_AGENTS_DEFAULT_SORT,
} from "../../lib/agents-saved-view-migration";
import { SessionSortDir } from "../../lib/session-sort-group";
import {
  SESSIONS_SAVED_VIEW_HIDDEN_VERSION,
  SESSIONS_SAVED_VIEW_VERSION,
} from "../../lib/sessions-saved-view-migration";
import { useAgentComponentsViewState } from "../use-agent-components-view-state";
import { useSessionsViewState } from "../use-sessions-view-state";

const FUTURE_ORDER_VERSION = SESSIONS_SAVED_VIEW_VERSION + 1;

afterEach(() => {
  localStorage.clear();
});

describe("ISS-14571 the Sessions legacy version markers", () => {
  it("honours markers stored without an envelope and carries them back", () => {
    const persisted = roundTripSessions("sessions:legacy-only", {
      hiddenColumns: ["pr"],
      hiddenColumnsVersion: SESSIONS_SAVED_VIEW_HIDDEN_VERSION,
      savedViewVersion: FUTURE_ORDER_VERSION,
    });

    expect(persisted.viewStateVersions).toEqual({
      [ViewStateAxis.ColumnOrder]: FUTURE_ORDER_VERSION,
      [ViewStateAxis.HiddenColumns]: SESSIONS_SAVED_VIEW_HIDDEN_VERSION,
    });
    expect(persisted.hiddenColumns).toEqual(["pr"]);
    expect(persisted.hiddenColumnsVersion).toBe(
      SESSIONS_SAVED_VIEW_HIDDEN_VERSION
    );
    expect(persisted.savedViewVersion).toBe(FUTURE_ORDER_VERSION);
  });

  it("lets the envelope outrank a stale marker on its axis", () => {
    const persisted = roundTripSessions("sessions:envelope-wins", {
      hiddenColumns: ["pr"],
      hiddenColumnsVersion: 0,
      savedViewVersion: FUTURE_ORDER_VERSION,
      viewStateVersions: {
        [ViewStateAxis.HiddenColumns]: SESSIONS_SAVED_VIEW_HIDDEN_VERSION,
      },
    });

    expect(persisted.viewStateVersions).toEqual({
      [ViewStateAxis.ColumnOrder]: FUTURE_ORDER_VERSION,
      [ViewStateAxis.HiddenColumns]: SESSIONS_SAVED_VIEW_HIDDEN_VERSION,
    });
    expect(persisted.hiddenColumns).toEqual(["pr"]);
  });

  it("reads a malformed marker as never migrated and never stamps it", () => {
    const persisted = roundTripSessions("sessions:malformed", {
      hiddenColumns: ["pr"],
      hiddenColumnsVersion: -1,
      savedViewVersion: FUTURE_ORDER_VERSION,
    });

    expect(persisted.viewStateVersions).toEqual({
      [ViewStateAxis.ColumnOrder]: FUTURE_ORDER_VERSION,
      [ViewStateAxis.HiddenColumns]: SESSIONS_SAVED_VIEW_HIDDEN_VERSION,
    });
    expect(persisted.hiddenColumns).toEqual(
      expect.arrayContaining(["pr", "merge", "updated"])
    );
    expect(persisted.hiddenColumnsVersion).toBe(-1);
  });
});

describe("ISS-14571 the Agent Components legacy sort marker", () => {
  const CHOSEN_SORT = {
    sortDir: AgentComponentSortDir.Asc,
    sortKey: AgentComponentSortKey.Name,
  };

  it("honours a marker stored without an envelope and carries it back", () => {
    const persisted = roundTripAgents("agents:legacy-only", {
      savedViewVersion: AGENTS_SAVED_VIEW_VERSION,
    });

    expect(persisted).toMatchObject(CHOSEN_SORT);
    expect(persisted.viewStateVersions).toEqual({
      [ViewStateAxis.Sort]: AGENTS_SAVED_VIEW_VERSION,
    });
    expect(persisted.savedViewVersion).toBe(AGENTS_SAVED_VIEW_VERSION);
  });

  it("lets the envelope outrank a stale marker", () => {
    const envelope = roundTripAgents("agents:envelope-wins", {
      savedViewVersion: 0,
      viewStateVersions: { [ViewStateAxis.Sort]: AGENTS_SAVED_VIEW_VERSION },
    });
    const legacyOnly = roundTripAgents("agents:legacy-beside", {
      savedViewVersion: AGENTS_SAVED_VIEW_VERSION,
    });

    expect(envelope).toMatchObject(CHOSEN_SORT);
    expect(legacyOnly).toMatchObject(CHOSEN_SORT);
  });

  it("reads a malformed marker as never migrated and never stamps it", () => {
    const malformed = roundTripAgents("agents:malformed", {
      savedViewVersion: "one",
    });
    const legacyOnly = roundTripAgents("agents:legacy-beside", {
      savedViewVersion: AGENTS_SAVED_VIEW_VERSION,
    });

    expect(malformed).toMatchObject(USAGE_AGENTS_DEFAULT_SORT);
    expect(malformed.viewStateVersions).toEqual({
      [ViewStateAxis.Sort]: AGENTS_SAVED_VIEW_VERSION,
    });
    expect(malformed.savedViewVersion).toBe("one");
    expect(legacyOnly).toMatchObject(CHOSEN_SORT);
  });
});

function roundTripSessions(
  persistKey: string,
  stored: Record<string, unknown>
): Record<string, unknown> {
  const key = `sessions:saved-view:${persistKey}`;
  localStorage.setItem(
    key,
    JSON.stringify({
      columnOrder: [],
      sortDir: SessionSortDir.Desc,
      sortKey: null,
      ...stored,
    })
  );
  renderHook(() => useSessionsViewState(persistKey)).unmount();
  return JSON.parse(localStorage.getItem(key) ?? "{}");
}

function roundTripAgents(
  persistKey: string,
  stored: Record<string, unknown>
): Record<string, unknown> {
  const key = `agents:saved-view:${persistKey}`;
  localStorage.setItem(
    key,
    JSON.stringify({
      hiddenColumns: [],
      sortDir: AgentComponentSortDir.Asc,
      sortKey: AgentComponentSortKey.Name,
      ...stored,
    })
  );
  renderHook(() => useAgentComponentsViewState(persistKey)).unmount();
  return JSON.parse(localStorage.getItem(key) ?? "{}");
}
