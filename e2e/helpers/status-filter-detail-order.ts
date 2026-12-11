/**
 * ISS-14755: the list toolbar's Filters > Status submenu as the person sees
 * it. Shared by `e2e/status-filter-detail-order.spec.ts` (web) and
 * `apps/desktop/test/e2e/status-filter-detail-order.spec.ts` (Desktop); the
 * `.ts` import suffixes let the Electron spec loader load it
 * (`apps/desktop/test/AGENTS.md` -> Import hazard). Runner-bound `expect` and
 * `test.info` calls stay in the specs.
 */
import fs from "node:fs";
import type { Locator, Page } from "@playwright/test";
import {
  ARTIFACT_STATUS_DETAIL,
  ARTIFACT_STATUS_ROOT,
  isArtifactStatusRoot,
} from "@repo/api/src/types/artifact-status.ts";
import {
  DocumentStatus,
  DocumentType,
  type DocumentWithProject,
  IssueStatus,
} from "@repo/api/src/types/document.ts";
import {
  type ListFacetCounts,
  type ListFacetOption,
  ListPageMode,
  ListPageView,
} from "@repo/api/src/types/list-page-contract.ts";
import { genericArtifactStatusKeyLabel } from "@repo/app/shared/components/generic-artifact-surface/generic-artifact-status.ts";
import { LIST_TOOLBAR_FILTER_LABEL } from "@repo/app/shared/components/list-toolbar-copy.ts";
import { TABLE_FILTER_DEFAULT_LABELS } from "@repo/design-system/components/ui/table-filters.ts";
import {
  DOCUMENT_STATUS_FACET_SERVER_ORDER,
  DOCUMENT_STATUS_KEYS_MENU_ORDER,
  ISSUE_STATUS_FACET_SERVER_ORDER,
  statusFacets,
} from "../../packages/app/shared/components/generic-artifact-surface/testing/status-filter-facets.ts";
import { createMockDocument } from "../../packages/app/shared/test-fixtures/documents.ts";
import { requestedListTypes } from "./documents-list-envelope.ts";
import { filterPanel } from "./table-toolbar-popover.ts";

export type StatusOrderList = {
  /** The whole key order the menu draws, for a list that follows a fixed menu order instead of the ISS-14755 rules. */
  menuOrder?: readonly string[];
  /** The detail whose word shows only once the server's facet filled the menu. */
  probeKey: string;
  served: readonly ListFacetOption[];
};

export const ISSUES_STATUS_ORDER: StatusOrderList = {
  probeKey: ARTIFACT_STATUS_DETAIL.IssueTriage,
  served: ISSUE_STATUS_FACET_SERVER_ORDER,
};

export const DOCUMENTS_STATUS_ORDER: StatusOrderList = {
  menuOrder: DOCUMENT_STATUS_KEYS_MENU_ORDER,
  probeKey: ARTIFACT_STATUS_DETAIL.DocumentChangesRequested,
  served: DOCUMENT_STATUS_FACET_SERVER_ORDER,
};

type StatusOrderRows = {
  documents: DocumentWithProject[];
  issues: DocumentWithProject[];
};

/**
 * One list row per served count, for Issues and Documents, each in the raw
 * status the served key stands for. `overrides` applies to every row.
 */
export function statusOrderRows(
  overrides: Partial<DocumentWithProject> = {}
): StatusOrderRows {
  return {
    documents: rowsFor(
      DOCUMENT_STATUS_FACET_SERVER_ORDER,
      DOCUMENT_RAW_STATUS,
      DocumentType.Prd,
      "8200",
      overrides
    ),
    issues: rowsFor(
      ISSUE_STATUS_FACET_SERVER_ORDER,
      ISSUE_RAW_STATUS,
      DocumentType.Feature,
      "8100",
      overrides
    ),
  };
}

/**
 * Answer a list read with the rows of the kind it asks for, through
 * `answer`, and put the server's Status facet for that kind on each first
 * keyset page of a flat read.
 */
