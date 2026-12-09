import type {
  DirectoryScopeEntry,
  DirectoryScopeListCopy,
} from "../../shared/components/directory-scope-list";
import { AddDirectoryOutcome } from "../../shared/components/directory-scope-list-with-add";
import { FIXTURE_PICKS } from "../../shared/components/directory-scope-list-with-add-fixtures";
import type { GuidedOnboardingDirectoryStepCopy } from "./guided-onboarding-directory-step";

export const PLACEHOLDER_DIRECTORY_STEP_COPY: GuidedOnboardingDirectoryStepCopy =
  {
    continueLabel: "Continue",
    description: "Placeholder: description",
    eyebrow: "Placeholder: eyebrow",
    title: "Placeholder: title",
  };

export const PLACEHOLDER_SCOPE_LIST_COPY: DirectoryScopeListCopy = {
  autoExcludedHeading: "Placeholder: auto-excluded heading",
  autoExcludedReason: "Placeholder: auto-excluded reason",
  empty: "Placeholder: empty",
  newlyDiscovered: "Placeholder: newly discovered",
  noSelection: "Placeholder: no selection",
  treeLabel: "Placeholder: tree label",
  unavailable: "Placeholder: unavailable",
  unavailableReason: "Placeholder: unavailable reason",
};

export const FIXTURE_DISCOVERED_ENTRIES: readonly DirectoryScopeEntry[] = [
  {
    id: "~/work",
    label: "~/work",
    children: [
      { id: "~/work/harbor-api", label: "harbor-api" },
      { id: "~/work/harbor-app", label: "harbor-app" },
      { id: "~/work/old-ledger", label: "old-ledger", unavailable: true },
    ],
  },
  { id: "~/scratch", label: "~/scratch" },
];

export const FIXTURE_DISCOVERED_INCLUDED_IDS: readonly string[] = [
  "~/work/harbor-api",
  "~/work/harbor-app",
];

export const FIXTURE_DISCOVERED_EXPANDED_IDS: readonly string[] = ["~/work"];

export const FIXTURE_ADDED_PICK = FIXTURE_PICKS[AddDirectoryOutcome.Added];

export const FIXTURE_BRAND_NAME = "Closedloop.ai";
