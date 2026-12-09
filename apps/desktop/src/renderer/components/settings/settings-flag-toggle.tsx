import { Skeleton } from "@closedloop-ai/design-system/components/ui/skeleton";
import { Switch } from "@closedloop-ai/design-system/components/ui/switch";
import { type ReactNode, useCallback, useState } from "react";
import { cleanIpcError } from "../../clean-ipc-error";

export function SettingsToggleRow({
  label,
  description,
  checked,
  disabled,
  onToggle,
  trailing,
  note,
  error,
}: {
  label: string;
  description: string;
  checked: boolean;
  disabled?: boolean;
  onToggle: () => void;

  trailing?: ReactNode;

  note?: ReactNode;
  error?: string | null;
}) {
  return (
    <div className="rounded border p-3">
      <div className="flex items-center justify-between">
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2">
            <p className="font-medium text-sm">{label}</p>
            {trailing}
          </div>
          <p className="mt-0.5 text-[var(--muted-foreground)] text-xs">
            {description}
          </p>
          {note}
        </div>
        <Switch
          aria-label={`Toggle ${label}`}
          checked={checked}
          className="ml-3 shrink-0"
          disabled={disabled}
          onCheckedChange={onToggle}
        />
      </div>
      {error && (
        <p className="mt-1 text-[var(--destructive)] text-xs">{error}</p>
      )}
    </div>
  );
}

export function SettingsToggleRowSkeleton() {
  return (
    <div className="flex items-center justify-between rounded border p-3">
      <div className="min-w-0 flex-1 space-y-1.5">
        <Skeleton className="h-4 w-40" />
        <Skeleton className="h-3 w-64" />
      </div>
      <Skeleton className="ml-3 h-5 w-9 shrink-0 rounded-full" />
    </div>
  );
}

export function useFlagToggle(
  onUpdated: (settings: Record<string, unknown>) => void,
  onError?: (key: string, message: string) => void
) {
  const [saving, setSaving] = useState<string | null>(null);

  const handleToggle = useCallback(
    async (key: string, currentValue: boolean) => {
      setSaving(key);
      onError?.(key, "");
      try {
        await window.desktopApi.updateSettings({ [key]: !currentValue });
        const updated = await window.desktopApi.getSettings();
        onUpdated(updated as Record<string, unknown>);
      } catch (err) {
        onError?.(key, cleanIpcError(err, "Failed to update setting"));
      }
      setSaving(null);
    },
    [onUpdated, onError]
  );

  return { saving, handleToggle };
}