export function answerStatusOrderRead<Body extends object>(
  url: URL,
  rows: StatusOrderRows,
  answer: (url: URL, rows: DocumentWithProject[], issues: boolean) => Body
): Body | (Body & { facets: ListFacetCounts }) {
  const issues = requestedListTypes(url).includes(DocumentType.Feature);
  const body = answer(url, issues ? rows.issues : rows.documents, issues);
  const firstKeysetPage =
    url.searchParams.get("pageMode") === ListPageMode.Keyset &&
    url.searchParams.get("cursor") === null &&
    url.searchParams.get("view") !== ListPageView.Groups;
  if (!firstKeysetPage || Array.isArray(body)) {
    return body;
  }
  return {
    ...body,
    facets: statusFacets(
      issues
        ? ISSUE_STATUS_FACET_SERVER_ORDER
        : DOCUMENT_STATUS_FACET_SERVER_ORDER
    ),
  };
}

/** Each served option as `<word> <count>`, the pairs the submenu shows once the facet landed. */
export function servedLabelCounts(
  served: readonly ListFacetOption[]
): string[] {
  return served
    .map(
      (option) =>
        `${genericArtifactStatusKeyLabel(String(option.value))} ${option.count}`
    )
    .sort();
}

type CapturedStatusSubmenu = {
  /** Each row's word in the order ArrowDown focused the rows. */
  keyboard: (string | undefined)[];
  rows: StatusFilterRow[];
};

/**
 * Open Filters inside `scope`, then its Status submenu; once
 * `untilFacetLanded` has seen the server's facet fill it, write the submenu
 * and page screenshots and the DOM, drawn and keyboard orders through
 * `outputPath`, before any assertion, so a red run still leaves its evidence.
 * `untilFacetLanded` gets a reader of the rows as `<word> <count>` pairs.
 */
export async function captureStatusSubmenu({
  list,
  name,
  outputPath,
  page,
  scope,
  untilFacetLanded,
}: {
  list: StatusOrderList;
  name: string;
  outputPath: (file: string) => string;
  page: Page;
  scope: Locator;
  untilFacetLanded: (readLabelCounts: () => Promise<string[]>) => Promise<void>;
}): Promise<CapturedStatusSubmenu> {
  const words = list.served.map((option) =>
    genericArtifactStatusKeyLabel(String(option.value))
  );
  await scope
    .getByRole("button", { exact: true, name: LIST_TOOLBAR_FILTER_LABEL })
    .first()
    .click();
  // ISS-14519: Status sits under the Filter panel's Add filter menu.
  await filterPanel(page, LIST_TOOLBAR_FILTER_LABEL)
    .getByRole("button", {
      exact: true,
      name: TABLE_FILTER_DEFAULT_LABELS.addFilter,
    })
    .click();
  await page.getByRole("menuitem", { name: STATUS_MENU_ITEM_NAME }).hover();
  const submenu = page
    .getByRole("menu")
    .filter({
      has: page.getByText(genericArtifactStatusKeyLabel(list.probeKey), {
        exact: true,
      }),
    })
    .last();
  await untilFacetLanded(async () =>
    (await readStatusRows(submenu, words))
      .map((row) => `${row.label} ${row.count}`)
      .sort()
  );
  const rows = await readStatusRows(submenu, words);
  await submenu.screenshot({ path: outputPath(`${name}-status-submenu.png`) });
  await page.screenshot({ path: outputPath(`${name}-page.png`) });
  const keyboard = (await walkStatusRowsWithArrowDown(page, submenu)).map(
    (index) => rows[index]?.label
  );
  fs.writeFileSync(
    outputPath(`${name}-order.json`),
    JSON.stringify({ keyboard, rows }, null, 2)
  );
  return { keyboard, rows };
}

