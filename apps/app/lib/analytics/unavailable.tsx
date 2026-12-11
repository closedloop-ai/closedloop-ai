import { NO_VALUE } from "@/lib/analytics/format";

export function UnavailableValue({ reason }: { readonly reason: string }) {
  return (
    <div className="space-y-2">
      <div
        aria-hidden="true"
        className="font-normal text-3xl text-muted-foreground tracking-tight"
      >
        {NO_VALUE}
      </div>
      <p className="text-muted-foreground text-sm">{reason}</p>
    </div>
  );
}

export function WidgetUnavailable({ reason }: { readonly reason: string }) {
  return (
    <p className="text-muted-foreground text-sm">
      <span aria-hidden="true" className="mr-2">
        {NO_VALUE}
      </span>
      {reason}
    </p>
  );
}
