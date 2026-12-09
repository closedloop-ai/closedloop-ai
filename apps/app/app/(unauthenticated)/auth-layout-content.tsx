import { Button } from "@repo/design-system/components/ui/button";
import { Link } from "@repo/navigation/link";
import Image from "next/image";
import type { ReactNode } from "react";
import { env } from "@/env";
import { buildDesktopLoginCancelHref } from "@/lib/desktop-login-cancel";
import {
  ClerkLoadFailureNotice,
  HideWhenClerkFailed,
} from "./clerk-load-failure-notice";

type AuthLayoutContentProps = {
  readonly children: ReactNode;
  readonly desktopLoginState?: string;
};

export function AuthLayoutContent({
  children,
  desktopLoginState,
}: AuthLayoutContentProps) {
  return (
    <main className="relative grid min-h-dvh lg:grid-cols-2">
      <div className="flex min-h-dvh flex-col overflow-y-auto px-6 py-10 lg:px-10">
        <Link
          aria-label="Closedloop home"
          className="inline-flex self-start"
          href={env.NEXT_PUBLIC_WEB_URL}
        >
          <Image
            alt="Closedloop logo"
            className="dark:hidden"
            height={30}
            src="/logo.svg"
            width={200}
          />
          <Image
            alt="Closedloop logo"
            className="hidden dark:block"
            height={30}
            src="/logo-dark.svg"
            width={200}
          />
        </Link>

        <div className="flex flex-1 items-center justify-center py-8">
          <div className="flex w-full max-w-sm flex-col gap-4">
            <HideWhenClerkFailed>{children}</HideWhenClerkFailed>
            <ClerkLoadFailureNotice />
            {desktopLoginState ? (
              <Button asChild className="w-full" variant="outline">
                <Link
                  href={buildDesktopLoginCancelHref(desktopLoginState)}
                  prefetch={false}
                >
                  Cancel
                </Link>
              </Button>
            ) : null}
          </div>
        </div>
      </div>

      <div className="hidden h-full p-3 lg:block">
        <div
          className="flex h-full w-full items-end justify-end overflow-hidden rounded-2xl pl-12"
          style={{ background: "var(--brand-gradient)" }}
        >
          <Image
            alt="Closedloop product screenshot"
            className="max-h-full w-auto object-contain"
            height={920}
            priority
            src="/sign-in-screenshot.png"
            width={993}
          />
        </div>
      </div>
    </main>
  );
}