type StatusSubmenuFindings = {
  /** Each row's word in the order the rows are drawn, top to bottom. */
  drawn: string[];
  /** Each row's word in DOM (accessible) order. */
  dom: string[];
  /** Details whose word does not start right of every root's word. */
  indentViolations: string[];
  keyboard: (string | undefined)[];
  /** Where the rendered keys break `menuOrder` when one is given, else the ISS-14755 order rules. */
  orderViolations: string[];
};

/** What the captured submenu shows against what the server served. */
export function statusSubmenuFindings(
  captured: CapturedStatusSubmenu,
  served: readonly ListFacetOption[],
  menuOrder?: readonly string[]
): StatusSubmenuFindings {
  const keys = renderedStatusKeys(captured.rows, served);
  const rootLeft = Math.max(
    ...captured.rows.flatMap((row, index) =>
      isArtifactStatusRoot(keys[index] ?? "") ? [row.labelLeft] : []
    )
  );
  return {
    drawn: captured.rows
      .map((row, domIndex) => ({ domIndex, row }))
      .sort(
        (above, below) =>
          above.row.top - below.row.top || above.domIndex - below.domIndex
      )
      .map(({ row }) => row.label),
    dom: captured.rows.map((row) => row.label),
    indentViolations: captured.rows.flatMap((row, index) => {
      const key = keys[index] ?? "";
      return isArtifactStatusRoot(key) || row.labelLeft > rootLeft
        ? []
        : [`${key} starts at ${row.labelLeft}, roots at ${rootLeft}`];
    }),
    keyboard: captured.keyboard,
    orderViolations: menuOrder
      ? menuOrderViolations(keys, menuOrder)
      : statusOrderViolations(
          keys,
          served.flatMap((option) =>
            option.value === null ? [] : [option.value]
          )
        ),
  };
}

/**
 * Each Status detail's root, as ISSUE_STATUS_MAPPING and
 * DOCUMENT_STATUS_MAPPING (packages/api/src/types/artifact-status-mapping.ts)
 * assign it. Under the ISS-14755 rules the menu shows a detail just after this
 * root whenever the server's facet also offers the root.
 */
const STATUS_DETAIL_PARENT: Readonly<Record<string, string>> = {
  [ARTIFACT_STATUS_DETAIL.IssueTriage]: ARTIFACT_STATUS_ROOT.Todo,
  [ARTIFACT_STATUS_DETAIL.IssueBacklog]: ARTIFACT_STATUS_ROOT.Todo,
  // ISS-9432 (Tamsin, 2026-09-08) puts Blocked under In progress; the
  // ISS-14755 PM ruling (via Daveth, 2026-11-25, option 1) keeps it there.
  [ARTIFACT_STATUS_DETAIL.IssueBlocked]: ARTIFACT_STATUS_ROOT.InProgress,
  [ARTIFACT_STATUS_DETAIL.DocumentDrafting]: ARTIFACT_STATUS_ROOT.InProgress,
  [ARTIFACT_STATUS_DETAIL.DocumentChangesRequested]:
    ARTIFACT_STATUS_ROOT.InReview,
  [ARTIFACT_STATUS_DETAIL.DocumentApproved]: ARTIFACT_STATUS_ROOT.Done,
  [ARTIFACT_STATUS_DETAIL.DocumentExecuted]: ARTIFACT_STATUS_ROOT.Done,
  [ARTIFACT_STATUS_DETAIL.DocumentSuperseded]: ARTIFACT_STATUS_ROOT.Canceled,
};

/** A raw Issue status for each served key (ISSUE_STATUS_MAPPING). */
const ISSUE_RAW_STATUS: Readonly<
  Record<string, DocumentWithProject["status"]>
