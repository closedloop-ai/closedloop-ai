import type { Meta, StoryObj } from "@storybook/react";
import {
  GuidedOnboardingOrganizationLogoField,
  ORGANIZATION_LOGO_TOO_LARGE_MESSAGE,
} from "./guided-onboarding-organization-logo-field";

const STAGED_LOGO_FILE = new File(
  [
    Uint8Array.from(
      atob(
        "iVBORw0KGgoAAAANSUhEUgAAABAAAAAQCAIAAACQkWg2AAAAJklEQVR4nGN4hgTkkAAucYZBqIEYRcjig1ED7UOJ9hpoH0o01wAAVguGEIh6FC8AAAAASUVORK5CYII="
      ),
      (character) => character.charCodeAt(0)
    ),
  ],
  "example-organization-mark.png",
  {
    type: "image/png",
  }
);

const meta: Meta<typeof GuidedOnboardingOrganizationLogoField> = {
  args: {
    logoError: null,
    logoUploadAvailable: true,
    logoUploadConfirmed: false,
    logoUploading: false,
    onFileSelected: () => {
      return Promise.resolve();
    },
    stagedLogoFile: null,
  },
  component: GuidedOnboardingOrganizationLogoField,
  decorators: [
    (Story) => (
      <div className="mx-auto w-full max-w-2xl py-8">
        <Story />
      </div>
    ),
  ],
  tags: ["deprecated", "autodocs"],
  title: "Composites v1.0/Onboarding/Guided Onboarding Organization Logo Field",
};

export default meta;

type Story = StoryObj<typeof GuidedOnboardingOrganizationLogoField>;

export const Empty: Story = {};

export const Uploading: Story = {
  args: { logoUploading: true },
};

export const Staged: Story = {
  args: { stagedLogoFile: STAGED_LOGO_FILE },
};

export const UploadConfirmed: Story = {
  args: { logoUploadConfirmed: true },
};

export const Rejected: Story = {
  args: { logoError: ORGANIZATION_LOGO_TOO_LARGE_MESSAGE },
};

export const UploadUnavailable: Story = {
  args: { logoUploadAvailable: false },
};

export const ExistingLogoWithoutUpload: Story = {
  args: {
    logoUploadAvailable: false,
    newOrganizationLogo: <span className="font-semibold text-lg">EO</span>,
  },
};
