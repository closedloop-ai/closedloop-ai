import { Button } from "@closedloop-ai/design-system/components/ui/button";
import { Input } from "@closedloop-ai/design-system/components/ui/input";
import { Label } from "@closedloop-ai/design-system/components/ui/label";
import { type KeyboardEvent, useEffect, useId, useState } from "react";
import { cleanIpcError } from "../../clean-ipc-error";
import {
  getSandboxFieldFeedback,
  isSandboxValueSettledInvalid,
  usePickSandboxDirectory,
  useSandboxInspection,
} from "./gateway-profile-sandbox-field";

export function GlobalSandboxSection({
  settings,
  onSettingsChange,
}: {
  settings: Record<string, unknown> | null;
  onSettingsChange: (s: Record<string, unknown>) => void;
}) {
  const fieldId = useId();
  const headingId = useId();
  const settingsLoaded = settings !== null;
  const savedValue = (settings?.sandboxBaseDirectory as string) || "";
  const [value, setValue] = useState(savedValue);
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);

  useEffect(() => {
    if (saving) {
      return;
    }
    setValue(savedValue);
  }, [savedValue, saving]);

  const inspection = useSandboxInspection(value);
  const handleBrowse = usePickSandboxDirectory(setValue);
  const feedback = getSandboxFieldFeedback(value, inspection);

  const trimmed = value.trim();
  const isUnchanged = trimmed === savedValue.trim();
  const inspectionMatchesValue = inspection?.path === trimmed;
  const inspectionPending = trimmed.length > 0 && !inspectionMatchesValue;
  const knownInvalid =
    trimmed.length === 0 ||
    inspectionPending ||
    isSandboxValueSettledInvalid(value, inspection);

  const handleChange = (next: string) => {
    setValue(next);
    setSaved(false);
  };

  const handleSave = async () => {
    if (isUnchanged || knownInvalid) {
      return;
    }
    setSaving(true);
    setSaved(false);
    setSaveError(null);
    try {
      const updated = await window.desktopApi.updateSettings({
        sandboxBaseDirectory: trimmed,
      });
      onSettingsChange(updated as Record<string, unknown>);
      setSaved(true);
    } catch (err) {
      setSaveError(cleanIpcError(err, "Failed to update sandbox directory"));
    } finally {
      setSaving(false);
    }
  };

  const handleKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "Enter") {
      handleSave().catch(() => {});
    }
  };

  const showNotSet = settingsLoaded && savedValue.trim().length === 0;

  return (
    <section aria-labelledby={headingId} className="space-y-2 border-t pt-2">
      <div className="space-y-1">
        <h4 className="font-medium text-sm" id={headingId}>
          Sandbox Directory
        </h4>
        <p className="text-[var(--muted-foreground)] text-xs">
          Agents can only read and write inside this folder. Change it to point
          at a different project or workspace folder. A gateway profile can
          point somewhere else.
        </p>
      </div>
      <div className="space-y-1">
        <Label className="sr-only" htmlFor={fieldId}>
          Sandbox Directory
        </Label>
        <div className="flex gap-2">
          <Input
            className="flex-1 font-mono text-xs"
            disabled={saving || !settingsLoaded}
            id={fieldId}
            onChange={(e) => handleChange(e.target.value)}
            onKeyDown={handleKeyDown}
            type="text"
            value={value}
          />
          <Button
            aria-label="Browse for sandbox directory"
            className="shrink-0"
            disabled={saving || !settingsLoaded}
            onClick={handleBrowse}
            size="sm"
            type="button"
            variant="outline"
          >
            Browse
          </Button>
          <Button
            className="shrink-0"
            disabled={saving || isUnchanged || knownInvalid}
            onClick={handleSave}
            size="sm"
            type="button"
          >
            Save
          </Button>
          {saved && (
            <span
              aria-live="polite"
              className="self-center text-[var(--muted-foreground)] text-xs"
              role="status"
            >
              Saved
            </span>
          )}
        </div>
        {showNotSet && (
          <p className="text-[var(--muted-foreground)] text-xs">Not set</p>
        )}
        {feedback && (
          <p className={`text-xs ${feedback.tone}`}>{feedback.message}</p>
        )}
        {saveError && (
          <p className="text-[var(--destructive)] text-xs">{saveError}</p>
        )}
      </div>
    </section>
  );
}