> = {
  [ARTIFACT_STATUS_ROOT.Canceled]: IssueStatus.Canceled,
  [ARTIFACT_STATUS_ROOT.Done]: IssueStatus.Done,
  [ARTIFACT_STATUS_ROOT.InProgress]: IssueStatus.InProgress,
  [ARTIFACT_STATUS_ROOT.InReview]: IssueStatus.InReview,
  [ARTIFACT_STATUS_ROOT.Todo]: IssueStatus.Todo,
  [ARTIFACT_STATUS_DETAIL.IssueBacklog]: IssueStatus.Backlog,
  [ARTIFACT_STATUS_DETAIL.IssueBlocked]: IssueStatus.Blocked,
  [ARTIFACT_STATUS_DETAIL.IssueTriage]: IssueStatus.Triage,
};

/** A raw Document status for each served key (DOCUMENT_STATUS_MAPPING). */
const DOCUMENT_RAW_STATUS: Readonly<
  Record<string, DocumentWithProject["status"]>
> = {
  [ARTIFACT_STATUS_ROOT.InReview]: DocumentStatus.InReview,
  [ARTIFACT_STATUS_DETAIL.DocumentApproved]: DocumentStatus.Approved,
  [ARTIFACT_STATUS_DETAIL.DocumentChangesRequested]:
    DocumentStatus.ChangesRequested,
  [ARTIFACT_STATUS_DETAIL.DocumentDrafting]: DocumentStatus.Draft,
  [ARTIFACT_STATUS_DETAIL.DocumentExecuted]: DocumentStatus.Executed,
  [ARTIFACT_STATUS_DETAIL.DocumentSuperseded]: DocumentStatus.Obsolete,
};

const STATUS_MENU_ITEM_NAME = /^Status\b/;

type StatusFilterRow = {
  count: number | null;
  /** The left edge of the row's word, measured on its text node. */
  labelLeft: number;
  label: string;
  top: number;
};

function rowsFor(
  served: readonly ListFacetOption[],
  rawStatus: Readonly<Record<string, DocumentWithProject["status"]>>,
  type: DocumentType,
  idBlock: string,
  overrides: Partial<DocumentWithProject>
): DocumentWithProject[] {
  const at = new Date();
  return served.flatMap((option, keyIndex) => {
    const status = rawStatus[String(option.value)];
    if (status === undefined) {
      throw new Error(`No raw status for the served key ${option.value}`);
    }
    return Array.from({ length: option.count }, (_, copy) => {
      const ordinal = keyIndex * 10 + copy + 1;
      return createMockDocument({
        id: `14755000-0000-4000-${idBlock}-${String(ordinal).padStart(12, "0")}`,
        slug: `ISS-${ordinal}`,
        status,
        title: `Status order ${option.value} ${copy + 1}`,
        type,
        createdAt: at,
        updatedAt: at,
        ...overrides,
      });
    });
  });
}

/**
 * The submenu's option rows in DOM order. A row's word is its text node that
 * reads one of `words`; its count is its text node that reads a number.
 */
function readStatusRows(
  submenu: Locator,
  words: readonly string[]
): Promise<StatusFilterRow[]> {
  return submenu.getByRole("menuitem").evaluateAll(
    (nodes, labels) =>
      nodes.map((node) => {
        const texts: Node[] = [];
        const visit = (parent: Node) => {
          for (const child of parent.childNodes) {
            if (child.nodeType !== child.TEXT_NODE) {
              visit(child);
            } else if ((child.textContent ?? "").trim() !== "") {
              texts.push(child);
            }
          }
        };
        visit(node);
        const textOf = (text: Node) => (text.textContent ?? "").trim();
        const labelNode = texts.find((text) => labels.includes(textOf(text)));
        const countNode = texts.find(
          (text) => !Number.isNaN(Number(textOf(text)))
        );
        const range = node.ownerDocument.createRange();
        let labelLeft = Number.NaN;
        if (labelNode) {
          range.selectNodeContents(labelNode);
          labelLeft = range.getBoundingClientRect().left;
        }
        return {
          count: countNode ? Number(textOf(countNode)) : null,
          label: labelNode ? textOf(labelNode) : texts.map(textOf).join(" "),
          labelLeft,
          top: node.getBoundingClientRect().top,
        };
      }),
    [...words]
  );
}

