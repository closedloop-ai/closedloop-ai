import { buttonVariants } from "@repo/design-system/components/ui/button";
import { EmptyState } from "@repo/design-system/components/ui/empty-state";
import { Link2Off } from "lucide-react";
import { hostnameOf } from "@/lib/api-origin";

type UnreachableApiNoticeProps = {
  readonly host: string;
  readonly stableAppUrl: string;
};

export function UnreachableApiNotice({
  host,
  stableAppUrl,
}: UnreachableApiNoticeProps) {
  const stableHost = readHost(stableAppUrl);

  return (
    <main className="flex min-h-dvh flex-col items-center justify-center p-6">
      <EmptyState
        action={
          stableHost && hostnameOf(stableHost) !== hostnameOf(host) ? (
            <a className={buttonVariants()} href={stableAppUrl}>
              Open {stableHost}
            </a>
          ) : null
        }
        description={`${host} is a one-off preview build with no matching API deployment, so nothing on this page can load data.`}
        icon={Link2Off}
        title="This preview link can't reach the API"
        titleAs="h1"
      />
    </main>
  );
}

function readHost(url: string): string | null {
  try {
    return new URL(url).host;
  } catch {
    return null;
  }
}
