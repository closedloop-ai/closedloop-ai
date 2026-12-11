import {
  ARTIFACT_VERSION_BACK_TO_LATEST,
  ARTIFACT_VERSION_READ_ONLY_NOTE,
  ArtifactVersionControl,
  remoteVersionPublishedMessage,
} from "@repo/app/documents/components/detail-design/artifact-version-control";
import { restoredVersionMessage } from "@repo/app/documents/components/detail-design/document-detail-design-preview";
import { toast } from "@repo/design-system/components/ui/sonner";
import type { Meta, StoryObj } from "@storybook/react";
import { useEffect, useState } from "react";
import { expect, screen, userEvent, within } from "storybook/test";

const VERSION_3 = /^v3/;

function VersionControlDemo({
  currentVersion,
  latestVersion,
}: Readonly<{ currentVersion: number; latestVersion: number }>) {
  const [version, setVersion] = useState(currentVersion);
  const [latest, setLatest] = useState(latestVersion);
  useEffect(() => {
    setVersion(currentVersion);
    setLatest(latestVersion);
  }, [currentVersion, latestVersion]);
  return (
    <div className="flex justify-end p-4">
      <ArtifactVersionControl
        currentVersion={version}
        latestVersion={latest}
        onRestore={() => {
          const restored = latest + 1;
          toast.success(restoredVersionMessage(version, restored));
          setLatest(restored);
          setVersion(restored);
        }}
        onVersionChange={setVersion}
      />
    </div>
  );
}

const meta = {
  title: "Composites/Artifacts/Documents/Document Detail/Version Control",
  tags: ["preview"],
  component: VersionControlDemo,
  args: { currentVersion: 5, latestVersion: 5 },
  argTypes: {
    currentVersion: {
      control: { type: "number", min: 1 },
      description: "The version on screen; below the newest it is read-only.",
    },
    latestVersion: {
      control: { type: "number", min: 1 },
      description: "The newest version; 1 disables the dropdown.",
    },
  },
  parameters: { layout: "fullscreen" },
} satisfies Meta<typeof VersionControlDemo>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Default: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(
      canvas.getByRole("button", { name: "Select version" })
    ).toHaveTextContent("v5");
    await expect(
      canvas.queryByText(ARTIFACT_VERSION_READ_ONLY_NOTE)
    ).not.toBeInTheDocument();
  },
};

export const ChoosingAnOlderVersion: Story = {
  play: async ({ canvasElement, step }) => {
    const canvas = within(canvasElement);
    await step("Choose v3 from the dropdown", async () => {
      await userEvent.click(
        canvas.getByRole("button", { name: "Select version" })
      );
      await userEvent.click(
        await screen.findByRole("menuitem", { name: VERSION_3 })
      );
    });
    await expect(
      canvas.getByRole("button", { name: "Select version" })
    ).toHaveTextContent("v3");
    await expect(
      canvas.getByText(ARTIFACT_VERSION_READ_ONLY_NOTE)
    ).toBeVisible();
    await expect(
      canvas.getByRole("button", { name: ARTIFACT_VERSION_BACK_TO_LATEST })
    ).toBeEnabled();
    await expect(
      canvas.getByRole("button", { name: "Restore Version" })
    ).toBeEnabled();
  },
};

export const OlderVersion: Story = {
  args: { currentVersion: 3 },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(
      canvas.getByText(ARTIFACT_VERSION_READ_ONLY_NOTE)
    ).toBeVisible();
    await expect(
      canvas.getByRole("button", { name: ARTIFACT_VERSION_BACK_TO_LATEST })
    ).toBeEnabled();
    await expect(
      canvas.getByRole("button", { name: "Restore Version" })
    ).toBeEnabled();
  },
};

export const ReturningToLatest: Story = {
  args: { currentVersion: 3 },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await userEvent.click(
      canvas.getByRole("button", { name: ARTIFACT_VERSION_BACK_TO_LATEST })
    );
    await expect(
      canvas.getByRole("button", { name: "Select version" })
    ).toHaveTextContent("v5");
    await expect(
      canvas.queryByText(ARTIFACT_VERSION_READ_ONLY_NOTE)
    ).not.toBeInTheDocument();
  },
};

export const Restored: Story = {
  args: { currentVersion: 3 },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await userEvent.click(
      canvas.getByRole("button", { name: "Restore Version" })
    );
    await expect(
      (await screen.findAllByText(restoredVersionMessage(3, 6)))[0]
    ).toBeVisible();
    await expect(
      canvas.getByRole("button", { name: "Select version" })
    ).toHaveTextContent("v6");
  },
};

export const NewVersionPublished: Story = {
  args: { currentVersion: 6, latestVersion: 6 },
  play: async () => {
    toast(remoteVersionPublishedMessage(6));
    await expect(
      (await screen.findAllByText(remoteVersionPublishedMessage(6)))[0]
    ).toBeVisible();
  },
};

export const SingleVersion: Story = {
  args: { currentVersion: 1, latestVersion: 1 },
  play: async ({ canvasElement }) => {
    await expect(
      within(canvasElement).getByRole("button", { name: "Version" })
    ).toBeDisabled();
  },
};

export const Dark: Story = {
  args: { currentVersion: 3 },
  globals: { theme: "dark" },
};
