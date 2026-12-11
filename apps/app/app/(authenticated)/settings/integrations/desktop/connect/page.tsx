import { DesktopConnectPageShell } from "@repo/app/onboarding/components/desktop-connect-page-shell";
import {
  DesktopConnectStateKind,
  getDesktopConnectStateCopy,
} from "@repo/app/onboarding/lib/desktop-connect-state";
import { Button } from "@repo/design-system/components/ui/button";
import { Link } from "@repo/navigation/link";

export default function DesktopConnectOrgRequiredPage() {
  const copy = getDesktopConnectStateCopy(DesktopConnectStateKind.OrgRequired);

  return (
    <DesktopConnectPageShell title={copy.title}>
      <p className="text-muted-foreground text-sm">{copy.description}</p>
      <div className="flex justify-end">
        <Button asChild>
          <Link href="/">Set up your organization</Link>
        </Button>
      </div>
    </DesktopConnectPageShell>
  );
}
