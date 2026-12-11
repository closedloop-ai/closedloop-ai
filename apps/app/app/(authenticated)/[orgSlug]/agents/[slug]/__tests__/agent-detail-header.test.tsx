import { AGENT_BREADCRUMB_HONESTY_PARITY } from "@repo/app/agents/lib/agent-breadcrumb-honesty-parity";
import { render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AgentDetailHeader } from "../agent-detail-header";

const { detailMock, headerMock } = vi.hoisted(() => ({
  detailMock: vi.fn(),
  headerMock: vi.fn(),
}));

vi.mock("@repo/app/agents/hooks/use-agent-component-detail", () => ({
  useAgentComponentDetail: detailMock,
}));

vi.mock("@/app/(authenticated)/components/header", () => ({
  Header: headerMock,
}));

const ROOT_LAYOUT_TITLE = "Closedloop.ai";
const PARITY = AGENT_BREADCRUMB_HONESTY_PARITY;
const HASH_SLUG = PARITY.hashSlug;
const DIGEST = HASH_SLUG.slice(HASH_SLUG.indexOf("::") + 2);

const lastCrumbs = (): { label: string; href?: string }[] => {
  const [props] = headerMock.mock.calls.at(-1) as [
    { breadcrumbs: { label: string; href?: string }[] },
  ];
  return props.breadcrumbs;
};

describe("ISS-5518: agent detail identity", () => {
  beforeEach(() => {
    document.title = ROOT_LAYOUT_TITLE;
    headerMock.mockReset();
    headerMock.mockImplementation(() => null);
    detailMock.mockReset();
    detailMock.mockReturnValue({ data: { name: PARITY.componentName } });
  });

  afterEach(() => {
    document.title = ROOT_LAYOUT_TITLE;
  });

  it("names the component in the last crumb instead of the literal 'Agent'", () => {
    render(<AgentDetailHeader orgSlug="acme" slug={HASH_SLUG} />);

    expect(lastCrumbs().at(-1)?.label).toBe(PARITY.flagOn.web);
  });

  it("reads the detail under the same slug the body fetches", () => {
    render(<AgentDetailHeader orgSlug="acme" slug={HASH_SLUG} />);

    expect(detailMock).toHaveBeenCalledWith(HASH_SLUG);
  });

  it("never renders the 64-hex digest in any crumb", () => {
    render(<AgentDetailHeader orgSlug="acme" slug={HASH_SLUG} />);

    expect(lastCrumbs().some((crumb) => crumb.label.includes(DIGEST))).toBe(
      false
    );
  });

  it("names the browser tab after the component", () => {
    render(<AgentDetailHeader orgSlug="acme" slug={HASH_SLUG} />);

    expect(document.title).toBe("RTK Optimizer | Closedloop.ai");
  });

  it("says only the honest generic while the record is unresolved", () => {
    detailMock.mockReturnValue({ data: undefined });

    render(<AgentDetailHeader orgSlug="acme" slug={HASH_SLUG} />);

    expect(lastCrumbs().at(-1)?.label).toBe("Agent");
    expect(document.title).toBe("Agent | Closedloop.ai");
  });

  it("keeps the Agentic Components crumb pointing at the org-scoped list", () => {
    render(<AgentDetailHeader orgSlug="acme" slug={HASH_SLUG} />);

    expect(lastCrumbs()[0]).toEqual({
      href: "/acme/agents",
      label: "Agentic Components",
    });
  });

  it("decodes a percent-encoded slug rather than leaking its escapes", () => {
    detailMock.mockReturnValue({ data: undefined });

    render(
      <AgentDetailHeader
        orgSlug="acme"
        slug="command%3A%3A%2F%2Fcl-ci-babysit"
      />
    );

    const crumbs = lastCrumbs();
    expect(crumbs.at(-1)?.label).toBe("//cl-ci-babysit");
    expect(crumbs.some((crumb) => crumb.label.includes("%3A"))).toBe(false);
    expect(crumbs.some((crumb) => crumb.label.includes("::"))).toBe(false);
  });
});
