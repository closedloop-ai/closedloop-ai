"use client";

import type { DesktopSignInProvider } from "@repo/api/src/types/desktop-authorize-url";
import { SIGN_IN_PROVIDER_MARK } from "@repo/app/shared/components/sign-in-provider-mark";
import { Loader2 } from "lucide-react";
import { type ReactNode, useEffect, useState } from "react";

const REVEAL_DELAY_MS = 400;

type AuthTransitionPanelProps = {
  readonly title: string;
  readonly description?: string;
  readonly action?: ReactNode;
  readonly busy?: boolean;
  readonly provider?: DesktopSignInProvider;
};

export function AuthTransitionPanel({
  title,
  description,
  action,
  busy = false,
  provider,
}: AuthTransitionPanelProps) {
  const [revealed, setRevealed] = useState(false);
  const Mark = provider ? SIGN_IN_PROVIDER_MARK[provider] : null;

  useEffect(() => {
    const timeoutId = setTimeout(() => setRevealed(true), REVEAL_DELAY_MS);
    return () => clearTimeout(timeoutId);
  }, []);

  if (!revealed) {
    return null;
  }

  return (
    <div
      aria-busy={busy}
      className="fade-in-0 flex animate-in flex-col items-center gap-4 text-center duration-200"
      role="status"
    >
      {Mark ? <Mark className="size-6 text-muted-foreground" /> : null}
      <div className="flex flex-col gap-1.5">
        <h1 className="font-semibold text-2xl tracking-tight">{title}</h1>
        {description ? (
          <p className="text-muted-foreground text-sm">{description}</p>
        ) : null}
      </div>
      {busy ? (
        <Loader2
          aria-hidden="true"
          className="size-6 animate-spin text-muted-foreground"
        />
      ) : null}
      {action}
    </div>
  );
}
