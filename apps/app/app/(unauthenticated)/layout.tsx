import type { ReactNode } from "react";
import { resolveDesktopBootstrapBrowserRun } from "@/lib/desktop-bootstrap-run";
import { AuthLayoutContent } from "./auth-layout-content";

export default async function AuthLayout({
  children,
}: {
  readonly children: ReactNode;
}) {
  const browserRun = await resolveDesktopBootstrapBrowserRun();
  return (
    <AuthLayoutContent desktopLoginState={browserRun?.state}>
      {children}
    </AuthLayoutContent>
  );
}
