import { SEARCH_SURFACE_V2_TEST_ID } from "@repo/app/search/components/search-surface-v2";
import type { SearchSurfaceResult } from "@repo/app/search/lib/search-surface-model";
import type { BothHostRenderContract } from "@repo/app/shared/testing/both-host-render-contract";
import { foundOrAbsent } from "@repo/app/shared/testing/both-host-render-contract";
import { screen } from "@testing-library/react";
import { FileTextIcon } from "lucide-react";

export type SearchSurfaceBothHostFixture = {
  readonly results: readonly SearchSurfaceResult[];
};

export const CONTRACT_SEARCH_RESULTS: readonly SearchSurfaceResult[] = [
  {
    key: "contract-alpha",
    kindLabel: "Plan",
    title: "Both-host contract alpha",
    snippet: "the <b>alpha</b> match context",
    destination: "/plns/both-host-alpha",
    meta: "Updated 4 Sep 2026",
    icon: FileTextIcon,
  },
  {
    key: "contract-beta",
    kindLabel: "Session",
    title: "Both-host contract beta",
    snippet: "the <b>beta</b> match context",
    destination: "/sessions/both-host-beta",
    icon: FileTextIcon,
  },
];

export const CONTRACT_READY_READ = {
  hasRun: true,
  isLoading: false,
  isUnavailable: false,
  unavailableReason: null,
  resultCount: CONTRACT_SEARCH_RESULTS.length,
} as const;

async function destinationsInFixtureOrder({
  results,
}: SearchSurfaceBothHostFixture): Promise<string | undefined> {
  const surface = await foundOrAbsent(() =>
    screen.findByTestId(SEARCH_SURFACE_V2_TEST_ID)
  );
  if (surface === undefined) {
    return "the surface root is not on screen at all";
  }
  const rendered = [...surface.querySelectorAll("a[href]")].map(
    (anchor) => anchor.getAttribute("href") ?? ""
  );
  const expected = results.flatMap((result) =>
    result.destination === null ? [] : [result.destination]
  );
  if (rendered.length !== expected.length) {
    return `the surface rendered ${rendered.length} linked rows for ${expected.length} linkable results`;
  }
  for (const [index, destination] of expected.entries()) {
    const href = rendered[index] ?? "";
    if (!href.endsWith(destination)) {
      return `linked row ${index + 1} points at "${href}", which does not end in the fixture's destination "${destination}"`;
    }
  }
  return undefined;
}

async function everyResultNamedAndKinded({
  results,
}: SearchSurfaceBothHostFixture): Promise<string | undefined> {
  for (const result of results) {
    const title = await foundOrAbsent(() => screen.findByText(result.title));
    if (title === undefined) {
      return `no element names the result "${result.title}"`;
    }
    const row = title.closest("a[href]");
    if (row === null) {
      return `the title "${result.title}" is not inside a linked row`;
    }
    if (!(row.textContent ?? "").includes(result.kindLabel)) {
      return `the row for "${result.title}" does not carry its kind label "${result.kindLabel}"`;
    }
  }
  return undefined;
}

async function everySnippetHighlighted({
  results,
}: SearchSurfaceBothHostFixture): Promise<string | undefined> {
  for (const result of results) {
    const title = await foundOrAbsent(() => screen.findByText(result.title));
    if (title === undefined) {
      return `no element names the result "${result.title}"`;
    }
    const row = title.closest("a[href]");
    if (row === null) {
      return `the title "${result.title}" is not inside a linked row`;
    }
    if (row.querySelector("mark") === null) {
      return `the row for "${result.title}" renders no highlighted snippet run`;
    }
    if ((row.textContent ?? "").includes("<b>")) {
      return `the row for "${result.title}" printed the snippet's raw markers as text`;
    }
  }
  return undefined;
}

export const SEARCH_SURFACE_BOTH_HOST_CONTRACT: BothHostRenderContract<SearchSurfaceBothHostFixture> =
  {
    surface: "Search surface v2",
    cases: [
      {
        fixture: { results: CONTRACT_SEARCH_RESULTS },
        name: "links every result to its own destination, in the ranked order",
        renderProblem: destinationsInFixtureOrder,
      },
      {
        fixture: { results: CONTRACT_SEARCH_RESULTS },
        name: "names every result and its kind in the row that links to it",
        renderProblem: everyResultNamedAndKinded,
      },
      {
        fixture: { results: CONTRACT_SEARCH_RESULTS },
        name: "renders the snippet's match runs as highlights, not as markup",
        renderProblem: everySnippetHighlighted,
      },
    ],
  };
