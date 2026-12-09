import {
  Alert,
  AlertDescription,
  AlertTitle,
} from "@repo/design-system/components/ui/alert";
import type { Meta, StoryObj } from "@storybook/react";
import {
  AlertCircle,
  AlertTriangle,
  CheckCircle,
  Info as InfoIcon,
} from "lucide-react";

const meta = {
  title: "Primitives v1.0/Feedback & Status/Alert",
  component: Alert,
  tags: ["deprecated", "autodocs"],
  argTypes: {
    variant: {
      options: [
        "default",
        "destructive",
        "error",
        "warning",
        "info",
        "success",
      ],
      control: { type: "radio" },
    },
  },
  args: {
    variant: "default",
  },
  render: (args) => (
    <Alert {...args}>
      <AlertTitle>Heads up!</AlertTitle>
      <AlertDescription>
        You can add components to your app using the cli.
      </AlertDescription>
    </Alert>
  ),
} satisfies Meta<typeof Alert>;

export default meta;

type Story = StoryObj<typeof meta>;
export const Default: Story = {};

export const Destructive: Story = {
  render: (args) => (
    <Alert {...args}>
      <AlertCircle className="h-4 w-4" />
      <AlertTitle>Error</AlertTitle>
      <AlertDescription>
        Your session has expired. Please log in again.
      </AlertDescription>
    </Alert>
  ),
  args: {
    variant: "destructive",
  },
};

export const ErrorAlert: Story = {
  render: (args) => (
    <Alert {...args}>
      <AlertCircle className="h-4 w-4" />
      <AlertTitle>Something went wrong</AlertTitle>
      <AlertDescription>
        We couldn't load your data. Please try again.
      </AlertDescription>
    </Alert>
  ),
  args: {
    variant: "error",
  },
};

export const Warning: Story = {
  render: (args) => (
    <Alert {...args}>
      <AlertTriangle className="h-4 w-4" />
      <AlertTitle>Heads up</AlertTitle>
      <AlertDescription>
        This action can't be undone once confirmed.
      </AlertDescription>
    </Alert>
  ),
  args: {
    variant: "warning",
  },
};

export const InfoAlert: Story = {
  render: (args) => (
    <Alert {...args}>
      <InfoIcon className="h-4 w-4" />
      <AlertTitle>Good to know</AlertTitle>
      <AlertDescription>
        Changes are saved automatically as you edit.
      </AlertDescription>
    </Alert>
  ),
  args: {
    variant: "info",
  },
};

export const Success: Story = {
  render: (args) => (
    <Alert {...args}>
      <CheckCircle className="h-4 w-4" />
      <AlertTitle>All set</AlertTitle>
      <AlertDescription>Your changes have been saved.</AlertDescription>
    </Alert>
  ),
  args: {
    variant: "success",
  },
};