/**
 * Focus the first row and press ArrowDown until the last, returning the DOM
 * index of each row that took focus. The menu's roving focus moves on a
 * timer, so each step waits for focus to leave the row it was on.
 */
async function walkStatusRowsWithArrowDown(
  page: Page,
  submenu: Locator
): Promise<number[]> {
  const rows = submenu.getByRole("menuitem");
  const focusedIndex = () =>
    rows.evaluateAll((nodes) => {
      const active = nodes[0]?.ownerDocument.activeElement;
      for (const [index, node] of nodes.entries()) {
        if (node === active) {
          return index;
        }
      }
      return -1;
    });
  const total = await rows.count();
  await rows.first().focus();
  const walked = [await focusedIndex()];
  for (let step = 1; step < total; step += 1) {
    const from = await rows.nth(walked.at(-1) ?? 0).elementHandle();
    await page.keyboard.press("ArrowDown");
    await page.waitForFunction(
      (previous) => previous.ownerDocument.activeElement !== previous,
      from
    );
    await from.dispose();
    walked.push(await focusedIndex());
  }
  return walked;
}

/** The status key each row's word names, among the keys the server served. */
function renderedStatusKeys(
  rows: readonly StatusFilterRow[],
  served: readonly ListFacetOption[]
): string[] {
  return rows.map((row) => {
    const option = served.find(
      (candidate) =>
        genericArtifactStatusKeyLabel(String(candidate.value)) === row.label
    );
    if (!option || option.value === null) {
      throw new Error(`Status row ${row.label} names no served key`);
    }
    return option.value;
  });
}

/**
 * What the ISS-14755 order rules find wrong with `rendered` (status keys in
 * DOM order) against the facet the server `served`: every served key renders
 * once; a detail whose root was served sits in its root's block (its nearest
 * root above it is that root); and everything else, like the details inside
 * one block, keeps the server's order.
 */
function statusOrderViolations(
  rendered: readonly string[],
  served: readonly string[]
): string[] {
  const violations: string[] = [];
  if ([...rendered].sort().join() !== [...served].sort().join()) {
    violations.push(`rendered ${rendered.join()} but served ${served.join()}`);
  }
  const placedWithRoot = (key: string) => {
    const parent = STATUS_DETAIL_PARENT[key];
    return parent !== undefined && served.includes(parent);
  };
  let nearestRoot: string | undefined;
  for (const key of rendered) {
    if (isArtifactStatusRoot(key)) {
      nearestRoot = key;
    } else if (
      placedWithRoot(key) &&
      nearestRoot !== STATUS_DETAIL_PARENT[key]
    ) {
      violations.push(
        `${key} renders under ${nearestRoot ?? "no root"}, not ${STATUS_DETAIL_PARENT[key]}`
      );
    }
  }
  const unplaced = (keys: readonly string[]) =>
    keys.filter((key) => !placedWithRoot(key)).join();
  if (unplaced(rendered) !== unplaced(served)) {
    violations.push(
      `roots and unplaced details render ${unplaced(rendered)}, served ${unplaced(served)}`
    );
  }
  for (const root of new Set(Object.values(STATUS_DETAIL_PARENT))) {
    const block = (keys: readonly string[]) =>
      keys
        .filter(
          (key) => placedWithRoot(key) && STATUS_DETAIL_PARENT[key] === root
        )
        .join();
    if (block(rendered) !== block(served)) {
      violations.push(
        `details under ${root} render ${block(rendered)}, served ${block(served)}`
      );
    }
  }
  return violations;
}

/** `rendered` (status keys in DOM order) against the whole order the menu must draw. */
function menuOrderViolations(
  rendered: readonly string[],
  menuOrder: readonly string[]
): string[] {
  return rendered.join() === menuOrder.join()
    ? []
    : [`rendered ${rendered.join()}, menu order ${menuOrder.join()}`];
}
