import { AGENTS_REMEMBERED_VIEW } from "../../../../agents/lib/agents-remembered-view";
import { SESSIONS_REMEMBERED_VIEW } from "../../../../agents/lib/sessions-remembered-view";
import { AGENTS_CONTRACT_HARNESS } from "../../../../agents/test-fixtures/agents-remembered-view-harness";
import { SESSIONS_CONTRACT_HARNESS } from "../../../../agents/test-fixtures/sessions-remembered-view-harness";
import {
  ARTIFACT_LIST_OLD_SORT_LINKS,
  artifactListContractHarness,
} from "../../../../artifacts/test-fixtures/artifact-list-remembered-view-harness";
import { BRANCHES_REMEMBERED_VIEW } from "../../../../branches/lib/branches-remembered-view";
import { BRANCHES_CONTRACT_HARNESS } from "../../../../branches/test-fixtures/branches-remembered-view-harness";
import { GROUP_BY_REMEMBERED_VIEW } from "../../../../documents/hooks/use-group-by";
import { TABLE_FILTERS_REMEMBERED_VIEW } from "../../../../documents/hooks/use-table-filters";
import { INBOX_REMEMBERED_VIEW } from "../../../../inbox/lib/inbox-remembered-view";
import { INBOX_CONTRACT_HARNESS } from "../../../../inbox/test-fixtures/inbox-remembered-view-harness";
import { MY_TASKS_REMEMBERED_VIEW } from "../../../../my-tasks/lib/my-tasks-remembered-view";
import { MY_TASKS_CONTRACT_HARNESS } from "../../../../my-tasks/test-fixtures/my-tasks-remembered-view-harness";
import {
  GROUP_BY_CONTRACT_HARNESS,
  TABLE_FILTERS_CONTRACT_HARNESS,
} from "../../../../my-tasks/test-fixtures/my-tasks-table-hook-harnesses";
import { PROJECT_DEFAULT_GROUP_BY } from "../../../../projects/lib/project-default-group-by";
import {
  PROJECT_DETAIL_TAB_CONTRACT_HARNESS,
  PROJECT_DETAIL_TAB_CONTRACT_PATH,
  PROJECT_DETAIL_TAB_CONTRACT_VIEW,
} from "../../../../projects/test-fixtures/project-detail-tab-remembered-view-harness";
import {
  PROJECTS_DATE_RANGE_CONTRACT_HARNESS,
  PROJECTS_DATE_RANGE_CONTRACT_PATH,
  PROJECTS_DATE_RANGE_CONTRACT_VIEW,
} from "../../../../projects/test-fixtures/projects-date-range-remembered-view-harness";
import {
  PROJECTS_CONTRACT_HARNESS,
  PROJECTS_CONTRACT_PATH,
  PROJECTS_CONTRACT_VIEW,
} from "../../../../projects/test-fixtures/projects-remembered-view-harness";
import {
  ARTIFACT_LIST_DOCUMENTS_VIEW,
  ARTIFACT_LIST_ISSUES_VIEW,
  ARTIFACT_LIST_SHELL_SORT_LINK_ALIASES,
  ARTIFACT_LIST_SORT_LINK_ALIASES,
  artifactListProjectView,
} from "../../../components/generic-artifact-surface/preview/components/artifact-list-remembered-view";
import { SHARED_WINDOW_REMEMBERED_VIEW } from "../../../lib/shared-window-remembered-view";
import {
  type TableSortRememberedViewOptions,
  tableSortRememberedView,
} from "../../../lib/table-sort-remembered-view";
import type { RememberedViewDeclaration } from "../../remembered-view-declaration";
import type { RememberedFields } from "../../remembered-view-field";
import {
  type ContractNavigationHost,
  describeRememberedViewContract,
  type RememberedViewContractHarness,
} from "../../testing/remembered-view-contract";
import { SHARED_WINDOW_CONTRACT_HARNESS } from "../../testing/shared-window-harness";
import { tableSortContractHarness } from "../../testing/table-sort-harness";

export type RememberedViewContractSubject = {
  readonly id: string;
  readonly path: string;
  readonly webOnly?: boolean;
  readonly describe: (navigation: ContractNavigationHost) => void;
};

const DOCUMENTS_PATH = "/documents";
const ISSUES_PATH = "/issues";
const MY_TASKS_PATH = "/my-artifacts";
const PROJECT_PATH = "/teams/team-contract/projects/project-contract";

const ARTIFACT_LIST_SORT: TableSortRememberedViewOptions = {
  defaultDirection: "asc",
  linkAliases: ARTIFACT_LIST_SORT_LINK_ALIASES,
  route: ARTIFACT_LIST_DOCUMENTS_VIEW.route,
};
const ARTIFACT_LIST_ISSUES_SORT: TableSortRememberedViewOptions = {
  ...ARTIFACT_LIST_SORT,
  route: ARTIFACT_LIST_ISSUES_VIEW.route,
};
const LEGACY_DOCUMENTS_SORT: TableSortRememberedViewOptions = {
  defaultDirection: "asc",
  route: DOCUMENTS_PATH,
};
const MY_TASKS_SORT: TableSortRememberedViewOptions = {
  defaultDirection: "asc",
  route: MY_TASKS_PATH,
};
const TABLE_READER_SORT: TableSortRememberedViewOptions = {
  defaultDirection: "asc",
};

