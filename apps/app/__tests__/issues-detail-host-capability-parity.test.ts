import {
  ISSUE_DETAIL_PARITY_CASES,
  ISSUE_DETAIL_PARITY_DOCUMENT,
  ISSUE_DETAIL_PARITY_PROJECT_TRAIL,
  ISSUE_DETAIL_PARITY_TITLE,
} from "@repo/app/issues/lib/__tests__/issue-detail-breadcrumb-parity-fixture";
import { DocumentDetailSection } from "@repo/app/issues/lib/issues-v2-navigation";
import { createMemoryNavigation } from "@repo/navigation/memory-adapter";
import { render, screen, within } from "@testing-library/react";
import { createElement } from "react";
import { describe, expect, it, vi } from "vitest";
import { IssueDetailParityHost } from "./support/issue-detail-parity-host";

vi.mock("next/navigation", () => ({
  useParams: () => ({ orgSlug: "acme" }),
  usePathname: () => "/acme/documents/ISS-12",
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), back: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
}));

describe("Issue detail web breadcrumb host contract (ISS-13436)", () => {
  it.each(ISSUE_DETAIL_PARITY_CASES)(
    "keeps the project path and navigation targets under $label",
    ({ label, section, rootPath }) => {
      const navigation = createMemoryNavigation({ orgSlug: "acme" });
      render(
        createElement(IssueDetailParityHost, {
          navigationAdapter: navigation.adapter,
          document: ISSUE_DETAIL_PARITY_DOCUMENT,
          ...(section === DocumentDetailSection.Issues
            ? { breadcrumbRoot: { label, href: `/acme${rootPath}` } }
            : {}),
        })
      );

      const trail = screen.getByRole("navigation", { name: "breadcrumb" });
      const webLinks = within(trail)
        .getAllByRole("link")
        .map((link) => ({
          label: link.textContent?.trim(),
          href: link.getAttribute("href"),
        }));
      const currentPage = within(trail).getByText(ISSUE_DETAIL_PARITY_TITLE, {
        selector: '[aria-current="page"]',
      });
      const expectedLinks = [
        { label, href: rootPath },
        ...ISSUE_DETAIL_PARITY_PROJECT_TRAIL,
      ];
      const expected = [...expectedLinks, { label: ISSUE_DETAIL_PARITY_TITLE }];

      expect(webLinks).toEqual(
        expectedLinks.map(({ label, href }) => ({
          label,
          href: `/acme${href}`,
        }))
      );
      expect([
        ...webLinks.map(({ label, href }) => ({
          label,
          href: href?.slice("/acme".length),
        })),
        { label: currentPage.textContent },
      ]).toEqual(expected);
    }
  );
});
