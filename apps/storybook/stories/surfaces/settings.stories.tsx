import {
  OrgPolicyEditableCard,
  OrgPolicyErrorState,
  OrgPolicyLoadingState,
  OrgPolicyUnavailableState,
} from "@repo/app/settings/components/org-policy-toggle-card";
import {
  SessionFrustrationErrorState,
  SessionFrustrationLoadingState,
  SessionFrustrationToggleCard,
} from "@repo/app/settings/components/session-frustration-card";
import { OrgPolicyFieldState } from "@repo/app/settings/lib/org-policy-toggle-state";
import { PRIMARY_NAV_DESTINATIONS } from "@repo/app/shared/lib/primary-nav-destinations";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@repo/design-system/components/ui/card";
import { Input } from "@repo/design-system/components/ui/input";
import { Label } from "@repo/design-system/components/ui/label";
import {
  Table,
  TableBody,
  TableCell,
  TableRow,
} from "@repo/design-system/components/ui/table";
import { TableChoiceCell } from "@repo/design-system/components/ui/table-cell-primitives";
import {
  Tabs,
  TabsList,
  TabsTrigger,
} from "@repo/design-system/components/ui/tabs";
import type { Meta, StoryObj } from "@storybook/react";
import { fn } from "storybook/test";
import { AppScreenShell } from "./app-shell";

const MEMBERS = [
  {
    email: "mordecai.swinburne@closedloop.ai",
    name: "Mordecai Swinburne",
    role: "Admin",
  },
  { email: "ottilie@closedloop.ai", name: "Ottilie Eastwick", role: "Owner" },
  { email: "marisol@closedloop.ai", name: "Marisol", role: "Member" },
];

const SETTINGS_TABS = [
  { label: "Profile", value: "profile" },
  { label: "Organization", value: "organization" },
  { label: "Compute & Integrations", value: "integrations" },
  { label: "API Keys", value: "api-keys" },
  { label: "Tags", value: "tags" },
] as const;

const NAV_PATHS = PRIMARY_NAV_DESTINATIONS.map(
  (destination) => destination.path
);

const SETTINGS_COPY = {
  heading: "Settings",
  description: "Manage your organization, members, and integrations.",
} as const;

const TRANSCRIPT_SEARCH_CARD_COPY = {
  description:
    "Control whether unified search can look inside AI session transcript content.",
  title: "Search session transcripts",
  toggleHelpText:
    "When on, full-text search matches the text of session transcripts, not just their titles. Transcript content can contain source code, secrets, and prompts, so this is off by default.",
  toggleId: "search-include-transcripts",
  toggleLabel: "Include transcript content in search",
} as const;

const IDLE_SAVE_STATE = {
  requested: undefined,
  isSaving: false,
  saveAlert: null,
};

const POLICY_READ_STATES = [
  "settled",
  "loading",
  "unavailable",
  "error",
] as const;
type PolicyReadState = (typeof POLICY_READ_STATES)[number];

const FRUSTRATION_READ_STATES = ["settled", "loading", "error"] as const;
type FrustrationReadState = (typeof FRUSTRATION_READ_STATES)[number];

type OrgPolicyCardCopy = {
  description: string;
  title: string;
  toggleHelpText: string;
  toggleId: string;
  toggleLabel: string;
};

function renderOrgPolicyCard(
  readState: PolicyReadState,
  checked: boolean,
  copy: OrgPolicyCardCopy
) {
  if (readState === "loading") {
    return <OrgPolicyLoadingState title={copy.title} />;
  }
  if (readState === "error") {
    return (
      <OrgPolicyErrorState
        description={copy.description}
        message="Request failed with status 500"
        title={copy.title}
        toggleHelpText={copy.toggleHelpText}
      />
    );
  }
  if (readState === "unavailable") {
    return (
      <OrgPolicyUnavailableState
        description={copy.description}
        title={copy.title}
        toggleHelpText={copy.toggleHelpText}
      />
    );
  }
  return (
    <OrgPolicyEditableCard
      description={copy.description}
      onToggle={fn()}
      saveState={IDLE_SAVE_STATE}
      state={
        checked ? OrgPolicyFieldState.Enabled : OrgPolicyFieldState.Disabled
      }
      title={copy.title}
      toggleHelpText={copy.toggleHelpText}
      toggleId={copy.toggleId}
      toggleLabel={copy.toggleLabel}
    />
  );
}