const ARTIFACT_LIST_PROJECT_VIEW = artifactListProjectView(
  PROJECT_PATH,
  PROJECT_DEFAULT_GROUP_BY
);
const ARTIFACT_LIST_PROJECT_SORT: TableSortRememberedViewOptions = {
  defaultDirection: "asc",
  linkAliases: ARTIFACT_LIST_SHELL_SORT_LINK_ALIASES,
  route: PROJECT_PATH,
};
const PROJECT_OLD_SORT_LINKS = [
  {
    search: "sort=updated&direction=desc",
    values: { sort: { column: "updated", direction: "desc" as const } },
  },
];

export const REMEMBERED_VIEW_CONTRACT_SUBJECTS: readonly RememberedViewContractSubject[] =
  [
    subject(BRANCHES_REMEMBERED_VIEW, BRANCHES_CONTRACT_HARNESS, "/branches"),
    subject(
      SHARED_WINDOW_REMEMBERED_VIEW,
      SHARED_WINDOW_CONTRACT_HARNESS,
      "/sessions"
    ),
    subject(SESSIONS_REMEMBERED_VIEW, SESSIONS_CONTRACT_HARNESS, "/sessions"),
    subject(AGENTS_REMEMBERED_VIEW, AGENTS_CONTRACT_HARNESS, "/agents"),
    subject(INBOX_REMEMBERED_VIEW, INBOX_CONTRACT_HARNESS, "/inbox"),
    subject(
      PROJECT_DETAIL_TAB_CONTRACT_VIEW,
      PROJECT_DETAIL_TAB_CONTRACT_HARNESS,
      PROJECT_DETAIL_TAB_CONTRACT_PATH
    ),
    subject(
      PROJECTS_CONTRACT_VIEW,
      PROJECTS_CONTRACT_HARNESS,
      PROJECTS_CONTRACT_PATH
    ),
    subject(
      PROJECTS_DATE_RANGE_CONTRACT_VIEW,
      PROJECTS_DATE_RANGE_CONTRACT_HARNESS,
      PROJECTS_DATE_RANGE_CONTRACT_PATH
    ),
    subject(
      ARTIFACT_LIST_DOCUMENTS_VIEW,
      artifactListContractHarness(ARTIFACT_LIST_DOCUMENTS_VIEW, {
        dated: true,
        quickFilters: false,
      }),
      DOCUMENTS_PATH
    ),
    subject(
      ARTIFACT_LIST_ISSUES_VIEW,
      artifactListContractHarness(ARTIFACT_LIST_ISSUES_VIEW, {
        dated: true,
        quickFilters: false,
      }),
      ISSUES_PATH
    ),
    subject(
      ARTIFACT_LIST_PROJECT_VIEW,
      artifactListContractHarness(ARTIFACT_LIST_PROJECT_VIEW, {
        dated: false,
        quickFilters: true,
      }),
      PROJECT_PATH
    ),
    sortSubject(
      ARTIFACT_LIST_PROJECT_SORT,
      PROJECT_PATH,
      PROJECT_OLD_SORT_LINKS
    ),
    subject(
      MY_TASKS_REMEMBERED_VIEW,
      MY_TASKS_CONTRACT_HARNESS,
      MY_TASKS_PATH,
      true
    ),
    sortSubject(
      ARTIFACT_LIST_SORT,
      DOCUMENTS_PATH,
      ARTIFACT_LIST_OLD_SORT_LINKS
    ),
    sortSubject(
      ARTIFACT_LIST_ISSUES_SORT,
      ISSUES_PATH,
      ARTIFACT_LIST_OLD_SORT_LINKS
    ),
    sortSubject(LEGACY_DOCUMENTS_SORT, DOCUMENTS_PATH),
    sortSubject(MY_TASKS_SORT, MY_TASKS_PATH, [], true),
    subject(
      tableSortRememberedView(TABLE_READER_SORT),
      tableSortContractHarness(tableSortRememberedView(TABLE_READER_SORT), {
        owner: LEGACY_DOCUMENTS_SORT,
        reader: TABLE_READER_SORT,
      }),
      DOCUMENTS_PATH
    ),
    subject(
      TABLE_FILTERS_REMEMBERED_VIEW,
      TABLE_FILTERS_CONTRACT_HARNESS,
      DOCUMENTS_PATH
    ),
    subject(
      GROUP_BY_REMEMBERED_VIEW,
      GROUP_BY_CONTRACT_HARNESS,
      DOCUMENTS_PATH
    ),
  ];

function subject<F extends RememberedFields>(
  declaration: RememberedViewDeclaration<F>,
  harness: RememberedViewContractHarness<F>,
  path: string,
  webOnly = false
): RememberedViewContractSubject {
  return {
    describe: (navigation) =>
      describeRememberedViewContract(declaration, harness, navigation),
    id: declaration.id,
    path,
    webOnly,
  };
}

function sortSubject(
  options: TableSortRememberedViewOptions,
  path: string,
  oldLinks: Parameters<typeof tableSortContractHarness>[1]["oldLinks"] = [],
  webOnly = false
): RememberedViewContractSubject {
  const declaration = tableSortRememberedView(options);
  return subject(
    declaration,
    tableSortContractHarness(declaration, { oldLinks, owner: options }),
    path,
    webOnly
  );
}
