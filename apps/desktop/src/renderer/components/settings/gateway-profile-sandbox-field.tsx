import { Button } from "@closedloop-ai/design-system/components/ui/button";
import { Input } from "@closedloop-ai/design-system/components/ui/input";
import { Label } from "@closedloop-ai/design-system/components/ui/label";
import {
  type KeyboardEvent,
  useCallback,
  useEffect,
  useId,
  useState,
} from "react";
import {
  SANDBOX_MISSING_DIRECTORY_MESSAGE,
  SANDBOX_RISKY_ROOT_MESSAGE,
} from "../../../shared/sandbox-messages.js";
import type { SandboxInspectResult } from "../../types/desktop-api";

const INSPECT_DEBOUNCE_MS = 300;

const DESTRUCTIVE_TONE = "text-[var(--destructive)]";
const MUTED_TONE = "text-[var(--muted-foreground)]";

export function ProfileSandboxField({
  value,
  onChange,
  onEnter,
  globalSandbox,
  onValidityChange,
}: {
  value: string;
  onChange: (value: string) => void;
  onEnter?: () => void;
  globalSandbox: string;
  onValidityChange?: (invalid: boolean) => void;
}) {
  const fieldId = useId();
  const inspection = useSandboxInspection(value);
  const handleBrowse = usePickSandboxDirectory(onChange);

  const handleKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "Enter") {
      onEnter?.();
    }
  };

  const feedback = getSandboxFieldFeedback(value, inspection);
  const invalid = isSandboxValueSettledInvalid(value, inspection);
  useEffect(() => {
    onValidityChange?.(invalid);
  }, [invalid, onValidityChange]);

  return (
    <div className="space-y-1 sm:col-span-2">
      <Label className="text-xs" htmlFor={fieldId}>
        Sandbox Directory
      </Label>
      <div className="flex gap-2">
        <Input
          className="font-mono text-xs"
          id={fieldId}
          onChange={(e) => onChange(e.target.value)}
          onKeyDown={handleKeyDown}
          placeholder={globalSandbox || "/Users/you/projects"}
          type="text"
          value={value}
        />
        <Button
          className="shrink-0"
          onClick={handleBrowse}
          type="button"
          variant="outline"
        >
          Browse
        </Button>
      </div>
      {feedback && (
        <p className={`text-xs ${feedback.tone}`}>{feedback.message}</p>
      )}
    </div>
  );
}

export function getSandboxFieldFeedback(
  value: string,
  inspection: SandboxInspectResult | null
): { message: string; tone: string } | null {
  if (!value.trim()) {
    return null;
  }
  if (inspection?.isRisky) {
    return { message: SANDBOX_RISKY_ROOT_MESSAGE, tone: DESTRUCTIVE_TONE };
  }
  if (inspection?.exists === false) {
    return {
      message: SANDBOX_MISSING_DIRECTORY_MESSAGE,
      tone: DESTRUCTIVE_TONE,
    };
  }
  if (inspection?.isGitRepo) {
    return {
      message:
        "This folder is itself a git repo. Its parent usually scopes a workspace of repos better.",
      tone: MUTED_TONE,
    };
  }
  return null;
}

export function useSandboxInspection(
  value: string
): SandboxInspectResult | null {
  const [inspection, setInspection] = useState<SandboxInspectResult | null>(
    null
  );

  useEffect(() => {
    const trimmed = value.trim();
    if (!trimmed) {
      setInspection(null);
      return;
    }
    let active = true;
    const timer = setTimeout(() => {
      window.desktopApi
        .inspectSandboxPath(trimmed)
        .then((result) => {
          if (active) {
            setInspection(result);
          }
        })
        .catch(() => {
          if (active) {
            setInspection(null);
          }
        });
    }, INSPECT_DEBOUNCE_MS);
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [value]);

  return inspection;
}

export function usePickSandboxDirectory(
  onChange: (value: string) => void
): () => void {
  return useCallback(() => {
    window.desktopApi
      .pickSandboxDirectory()
      .then((result) => {
        if (result) {
          onChange(result.path);
        }
      })
      .catch(() => {});
  }, [onChange]);
}

export function isSandboxValueSettledInvalid(
  value: string,
  inspection: SandboxInspectResult | null
): boolean {
  const trimmed = value.trim();
  if (!trimmed) {
    return false;
  }
  if (inspection?.path !== trimmed) {
    return false;
  }
  return inspection.isRisky === true || inspection.exists === false;
}
