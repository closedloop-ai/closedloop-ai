import type { Meta, StoryObj } from "@storybook/react";
import { useState } from "react";
import { expect, userEvent, within } from "storybook/test";
import {
  type AutoExcludedDirectory,
  type DirectoryScopeEntry,
  DirectoryScopeList,
  type DirectoryScopeListCopy,
} from "./directory-scope-list";

const PLACEHOLDER_COPY: DirectoryScopeListCopy = {
  autoExcludedHeading: "Placeholder: auto-excluded heading",
  autoExcludedReason: "Placeholder: auto-excluded reason",
  empty: "Placeholder: empty",
  newlyDiscovered: "Placeholder: new badge",
  noSelection: "Placeholder: no selection",
  treeLabel: "Placeholder: tree label",
  unavailable: "Placeholder: unavailable badge",
  unavailableReason: "Placeholder: unavailable reason",
};

const PLACEHOLDER_READ_ONLY_REASON = "Placeholder: read-only reason";

const CODE: DirectoryScopeEntry = {
  id: "~/code",
  label: "~/code",
  children: [
    { id: "~/code/orbit-api", label: "orbit-api" },
    { id: "~/code/orbit-web", label: "orbit-web" },
    { id: "~/code/lumen-cli", label: "lumen-cli" },
  ],
};

const CLIENT_WORK: DirectoryScopeEntry = {
  id: "~/client-work",
  label: "~/client-work",
  children: [
    { id: "~/client-work/harbor", label: "harbor" },
    { id: "~/client-work/quill", label: "quill" },
  ],
};

const SANDBOX: DirectoryScopeEntry = {
  id: "~/sandbox",
  label: "~/sandbox",
};

const ENTRIES: readonly DirectoryScopeEntry[] = [CODE, CLIENT_WORK, SANDBOX];

const NEWLY_DISCOVERED_ENTRIES: readonly DirectoryScopeEntry[] = [
  {
    ...CODE,
    children: [
      ...(CODE.children ?? []),
      {
        id: "~/code/tidepool",
        label: "tidepool",
        newlyDiscovered: true,
      },
    ],
  },
  CLIENT_WORK,
  {
    id: "~/experiments",
    label: "~/experiments",
    newlyDiscovered: true,
  },
];

const UNAVAILABLE_ENTRIES: readonly DirectoryScopeEntry[] = [
  CODE,
  {
    ...CLIENT_WORK,
    children: [
      { id: "~/client-work/harbor", label: "harbor" },
      {
        id: "~/client-work/quill",
        label: "quill",
        unavailable: true,
      },
    ],
  },
  {
    id: "/Volumes/archive-drive/projects",
    label: "/Volumes/archive-drive/projects",
    unavailable: true,
  },
];

const AUTO_EXCLUDED: readonly AutoExcludedDirectory[] = [
  { id: "~/Desktop", label: "~/Desktop" },
  { id: "~/Documents", label: "~/Documents" },
  { id: "~/Downloads", label: "~/Downloads" },
];

const ALL_OPEN = [CODE.id, CLIENT_WORK.id];

function StatefulDirectoryScopeList(
  props: Parameters<typeof DirectoryScopeList>[0]
) {
  const [included, setIncluded] = useState(props.includedIds);
  return (
    <DirectoryScopeList
      {...props}
      includedIds={included}
      onIncludedIdsChange={(next) => {
        setIncluded(next);
        props.onIncludedIdsChange?.(next);
      }}
    />
  );
}

/**
 * ISS-12520: the directory scope list shared by first-time setup and the
 * Settings policy view (PRD-805 / PRD-796). It composes the design-system
 * Checkbox Tree and follows its selection contract: an included directory
 * covers everything below it, directories added later included; ticking every
 * child one by one does not include the parent.
 *
 * Folders macOS protects (ISS-11914) are listed in their own read-only group,
 * never under a user directory, because an included parent would otherwise
 * draw them as included.
 *
 * No controls: every story renders a fixture selection; the rows are clicked,
 * not configured. Every string is a placeholder; see the copy fixture.
 */
