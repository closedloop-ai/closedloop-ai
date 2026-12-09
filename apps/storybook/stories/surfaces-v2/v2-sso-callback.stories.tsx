import { DesktopSignInProvider } from "@repo/api/src/types/desktop-authorize-url";
import { DEFAULT_API_TIMEOUT_MS } from "@repo/app/shared/api/api-timeout";
import type { Meta, StoryObj } from "@storybook/react";
import { expect, within } from "storybook/test";
import { SsoCallbackClient } from "@/app/(unauthenticated)/sso-callback/sso-callback-client";
import { env } from "@/env";
import {
  HANDSHAKE_FAILURE_TITLE,
  HANDSHAKE_WAITING_TITLE,
} from "@/lib/auth-transition-copy";
import {
  AUTH_TRANSITION_TIMEOUT_MS,
  buildSignInFallbackHref,
  GITHUB_CONNECT_REDIRECT_PARAM,
  resolveDesktopSignInProviderFromSearchParams,
  resolveGitHubConnectRedirectFromSearchParams,
} from "@/lib/github-connect-redirect";
import { AuthPage, withFastForward } from "./auth-page";

type Search = Record<string, string>;

const GITHUB_SEARCH: Search = {
  provider: DesktopSignInProvider.GitHub,
  [GITHUB_CONNECT_REDIRECT_PARAM]: "/org-test/dashboard",
};

function SsoCallbackPage({ search }: { search: Search }) {
  const fallbackRedirectUrl = resolveGitHubConnectRedirectFromSearchParams(
    search,
    env.NEXT_PUBLIC_APP_URL
  );
  return (
    <SsoCallbackClient
      fallbackRedirectUrl={fallbackRedirectUrl}
      fallbackSignInHref={buildSignInFallbackHref(fallbackRedirectUrl)}
      provider={resolveDesktopSignInProviderFromSearchParams(search)}
    />
  );
}

const meta = {
  title: "Surfaces/Sign In/SSO Callback",
  tags: ["stable"],
  render: (_args, { parameters }) => (
    <AuthPage>
      <SsoCallbackPage
        search={(parameters.search as Search | undefined) ?? GITHUB_SEARCH}
      />
    </AuthPage>
  ),
  parameters: {
    layout: "fullscreen",
    controls: { disable: true },
  },
} satisfies Meta;

export default meta;

type Story = StoryObj<typeof meta>;

export const Default: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(
      await canvas.findByRole("heading", { name: HANDSHAKE_WAITING_TITLE })
    ).toBeInTheDocument();
  },
};

export const Google: Story = {
  parameters: {
    search: { ...GITHUB_SEARCH, provider: DesktopSignInProvider.Google },
  },
};

export const Stalled: Story = {
  decorators: [withFastForward([AUTH_TRANSITION_TIMEOUT_MS])],
  play: async ({ canvasElement }) => {
    const panel = within(await within(canvasElement).findByRole("status"));
    await expect(await panel.findByRole("link")).toBeInTheDocument();
  },
};

export const Unanswered: Story = {
  decorators: [
    withFastForward([AUTH_TRANSITION_TIMEOUT_MS, DEFAULT_API_TIMEOUT_MS]),
  ],
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(
      await canvas.findByRole("heading", { name: HANDSHAKE_FAILURE_TITLE })
    ).toBeInTheDocument();
  },
};