function renderFrustrationCard(
  readState: FrustrationReadState,
  checked: boolean
) {
  if (readState === "loading") {
    return <SessionFrustrationLoadingState />;
  }
  if (readState === "error") {
    return (
      <SessionFrustrationErrorState message="Request failed with status 500" />
    );
  }
  return (
    <SessionFrustrationToggleCard
      checked={checked}
      hasSaveError={false}
      isSaving={false}
      onToggle={fn()}
    />
  );
}

type SettingsScreenProps = {
  activePath?: string;
  heading?: string;
  description?: string;
  showOrganization?: boolean;
  showMembers?: boolean;
  showPrivacySignals?: boolean;
  activeTab?: (typeof SETTINGS_TABS)[number]["value"];
  memberCount?: number;
  policyReadState?: PolicyReadState;
  transcriptSearchEnabled?: boolean;
  frustrationReadState?: FrustrationReadState;
  frustrationEnabled?: boolean;
};

const SettingsSurface = ({
  activePath = "/settings",
  activeTab = "organization",
  description = SETTINGS_COPY.description,
  frustrationEnabled = false,
  frustrationReadState = "settled",
  heading = SETTINGS_COPY.heading,
  memberCount = MEMBERS.length,
  policyReadState = "settled",
  showMembers = true,
  showOrganization = true,
  showPrivacySignals = true,
  transcriptSearchEnabled = false,
}: SettingsScreenProps) => (
  <AppScreenShell activePath={activePath} breadcrumbs={["Settings"]}>
    <div className="flex min-h-0 flex-1 flex-col gap-6 p-6">
      <div>
        <h1 className="font-semibold text-2xl tracking-tight">{heading}</h1>
        <p className="text-muted-foreground">{description}</p>
      </div>

      <Tabs defaultValue={activeTab} key={activeTab}>
        <TabsList>
          {SETTINGS_TABS.map((tab) => (
            <TabsTrigger key={tab.value} value={tab.value}>
              {tab.label}
            </TabsTrigger>
          ))}
        </TabsList>
      </Tabs>

      {showOrganization ? (
        <Card>
          <CardHeader>
            <CardTitle>Organization</CardTitle>
            <CardDescription>
              How your organization appears across the product.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="grid gap-2 sm:max-w-sm">
              <Label htmlFor="org-name">Name</Label>
              <Input defaultValue="ClosedLoop" id="org-name" />
            </div>
            <div className="grid gap-2 sm:max-w-sm">
              <Label htmlFor="org-slug">URL slug</Label>
              <Input defaultValue="closedloop" id="org-slug" />
              <p className="text-muted-foreground text-xs">
                app.closedloop.ai/closedloop
              </p>
            </div>
          </CardContent>
        </Card>
      ) : null}

      {showMembers ? (
        <Card>
          <CardHeader>
            <CardTitle>Members</CardTitle>
            <CardDescription>People with access to this org.</CardDescription>
          </CardHeader>
          <CardContent className="p-0">
            <Table className="text-sm">
              <TableBody>
                {MEMBERS.slice(0, memberCount).map((member) => (
                  <TableRow className="last:border-0" key={member.email}>
                    <TableCell className="px-6 py-3">
                      <p className="font-medium">{member.name}</p>
                      <p className="text-muted-foreground text-xs">
                        {member.email}
                      </p>
                    </TableCell>
                    <TableCell className="px-6 py-3 text-right">
                      <TableChoiceCell
                        className="ml-auto"
                        label={member.role}
                      />
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </CardContent>
        </Card>
      ) : null}

      {showPrivacySignals ? (
        <div className="space-y-6">
          {renderOrgPolicyCard(
            policyReadState,
            transcriptSearchEnabled,
            TRANSCRIPT_SEARCH_CARD_COPY
          )}
          {renderFrustrationCard(frustrationReadState, frustrationEnabled)}
        </div>
      ) : null}
    </div>
  </AppScreenShell>
);

const meta = {
  title: "Surfaces v1.0/Settings",
  component: SettingsSurface,
  tags: ["deprecated", "autodocs"],
  argTypes: {
    activePath: {
      options: NAV_PATHS,
      control: { type: "select" },
      description: "Which sidebar destination renders as current.",
      table: { category: "Shell" },
    },
    activeTab: {
      options: SETTINGS_TABS.map((tab) => tab.value),
      control: { type: "radio" },
      description:
        "Which tab reads as selected. The tab bar is presentational here: every real card below lives on the Organization tab of the real page, so this surface renders them together rather than one panel per tab.",
      table: { category: "Content" },
    },
    memberCount: {
      control: { type: "number", min: 0, max: MEMBERS.length, step: 1 },
      description: "Rows listed in the members table.",
      table: { category: "Content" },
    },
    heading: { control: "text", table: { category: "Content" } },
    description: { control: "text", table: { category: "Content" } },
    showOrganization: {
      control: "boolean",
      description: "The Organization card.",
      table: { category: "Composition" },
    },
    showMembers: {
      control: "boolean",
      description: "The Members card.",
      table: { category: "Composition" },
    },
    showPrivacySignals: {
      control: "boolean",
      description:
        "The transcript-search privacy toggle, plus the frustration-signal toggle.",
      table: { category: "Composition" },
    },
    policyReadState: {
      options: POLICY_READ_STATES,
      control: { type: "radio" },
      description:
        "What the org query reports for the transcript-search card: a real value, still loading, the field missing on an older API, or a failed read.",
      table: { category: "State" },
    },
    transcriptSearchEnabled: {
      control: "boolean",
      description:
        "The server's reported value for transcript-search, once policyReadState is settled.",
      table: { category: "State" },
    },
    frustrationReadState: {
      options: FRUSTRATION_READ_STATES,
      control: { type: "radio" },
      description:
        "What the frustration-signal query reports. Settles independently of the two policy cards above, so the two can disagree on screen.",
      table: { category: "State" },
    },
    frustrationEnabled: {
      control: "boolean",
      description:
        "The server's reported value for the frustration toggle, once frustrationReadState is settled.",
      table: { category: "State" },
    },
  },
  args: {
    activePath: "/settings",
    activeTab: "organization",
    description: SETTINGS_COPY.description,
    frustrationEnabled: false,
    frustrationReadState: "settled",
    heading: SETTINGS_COPY.heading,
    memberCount: MEMBERS.length,
    policyReadState: "settled",
    showMembers: true,
    showOrganization: true,
    showPrivacySignals: true,
    transcriptSearchEnabled: false,
  },
  parameters: {
    layout: "fullscreen",
    docs: { story: { inline: false, iframeHeight: 900 } },
  },
} satisfies Meta<typeof SettingsSurface>;

export default meta;

type Story = StoryObj<typeof meta>;

export const Default: Story = {};

export const NoMembers: Story = {
  name: "No members",
  args: { memberCount: 0 },
};

export const PrivacySignalsEnabled: Story = {
  name: "Privacy signals enabled",
  args: {
    frustrationEnabled: true,
    transcriptSearchEnabled: true,
  },
};

export const PolicyLoading: Story = {
  name: "Policy loading",
  args: { policyReadState: "loading" },
};

export const PolicyUnavailable: Story = {
  name: "Policy unavailable",
  args: { policyReadState: "unavailable" },
};

export const PrivacySignalsOnly: Story = {
  name: "Privacy signals only",
  args: {
    showMembers: false,
    showOrganization: false,
  },
};
