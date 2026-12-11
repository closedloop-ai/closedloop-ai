"use client";

import { Button } from "@repo/design-system/components/ui/button";
import { cn } from "@repo/design-system/lib/utils";
import { Loader2, ShieldCheck } from "lucide-react";
import {
  GitHubConnectAction,
  type GitHubConnectPromptAction,
} from "../../github/lib/github-connect-action";
import { GITHUB_CONNECT_PROMPT_COPY } from "../../github/lib/github-connect-copy";
import { GitHubLogo } from "../../shared/feature-flags/github-logo";

const DEFAULT_GRANTS = [
  "Read pull requests, commits and files you can already reach",
  "Read your organizations and teams",
  "Attribute PR comments you post from Closedloop to you",
] as const;

type ConnectGitHubPromptProps = {
  action?: GitHubConnectPromptAction;
  onConnect: () => void;
  connecting?: boolean;
  error?: string | null;
  grants?: readonly string[];
  headingId?: string;
};

export function ConnectGitHubPrompt({
  action = GitHubConnectAction.Connect,
  onConnect,
  connecting = false,
  error = null,
  grants = DEFAULT_GRANTS,
  headingId,
}: ConnectGitHubPromptProps) {
  const copy = GITHUB_CONNECT_PROMPT_COPY[action];
  return (
    <div className="mx-auto flex w-full max-w-md flex-col items-center text-center">
      <GitHubLogo className="size-6" />
      {copy.eyebrow ? (
        <p className="mt-4 font-semibold text-primary text-xs uppercase tracking-wider">
          {copy.eyebrow}
        </p>
      ) : null}
      <h1
        className={cn(
          "font-semibold text-2xl tracking-tight",
          copy.eyebrow ? "mt-1.5" : "mt-4"
        )}
        id={headingId}
      >
        {copy.heading}
      </h1>
      <p className="mx-auto mt-2 max-w-sm text-pretty text-muted-foreground text-sm leading-relaxed">
        {copy.body}
      </p>

      <div className="mt-5 w-full rounded-xl border border-border bg-card p-4 text-left">
        <p className="font-semibold text-muted-foreground text-xs uppercase tracking-wider">
          You'll grant access to
        </p>
        <ul className="mt-2 space-y-1.5">
          {grants.map((grant) => (
            <li className="flex items-center gap-2 text-xs" key={grant}>
              <ShieldCheck className="size-3.5 shrink-0 text-success" />
              {grant}
            </li>
          ))}
        </ul>
      </div>

      <Button
        aria-busy={connecting}
        className="mt-5 w-full"
        disabled={connecting}
        onClick={onConnect}
        size="lg"
        type="button"
      >
        {connecting ? <Loader2 className="animate-spin" /> : <GitHubLogo />}
        {copy.ctaLabel}
      </Button>
      <ConnectGitHubError error={error} />
      <p className="mt-3 text-muted-foreground text-xs">{copy.footnote}</p>
    </div>
  );
}

export function ConnectGitHubError({ error }: { error: string | null }) {
  if (!error) {
    return null;
  }
  return (
    <p className="mt-3 text-destructive text-xs" role="alert">
      {error}
    </p>
  );
}
