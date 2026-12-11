import type { Meta, StoryObj } from "@storybook/react";
import { expect, fn, userEvent, within } from "storybook/test";
import {
  type ProjectOption,
  ProjectSelectPopover,
} from "./project-select-popover";

const PROJECTS: ProjectOption[] = [
  {
    id: "proj_closedloop_ai",
    name: "ClosedLoop AI",
    slug: "closedloop-ai",
  },
  {
    id: "proj_closedloop_electron",
    name: "ClosedLoop Electron",
    slug: "closedloop-electron",
  },
  {
    id: "proj_design_system_migration",
    name: "Design System Migration",
    slug: null,
  },
];

const meta = {
  title: "Composites/Shared/Artifact List/Project Select Popover",
  component: ProjectSelectPopover,
  tags: ["stable", "autodocs"],
  parameters: { layout: "centered" },
  argTypes: {
    allowClear: { control: "boolean" },
    ariaLabel: { control: "text" },
    className: { control: false },
    disabled: { control: "boolean" },
    emptyMark: { control: false },
    id: { control: false },
    isError: { control: "boolean" },
    isLoading: { control: "boolean" },
    leadingIcon: { control: "boolean" },
    onOpenChange: { control: false },
    onSelect: { control: false },
    placeholder: { control: "text" },
    projects: { control: false },
    value: {
      control: "select",
      options: [
        "No selection",
        "ClosedLoop AI",
        "ClosedLoop Electron",
        "Design System Migration",
      ],
      mapping: {
        "ClosedLoop Electron": PROJECTS[1],
        "Design System Migration": PROJECTS[2],
        "No selection": null,
        "ClosedLoop AI": PROJECTS[0],
      },
    },
    variant: { control: "inline-radio", options: ["outline", "ghost"] },
  },
  args: {
    onSelect: fn(),
    projects: PROJECTS,
    value: null,
  },
} satisfies Meta<typeof ProjectSelectPopover>;

export default meta;

type Story = StoryObj<typeof meta>;

export const NoSelection: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const trigger = canvas.getByRole("combobox");

    await expect(trigger).toHaveTextContent("Select project…");

    await userEvent.click(trigger);
    const body = within(canvasElement.ownerDocument.body);
    await expect(await body.findByText("ClosedLoop AI")).toBeVisible();
    await expect(body.getByText("ClosedLoop Electron")).toBeVisible();
    await expect(body.queryByText("Clear selection")).not.toBeInTheDocument();
  },
};

export const Loading: Story = {
  args: {
    isLoading: true,
    projects: [],
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);

    await userEvent.click(canvas.getByRole("combobox"));
    const body = within(canvasElement.ownerDocument.body);
    await expect(await body.findByText("Loading projects…")).toBeVisible();
  },
};

export const Empty: Story = {
  args: {
    projects: [],
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);

    await userEvent.click(canvas.getByRole("combobox"));
    const body = within(canvasElement.ownerDocument.body);
    await expect(await body.findByText("No projects found.")).toBeVisible();
  },
};

export const ErrorState: Story = {
  args: {
    isError: true,
    projects: [],
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);

    await userEvent.click(canvas.getByRole("combobox"));
    const body = within(canvasElement.ownerDocument.body);
    await expect(
      await body.findByText(
        "Couldn't load projects. Check your connection and try again."
      )
    ).toBeVisible();
  },
};

export const Selected: Story = {
  args: {
    value: PROJECTS[1],
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);

    await expect(canvas.getByRole("combobox")).toHaveTextContent(
      "ClosedLoop Electron"
    );
  },
};

export const ClearingSelection: Story = {
  args: {
    value: PROJECTS[1],
  },
  play: async ({ args, canvasElement }) => {
    const canvas = within(canvasElement);

    await userEvent.click(canvas.getByRole("combobox"));
    const body = within(canvasElement.ownerDocument.body);
    await userEvent.click(await body.findByText("Clear selection"));

    await expect(args.onSelect).toHaveBeenCalledWith(null);
  },
};

export const NoClear: Story = {
  args: {
    allowClear: false,
    value: PROJECTS[1],
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);

    await userEvent.click(canvas.getByRole("combobox"));
    const body = within(canvasElement.ownerDocument.body);
    await expect(await body.findByText("ClosedLoop AI")).toBeVisible();
    await expect(body.queryByText("Clear selection")).not.toBeInTheDocument();
  },
};

export const GhostTrigger: Story = {
  args: {
    value: PROJECTS[0],
    variant: "ghost",
  },
};

export const Disabled: Story = {
  args: {
    disabled: true,
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(canvas.getByRole("combobox")).toBeDisabled();
  },
};
