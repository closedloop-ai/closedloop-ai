import { AgentComponentKind } from "@repo/api/src/types/agent-component";
import { AGENT_COMPONENT_AUTHORS_LABEL } from "@repo/app/agents/lib/agent-component-authors";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import {
  LIST_TOOLBAR_FILTER_LABEL,
  LIST_TOOLBAR_SEARCH_LABEL,
} from "../../../../shared/components/list-toolbar-copy";
import {
  chooseSortDirection,
  chooseSortField,
  openFilterFields,
  openSortPopover,
} from "../../../../shared/test-fixtures/toolbar-popover";
import { makeComponent } from "../agent-component-fixtures";
import { AGENTS_LEAD_COLUMN_LABEL } from "../agents-table-columns";
import {
  TestAgentsList,
  testDataSource,
  Wrapper,
} from "./agents-list-test-harness";

Element.prototype.hasPointerCapture ??= () => false;
Element.prototype.setPointerCapture ??= () => undefined;
Element.prototype.releasePointerCapture ??= () => undefined;
Element.prototype.scrollIntoView ??= () => undefined;

const ALICE_ROW = "Alice Agent";
const BOB_ROW = "Bob Agent";
const CAROL_ROW = "Carol Agent";

const ROWS = [
  makeComponent({
    collaborators: ["alice"],
    id: "uuid-alice",
    invocations: 10,
    kind: AgentComponentKind.Subagent,
    name: ALICE_ROW,
  }),
  makeComponent({
    collaborators: ["bob"],
    id: "uuid-bob",
    invocations: 20,
    kind: AgentComponentKind.Subagent,
    name: BOB_ROW,
  }),
  makeComponent({
    collaborators: ["carol"],
    id: "uuid-carol",
    invocations: 30,
    kind: AgentComponentKind.Subagent,
    name: CAROL_ROW,
  }),
];

const TEST_TIMEOUT_MS = 60_000;
const RE_SORTED_TRIGGER = /^Sorted by /;
const RE_GROUPED_TRIGGER = /^Groups: 1/;
const RE_ADD_SUBGROUP = /Add subgroup/;
const RE_ROW_NAME = /^(Alice|Bob|Carol) Agent$/;

function renderList() {
  return render(
    <Wrapper dataSource={testDataSource(ROWS)}>
      <TestAgentsList />
    </Wrapper>
  );
}

async function chooseAuthor(
  user: ReturnType<typeof userEvent.setup>,
  author: string
) {
  await openFilterFields(user, LIST_TOOLBAR_FILTER_LABEL);
  await user.hover(
    await screen.findByRole("menuitem", {
      name: new RegExp(`^${AGENT_COMPONENT_AUTHORS_LABEL}`),
    })
  );
  await user.click(
    await screen.findByRole("menuitem", { name: new RegExp(`^${author}`) })
  );
  await user.keyboard("{Escape}");
  await user.keyboard("{Escape}");
  await user.keyboard("{Escape}");
}

