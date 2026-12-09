import { render, screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import {
  AGENTS_LIST_LOADING_COPY,
  AGENTS_LIST_READ_ERROR_DESCRIPTION,
  AGENTS_LIST_READ_ERROR_TITLE,
} from "../../../lib/agents-list-state-copy";
import {
  TestAgentsList,
  testDataSource,
  Wrapper,
} from "./agents-list-test-harness";

const TEST_TIMEOUT_MS = 60_000;
const NEVER_SETTLES = () => new Promise<never>(() => undefined);

describe("Agents list states on the shared treatments", () => {
  it(
    "announces an unsettled read through the shared loading status",
    () => {
      render(
        <Wrapper
          dataSource={{
            detail: NEVER_SETTLES,
            honorsDateWindow: false,
            list: NEVER_SETTLES,
            scope: "test",
          }}
        >
          <TestAgentsList />
        </Wrapper>
      );

      const statuses = screen.getAllByRole("status");
      expect(
        statuses.some(
          (status) =>
            status.textContent === AGENTS_LIST_LOADING_COPY.loadingLabel
        )
      ).toBe(true);
    },
    TEST_TIMEOUT_MS
  );

  it(
    "names a failed read in the shared alert, title and description apart",
    async () => {
      render(
        <Wrapper
          dataSource={{
            detail: () => Promise.reject(new Error("detail unused")),
            honorsDateWindow: false,
            list: () => Promise.reject(new Error("inventory read rejected")),
            scope: "test",
          }}
        >
          <TestAgentsList />
        </Wrapper>
      );

      const alert = await screen.findByRole("alert");
      expect(
        within(alert).getByText(AGENTS_LIST_READ_ERROR_TITLE)
      ).toBeInTheDocument();
      expect(
        within(alert).getByText(AGENTS_LIST_READ_ERROR_DESCRIPTION)
      ).toBeInTheDocument();
    },
    TEST_TIMEOUT_MS
  );

  it(
    "draws an empty inventory in the design-system empty state",
    async () => {
      const { container } = render(
        <Wrapper dataSource={testDataSource([])}>
          <TestAgentsList />
        </Wrapper>
      );

      await screen.findByText(RE_EMPTY_SENTENCE);
      expect(
        container.querySelector('[data-slot="empty-state"]')
      ).toHaveTextContent(RE_EMPTY_SENTENCE);
    },
    TEST_TIMEOUT_MS
  );
});

const RE_EMPTY_SENTENCE = /^No /;
