import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { ListSurfaceCapabilities } from "../../../../shared/components/list-surface/list-surface-capabilities";
import { AGENTS_LIST_SURFACE_V2_SCROLL_TEST_ID } from "../agents-list-surface-v2";
import {
  TestAgentsList,
  testDataSource,
  Wrapper,
} from "./agents-list-test-harness";

const declared = vi.hoisted(
  (): { capabilities?: ListSurfaceCapabilities } => ({})
);

vi.mock("../../../../shared/components/list-surface/list-surface", () => ({
  ListSurface: ({
    capabilities,
  }: {
    capabilities: ListSurfaceCapabilities;
  }) => {
    declared.capabilities = capabilities;
    return <div data-testid={LIST_SURFACE_PROBE} />;
  },
}));

describe("Agents list on ListSurface", () => {
  it("declares its toolbar, summary, table and scroll region to ListSurface", () => {
    render(
      <Wrapper dataSource={testDataSource()}>
        <TestAgentsList />
      </Wrapper>
    );

    expect(screen.getByTestId(LIST_SURFACE_PROBE)).toBeInTheDocument();
    expect(declared.capabilities?.toolbar).toBeTypeOf("function");
    expect(declared.capabilities?.table).toBeTypeOf("function");
    expect(declared.capabilities?.summary).toBeDefined();
    expect(declared.capabilities?.scroll?.testId).toBe(
      AGENTS_LIST_SURFACE_V2_SCROLL_TEST_ID
    );
  });
});

const LIST_SURFACE_PROBE = "list-surface-probe";
