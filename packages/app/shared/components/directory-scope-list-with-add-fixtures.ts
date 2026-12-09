import type {
  AutoExcludedDirectory,
  DirectoryScopeEntry,
  DirectoryScopeListCopy,
} from "./directory-scope-list";
import {
  type AddDirectoryControlCopy,
  AddDirectoryOutcome,
  type PickedDirectory,
} from "./directory-scope-list-with-add";

export const UNWRITTEN_COPY_GLYPH = "…";

export const UNWRITTEN_SCOPE_LIST_COPY: DirectoryScopeListCopy = {
  autoExcludedHeading: UNWRITTEN_COPY_GLYPH,
  autoExcludedReason: UNWRITTEN_COPY_GLYPH,
  empty: UNWRITTEN_COPY_GLYPH,
  newlyDiscovered: UNWRITTEN_COPY_GLYPH,
  noSelection: UNWRITTEN_COPY_GLYPH,
  treeLabel: UNWRITTEN_COPY_GLYPH,
  unavailable: UNWRITTEN_COPY_GLYPH,
  unavailableReason: UNWRITTEN_COPY_GLYPH,
};

export const ADD_DIRECTORY_CONTROL_COPY: AddDirectoryControlCopy = {
  added: "Directory added",
  duplicate: "Already selected",
  protectedFolder: "This directory is not allowed",
  trigger: "Add directory",
  unreadable: "This directory is currently unreadable",
};

export const FIXTURE_SCOPE_ENTRIES: readonly DirectoryScopeEntry[] = [
  {
    id: "~/code",
    label: "~/code",
    children: [
      { id: "~/code/orbit-api", label: "orbit-api" },
      { id: "~/code/orbit-web", label: "orbit-web" },
    ],
  },
  { id: "~/sandbox", label: "~/sandbox" },
];

export const FIXTURE_INCLUDED_IDS: readonly string[] = ["~/code"];

export const FIXTURE_EXPANDED_IDS: readonly string[] = ["~/code"];

export const FIXTURE_AUTO_EXCLUDED: readonly AutoExcludedDirectory[] = [
  { id: "~/Desktop", label: "~/Desktop" },
  { id: "~/Documents", label: "~/Documents" },
  { id: "~/Downloads", label: "~/Downloads" },
];

export const FIXTURE_PICKS = {
  [AddDirectoryOutcome.Added]: {
    id: "~/oss/tern",
    label: "~/oss/tern",
    tccProtected: false,
    unreadable: false,
  },

  [AddDirectoryOutcome.Duplicate]: {
    id: "~/code/orbit-web",
    label: "~/code/orbit-web",
    tccProtected: false,
    unreadable: false,
  },
  [AddDirectoryOutcome.Unreadable]: {
    id: "/Volumes/vault/ledger",
    label: "/Volumes/vault/ledger",
    tccProtected: false,
    unreadable: true,
  },

  [AddDirectoryOutcome.Protected]: {
    id: "~/Documents",
    label: "~/Documents",
    tccProtected: true,
    unreadable: true,
  },
} as const satisfies Record<AddDirectoryOutcome, PickedDirectory>;

export type UnwiredPickedDirectoryDatum = {
  surface: string;

  presentsAs: string;

  ownedBy: string;
};

export const UNWIRED_PICKED_DIRECTORY: Record<
  keyof PickedDirectory,
  UnwiredPickedDirectoryDatum
> = {
  id: {
    surface: "Directory scope list, add control",
    presentsAs: "The picked directory's canonical path",
    ownedBy: "ISS-12521",
  },
  label: {
    surface: "Directory scope list, added row",
    presentsAs: "The picked directory's display path",
    ownedBy: "ISS-12521",
  },
  tccProtected: {
    surface: "Directory scope list, add control outcome",
    presentsAs: "Whether macOS protects the picked folder",
    ownedBy: "ISS-12521",
  },
  unreadable: {
    surface: "Directory scope list, add control outcome",
    presentsAs: "Whether the picked directory can be opened",
    ownedBy: "ISS-12521",
  },
};
