import dynamic from "next/dynamic";
import type { DesktopBootstrapBrowserRun } from "@/lib/desktop-bootstrap-run";
import { DesktopBootstrapSignUpGate } from "./desktop-bootstrap-sign-up-gate";

const SignUp = dynamic(() =>
  import("@repo/auth/components/sign-up").then((mod) => mod.SignUp)
);

export function SignUpPageContent({
  browserRun,
}: {
  readonly browserRun: DesktopBootstrapBrowserRun | null;
}) {
  return (
    <DesktopBootstrapSignUpGate browserRun={browserRun}>
      <SignUp />
    </DesktopBootstrapSignUpGate>
  );
}
