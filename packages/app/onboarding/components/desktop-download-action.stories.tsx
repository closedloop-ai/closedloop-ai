import { Button } from "@repo/design-system/components/ui/button";
import type { Meta, StoryObj } from "@storybook/react";
import {
  DEFAULT_DESKTOP_DOWNLOAD_HREFS,
  DesktopOs,
  DetectedPlatform,
} from "../lib/desktop-platform-availability";
import { DesktopDownloadAction } from "./desktop-download-action";

const meta: Meta<typeof DesktopDownloadAction> = {
  args: {
    downloadHrefs: DEFAULT_DESKTOP_DOWNLOAD_HREFS,
    noInstallerAction: (
      <Button className="w-full" size="lg" variant="outline">
        Download desktop app
      </Button>
    ),
    onDownload: () => {},
    postInstallAction: (
      <Button className="w-full" size="lg">
        Continue
      </Button>
    ),
  },
  argTypes: {
    detectedOs: {
      control: "select",
      description: "What the platform read answered. `null` is 'not yet read'.",
      options: [
        null,
        DesktopOs.Mac,
        DesktopOs.Windows,
        DesktopOs.Linux,
        DetectedPlatform.Unrecognized,
      ],
    },
    downloaded: {
      control: "boolean",
      description: "Whether this reader already took an installer.",
    },
    downloadHrefs: {
      control: "object",
      description:
        "Installer URL per platform, host-owned. Every entry may be null.",
    },
  },
  component: DesktopDownloadAction,
  decorators: [
    (Story) => (
      <div className="mx-auto w-full max-w-sm py-8">
        <Story />
      </div>
    ),
  ],
  tags: ["deprecated", "autodocs"],
  title: "Composites v1.0/Onboarding/Desktop Download Action",
};

export default meta;

type Story = StoryObj<typeof DesktopDownloadAction>;

export const MacInstaller: Story = {
  args: { detectedOs: DesktopOs.Mac, downloaded: false },
};

export const MacInstalled: Story = {
  args: { detectedOs: DesktopOs.Mac, downloaded: true },
};

export const WindowsInstallerGap: Story = {
  args: { detectedOs: DesktopOs.Windows, downloaded: false },
};

export const LinuxInstaller: Story = {
  args: { detectedOs: DesktopOs.Linux, downloaded: false },
};

export const UnrecognizedPlatform: Story = {
  args: { detectedOs: DetectedPlatform.Unrecognized, downloaded: false },
};

export const UnrecognizedWithNoInstallerAnywhere: Story = {
  args: {
    detectedOs: DetectedPlatform.Unrecognized,
    downloaded: false,
    downloadHrefs: {
      [DesktopOs.Linux]: null,
      [DesktopOs.Mac]: null,
      [DesktopOs.Windows]: null,
    },
  },
};

export const BeforeDetectionAnswers: Story = {
  args: { detectedOs: null, downloaded: false },
};
