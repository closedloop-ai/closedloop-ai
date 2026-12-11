"use client";

import { GoogleGlyph } from "@repo/design-system/components/ui/brand-icons";
import { Button } from "@repo/design-system/components/ui/button";
import { Input } from "@repo/design-system/components/ui/input";
import { Loader2, Mail } from "lucide-react";
import { type FormEvent, useState } from "react";
import { GitHubLogo } from "../../shared/feature-flags/github-logo";

export type AuthMethod = "github" | "google" | "email";

type AuthMethodsProps = {
  onSelect: (method: AuthMethod, email?: string) => void;
  pendingMethod?: AuthMethod | null;
  emailCtaLabel?: string;
};

export function AuthMethods({
  onSelect,
  pendingMethod = null,
  emailCtaLabel = "Continue with email",
}: AuthMethodsProps) {
  const [email, setEmail] = useState("");
  const busy = pendingMethod !== null;
  const canSubmitEmail = email.trim().length > 0;

  const submitEmail = (event: FormEvent) => {
    event.preventDefault();
    if (canSubmitEmail) {
      onSelect("email", email.trim());
    }
  };

  return (
    <div className="flex flex-col gap-3">
      <Button
        aria-busy={pendingMethod === "github"}
        className="w-full"
        disabled={busy}
        onClick={() => onSelect("github")}
        size="lg"
        type="button"
      >
        {pendingMethod === "github" ? (
          <Loader2 className="animate-spin" />
        ) : (
          <GitHubLogo />
        )}
        Continue with GitHub
      </Button>

      <div className="flex items-center gap-3 text-[11.5px] text-muted-foreground">
        <span className="h-px flex-1 bg-border" />
        or
        <span className="h-px flex-1 bg-border" />
      </div>

      <Button
        aria-busy={pendingMethod === "google"}
        className="w-full"
        disabled={busy}
        onClick={() => onSelect("google")}
        size="lg"
        type="button"
        variant="outline"
      >
        {pendingMethod === "google" ? (
          <Loader2 className="animate-spin" />
        ) : (
          <GoogleGlyph />
        )}
        Continue with Google
      </Button>

      <form className="flex flex-col gap-3" onSubmit={submitEmail}>
        <Input
          aria-label="Email address"
          autoComplete="email"
          disabled={busy}
          onChange={(event) => setEmail(event.target.value)}
          placeholder="you@company.com"
          type="email"
          value={email}
        />
        <Button
          aria-busy={pendingMethod === "email"}
          className="w-full"
          disabled={busy || !canSubmitEmail}
          size="lg"
          type="submit"
          variant="secondary"
        >
          {pendingMethod === "email" ? (
            <Loader2 className="animate-spin" />
          ) : (
            <Mail />
          )}
          {emailCtaLabel}
        </Button>
      </form>
    </div>
  );
}
