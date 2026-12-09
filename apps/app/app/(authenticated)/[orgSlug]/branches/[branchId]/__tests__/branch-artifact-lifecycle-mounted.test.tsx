import "../../../../../../../../packages/typescript-config/vitest-jsdom-setup";
import type { BranchesDataSource } from "@repo/app/branches/data-source/branches-data-source";
import { BranchesDataSourceProvider } from "@repo/app/branches/data-source/provider";
import { AppCoreStoryProviders } from "@repo/app/shared/storybook/decorators";
import {
  completeSessionsTrace,
  sessionsPanelDetail,
} from "@repo/app/test/fixtures/sessions-timeline/panel-fixtures";
import { render, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import { describe, expect, it, vi } from "vitest";
import BranchDetailRoutePage from "../page";

const ORG_SLUG = "acme";
const CARD_LABELS = [
  /^(Spend so far|Potentially wasted|Completed cost \(est\.\))$/,
  /^Tokens$/,
  /^(Branch age|Lead time)$/,
  /^Last activity$/,
];

vi.mock("@/hooks/use-org-slug", () => ({ useOrgSlug: () => ORG_SLUG }));
vi.mock("next/navigation", () => {
  const router = {
    back: vi.fn(),
    forward: vi.fn(),
    push: vi.fn(),
    refresh: vi.fn(),
    replace: vi.fn(),
  };
  return {
    useParams: () => ({ branchId: "sessions-panel-branch", orgSlug: "acme" }),
    usePathname: () => "/acme/branches/sessions-panel-branch",
    useRouter: () => router,
    useSearchParams: () => new URLSearchParams(),
  };
});
vi.mock("@/app/(authenticated)/components/header", () => ({
  Header: ({ children }: { children?: ReactNode }) => <div>{children}</div>,
}));

const fixtureBranchesSource: BranchesDataSource = {
  scope: "branch-artifact-lifecycle-mounted",
  analytics: () => Promise.reject(new Error("analytics unused")),
  comments: () => Promise.reject(new Error("comments unused")),
  detail: () => Promise.resolve(sessionsPanelDetail),
  list: () => Promise.reject(new Error("list unused")),
  trace: () => Promise.resolve(completeSessionsTrace),
  usage: () => Promise.reject(new Error("usage unused")),
};

describe("web Branch Artifact tab lifecycle layout (ISS-14926)", () => {
  it("AC-8, AC-10: the route page renders the lifecycle header and the four cards in order by default", async () => {
    render(
      <AppCoreStoryProviders>
        <BranchesDataSourceProvider dataSource={fixtureBranchesSource}>
          <BranchDetailRoutePage />
        </BranchesDataSourceProvider>
      </AppCoreStoryProviders>
    );

    expect(
      await screen.findByRole("region", { name: "Branch state" })
    ).toBeInTheDocument();
    const labels = CARD_LABELS.map((label) => screen.getByText(label));
    for (const [index, label] of labels.entries()) {
      const next = labels[index + 1];
      if (next) {
        expect(label.compareDocumentPosition(next)).toBe(
          Node.DOCUMENT_POSITION_FOLLOWING
        );
      }
    }
  });
});
