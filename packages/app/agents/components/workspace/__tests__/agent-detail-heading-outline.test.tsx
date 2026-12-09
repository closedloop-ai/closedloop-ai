import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";
import { describe, expect, it } from "vitest";
import { AppCoreStoryProviders } from "../../../../shared/storybook/decorators";
import type { AgentComponentsDataSource } from "../../../data-source/agent-components-data-source";
import { AgentComponentsDataSourceProvider } from "../../../data-source/provider";
import { agentDetailSource, makeDetail } from "../agent-component-fixtures";
import { AgentDetail } from "../agent-detail";

describe("AgentDetail heading outline", () => {
  it("renders a single h1 named for the component, with its sections one level under it", async () => {
    const detail = makeDetail();
    render(
      <Wrapper dataSource={agentDetailSource(detail)}>
        <AgentDetail backHref="/acme/agents" slug={detail.id} />
      </Wrapper>
    );
    await screen.findByRole("heading", { level: 1, name: detail.name });

    expect(await readOutline()).toEqual([
      { level: 1, name: detail.name },
      { level: 2, name: "Definition" },
      { level: 2, name: "Usage over time" },
      { level: 2, name: "Invocations" },
    ]);
  });

  it("never skips a heading level", async () => {
    const detail = makeDetail();
    render(
      <Wrapper dataSource={agentDetailSource(detail)}>
        <AgentDetail backHref="/acme/agents" slug={detail.id} />
      </Wrapper>
    );
    await screen.findByRole("heading", { level: 1, name: detail.name });

    const levels = (await readOutline()).map((heading) => heading.level);
    expect(levels[0]).toBe(1);
    for (const [index, level] of levels.slice(1).entries()) {
      expect(level - levels[index]).toBeLessThanOrEqual(1);
    }
  });

  it.each(["Details", "Sessions"])(
    "keeps the component-name h1 on the %s tab",
    async (tab) => {
      const detail = makeDetail();
      render(
        <Wrapper dataSource={agentDetailSource(detail)}>
          <AgentDetail backHref="/acme/agents" slug={detail.id} />
        </Wrapper>
      );
      await screen.findByRole("heading", { level: 1, name: detail.name });

      const sections = within(
        screen.getByRole("tablist", { name: "Artifact detail sections" })
      );
      await userEvent.click(sections.getByRole("tab", { name: tab }));
      expect(
        await sections.findByRole("tab", { name: tab, selected: true })
      ).toBeTruthy();
      expect(
        screen.queryByRole("heading", { level: 2, name: "Definition" })
      ).toBeNull();

      expect(
        screen.getAllByRole("heading", { level: 1 }).map((h) => h.textContent)
      ).toEqual([detail.name]);
    }
  );
});

async function readOutline(): Promise<
  { level: number; name: string | null }[]
> {
  const headings = await screen.findAllByRole("heading");
  return headings.map((heading) => ({
    level: Number(
      heading.getAttribute("aria-level") ?? heading.tagName.slice(1)
    ),
    name: heading.textContent,
  }));
}

function Wrapper({
  children,
  dataSource,
}: {
  children: ReactNode;
  dataSource: AgentComponentsDataSource;
}) {
  return (
    <AppCoreStoryProviders>
      <AgentComponentsDataSourceProvider dataSource={dataSource}>
        {children}
      </AgentComponentsDataSourceProvider>
    </AppCoreStoryProviders>
  );
}
