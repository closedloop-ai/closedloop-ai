import dynamic from "next/dynamic";
import type { DesktopBootstrapBrowserRun } from "@/lib/desktop-bootstrap-run";
import { DesktopBootstrapSignUpGate } from "../sign-up/desktop-bootstrap-sign-up-gate";

const SignIn = dynamic(() =>
  import("@repo/auth/components/sign-in").then((mod) => mod.SignIn)
);

export function SignInPageContent({
  browserRun,
}: {
  readonly browserRun: DesktopBootstrapBrowserRun | null;
}) {
  return (
    <DesktopBootstrapSignUpGate browserRun={browserRun}>
      <SignIn />
    </DesktopBootstrapSignUpGate>
  );
}