describe("Agents list on the shared toolbar", () => {
  it(
    "narrows the rows through the shared search box",
    async () => {
      const user = userEvent.setup();
      renderList();
      await screen.findAllByText(CAROL_ROW);

      await user.type(
        screen.getByRole("textbox", { name: LIST_TOOLBAR_SEARCH_LABEL }),
        "Bob"
      );

      await waitFor(() =>
        expect(screen.queryAllByText(CAROL_ROW)).toHaveLength(0)
      );
      expect(screen.getAllByText(BOB_ROW).length).toBeGreaterThan(0);
    },
    TEST_TIMEOUT_MS
  );

  it(
    "orders the rows from the shared Sort menu",
    async () => {
      const user = userEvent.setup();
      renderList();
      await screen.findAllByText(CAROL_ROW);
      expect(renderedOrder()).toEqual([CAROL_ROW, BOB_ROW, ALICE_ROW]);

      await openSortPopover(user, RE_SORTED_TRIGGER);
      await chooseSortField(user, 1, AGENTS_LEAD_COLUMN_LABEL);
      await user.keyboard("{Escape}");

      await waitFor(() =>
        expect(renderedOrder()).toEqual([ALICE_ROW, BOB_ROW, CAROL_ROW])
      );
    },
    TEST_TIMEOUT_MS
  );

  it(
    "offers Clear sort only once the sort leaves the default (operator ruling 2026-11-18)",
    async () => {
      const user = userEvent.setup();
      renderList();
      await screen.findAllByText(CAROL_ROW);
      expect(
        screen.getByRole("button", { name: RE_SORTED_TRIGGER })
      ).toBeInTheDocument();
      expect(screen.queryByRole("button", { name: CLEAR_SORT_LABEL })).toBe(
        null
      );

      await openSortPopover(user, RE_SORTED_TRIGGER);
      await chooseSortField(user, 1, AGENTS_LEAD_COLUMN_LABEL);
      await user.keyboard("{Escape}");
      await waitFor(() =>
        expect(renderedOrder()).toEqual([ALICE_ROW, BOB_ROW, CAROL_ROW])
      );

      await user.click(screen.getByRole("button", { name: CLEAR_SORT_LABEL }));
      await waitFor(() =>
        expect(renderedOrder()).toEqual([CAROL_ROW, BOB_ROW, ALICE_ROW])
      );
      expect(screen.queryByRole("button", { name: CLEAR_SORT_LABEL })).toBe(
        null
      );
    },
    TEST_TIMEOUT_MS
  );

  it(
    "flips the sort direction from the shared Sort menu, both ways",
    async () => {
      const user = userEvent.setup();
      renderList();
      await screen.findAllByText(CAROL_ROW);
      expect(renderedOrder()).toEqual([CAROL_ROW, BOB_ROW, ALICE_ROW]);

      await setAppliedSortDirection(user, "Ascending");
      await waitFor(() =>
        expect(renderedOrder()).toEqual([ALICE_ROW, BOB_ROW, CAROL_ROW])
      );

      await setAppliedSortDirection(user, "Descending");
      await waitFor(() =>
        expect(renderedOrder()).toEqual([CAROL_ROW, BOB_ROW, ALICE_ROW])
      );
    },
    TEST_TIMEOUT_MS
  );

  it(
    "groups by one dimension, with no subgroup or group order on offer",
    async () => {
      const user = userEvent.setup();
      renderList();
      await screen.findAllByText(CAROL_ROW);

      await user.click(screen.getByRole("button", { name: "Group" }));
      await user.click(
        await screen.findByRole("combobox", { name: "Primary grouping field" })
      );
      for (const label of ["Type", AGENT_COMPONENT_AUTHORS_LABEL, "Harness"]) {
        expect(screen.getByRole("option", { name: label })).toBeInTheDocument();
      }
      await user.click(screen.getByRole("option", { name: "Type" }));

      expect(
        await screen.findByRole("button", { name: RE_GROUPED_TRIGGER })
      ).toBeInTheDocument();
      expect(
        screen.queryByRole("button", { name: RE_ADD_SUBGROUP })
      ).toBeNull();
      expect(
        screen.queryByRole("combobox", { name: "Primary group order" })
      ).toBeNull();
    },
    TEST_TIMEOUT_MS
  );

  it(
    "names an applied facet in the active-filters row and clears every value at once",
    async () => {
      const user = userEvent.setup();
      renderList();
      await screen.findAllByText(CAROL_ROW);

      await chooseAuthor(user, "alice");
      await chooseAuthor(user, "bob");
      await waitFor(() =>
        expect(screen.queryAllByText(CAROL_ROW)).toHaveLength(0)
      );
      expect(screen.getAllByText(ALICE_ROW).length).toBeGreaterThan(0);
      expect(screen.getAllByText(BOB_ROW).length).toBeGreaterThan(0);

      await user.click(
        screen.getByRole("button", {
          name: new RegExp(`^Remove ${AGENT_COMPONENT_AUTHORS_LABEL}`),
        })
      );

      await waitFor(() =>
        expect(screen.getAllByText(CAROL_ROW).length).toBeGreaterThan(0)
      );
      expect(screen.getAllByText(BOB_ROW).length).toBeGreaterThan(0);
      expect(screen.getAllByText(ALICE_ROW).length).toBeGreaterThan(0);
    },
    TEST_TIMEOUT_MS
  );

  it(
    "keeps Reset view in the shared Options menu",
    async () => {
      const user = userEvent.setup();
      renderList();
      await screen.findAllByText(CAROL_ROW);

      await user.click(screen.getByRole("button", { name: "Options" }));

      expect(
        await screen.findByRole("menuitem", { name: "Reset view" })
      ).toBeInTheDocument();
    },
    TEST_TIMEOUT_MS
  );
});

function renderedOrder(): string[] {
  const names = screen
    .getAllByText(RE_ROW_NAME)
    .map((node) => node.textContent ?? "");
  return [...new Set(names)];
}

const CLEAR_SORT_LABEL = "Clear sort";

async function setAppliedSortDirection(
  user: ReturnType<typeof userEvent.setup>,
  direction: "Ascending" | "Descending"
) {
  await openSortPopover(user, RE_SORTED_TRIGGER);
  await chooseSortDirection(user, 1, direction);
  await user.keyboard("{Escape}");
}