const meta = {
  title: "Composites/Shared/Data Sync/Directory Scope List",
  tags: ["experimental"],
  component: DirectoryScopeList,
  parameters: { layout: "padded", controls: { disable: true } },
  render: (args) => (
    <StatefulDirectoryScopeList
      key={JSON.stringify(args.includedIds)}
      {...args}
    />
  ),
  args: {
    autoExcluded: AUTO_EXCLUDED,
    copy: PLACEHOLDER_COPY,
    defaultExpandedIds: ALL_OPEN,
    entries: ENTRIES,
    includedIds: [CODE.id, SANDBOX.id],
  },
  decorators: [
    (Story) => (
      <div className="w-full max-w-md">
        <Story />
      </div>
    ),
  ],
} satisfies Meta<typeof DirectoryScopeList>;

export default meta;

type Story = StoryObj<typeof meta>;

const DARK = { globals: { theme: "dark" } } as const;

export const Default: Story = {};

export const Empty: Story = {
  args: { autoExcluded: [], entries: [], includedIds: [] },
};

export const EmptyDark: Story = { ...Empty, ...DARK };

export const Unavailable: Story = {
  args: { entries: UNAVAILABLE_ENTRIES, includedIds: [CLIENT_WORK.id] },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const quill = canvas.getByRole("treeitem", {
      name: `quill ${PLACEHOLDER_COPY.unavailable} ${PLACEHOLDER_COPY.unavailableReason}`,
    });
    await expect(quill).toHaveAttribute("aria-checked", "true");
    await expect(quill).not.toHaveAttribute("aria-disabled");
    const clientWork = canvas.getByRole("treeitem", { name: "~/client-work" });
    await userEvent.click(clientWork);
    await expect(clientWork).toHaveAttribute("aria-checked", "false");
    await expect(quill).toHaveAttribute("aria-checked", "false");
  },
};

export const UnavailableDark: Story = { ...Unavailable, ...DARK };

export const AllIncluded: Story = {
  args: { includedIds: [CODE.id, CLIENT_WORK.id, SANDBOX.id] },
};

export const NoSelection: Story = { args: { includedIds: [] } };

export const NewlyDiscovered: Story = {
  args: { entries: NEWLY_DISCOVERED_ENTRIES, includedIds: [CODE.id] },
};

export const InheritedFromParent: Story = {
  args: { autoExcluded: [], includedIds: [CODE.id] },
};

export const OverrideInheritedChild: Story = {
  args: { autoExcluded: [], includedIds: [CODE.id] },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const orbitWeb = canvas.getByRole("treeitem", { name: "orbit-web" });
    await userEvent.click(orbitWeb);
    await expect(orbitWeb).toHaveAttribute("aria-checked", "false");
    await expect(
      canvas.getByRole("treeitem", { name: "~/code" })
    ).toHaveAttribute("aria-checked", "mixed");
  },
};

export const AutoExcluded: Story = {
  args: { includedIds: [CODE.id, CLIENT_WORK.id, SANDBOX.id] },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const documents = canvas.getByRole("treeitem", { name: "~/Documents" });
    await userEvent.click(documents);
    await expect(documents).toHaveAttribute("aria-checked", "false");
  },
};

export const ReadOnly: Story = {
  args: {
    entries: UNAVAILABLE_ENTRIES,
    includedIds: [CODE.id],
    readOnlyReason: PLACEHOLDER_READ_ONLY_REASON,
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const code = canvas.getByRole("treeitem", { name: "~/code" });
    await expect(code).toHaveAttribute("data-readonly");
    await userEvent.click(code);
    await expect(code).toHaveAttribute("aria-checked", "true");
    const harbor = canvas.getByRole("treeitem", { name: "harbor" });
    await userEvent.click(harbor);
    await expect(harbor).toHaveAttribute("aria-checked", "false");
  },
};

export const ReadOnlyDark: Story = { ...ReadOnly, ...DARK };

export const LongLabels: Story = {
  args: {
    autoExcluded: [],
    entries: [
      {
        id: "~/code/clients/northwind-logistics/platform/services/route-planner",
        label:
          "~/code/clients/northwind-logistics/platform/services/route-planner",
        newlyDiscovered: true,
      },
      SANDBOX,
    ],
    includedIds: [SANDBOX.id],
  },
};

export const DefaultDark: Story = { ...DARK };

export const NoSelectionDark: Story = { ...NoSelection, ...DARK };

export const NewlyDiscoveredDark: Story = { ...NewlyDiscovered, ...DARK };
