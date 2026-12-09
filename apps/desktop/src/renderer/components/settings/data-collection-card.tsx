import {
  Card,
  CardContent,
  CardHeader,
  CardTitle,
} from "@closedloop-ai/design-system/components/ui/card";
import { useFeatureFlagEnabledOptional } from "@repo/app/shared/feature-flags/use-feature-flag-enabled";
import { GROK_SESSION_COLLECTION_FEATURE_FLAG_KEY } from "@repo/app/shared/lib/feature-flags";
import { useCallback, useEffect, useState } from "react";
import { FEATURE_FLAGS } from "../../../shared/feature-flags";
import { DESKTOP_COLLECT_GROK_ENABLED_FEATURE_FLAG_KEY } from "../../../shared/feature-flags-collection";
import {
  SettingsToggleRow,
  SettingsToggleRowSkeleton,
  useFlagToggle,
} from "./settings-flag-toggle";

const DATA_COLLECTION_FLAGS = FEATURE_FLAGS.filter(
  (flag) => flag.category === "Data Collection"
);

const DATA_COLLECTION_FLAGS_WITHOUT_GROK = DATA_COLLECTION_FLAGS.filter(
  (flag) => flag.key !== DESKTOP_COLLECT_GROK_ENABLED_FEATURE_FLAG_KEY
);

export function DataCollectionCard() {
  const collectionFlags = useFeatureFlagEnabledOptional(
    GROK_SESSION_COLLECTION_FEATURE_FLAG_KEY
  )
    ? DATA_COLLECTION_FLAGS
    : DATA_COLLECTION_FLAGS_WITHOUT_GROK;
  const [settings, setSettings] = useState<Record<string, unknown> | null>(
    null
  );
  const [loadFailed, setLoadFailed] = useState(false);
  const [errors, setErrors] = useState<Record<string, string>>({});

  useEffect(() => {
    window.desktopApi
      .getSettings()
      .then((s) => setSettings(s as Record<string, unknown>))
      .catch(() => {
        setLoadFailed(true);
      });
  }, []);

  const setError = useCallback((key: string, message: string) => {
    setErrors((prev) => {
      if (!message) {
        if (!(key in prev)) {
          return prev;
        }
        const next = { ...prev };
        delete next[key];
        return next;
      }
      return { ...prev, [key]: message };
    });
  }, []);

  const { saving, handleToggle } = useFlagToggle(
    (updated) => setSettings(updated),
    setError
  );

  const loading = settings === null && !loadFailed;

  return (
    <Card>
      <CardHeader>
        <CardTitle>Data Collection</CardTitle>
      </CardHeader>
      <CardContent>
        <p className="mb-4 text-[var(--muted-foreground)] text-sm">
          Choose which local agent tools Closedloop reads to populate your Agent
          Dashboard. Collection stays on your machine. Turn a tool off to stop
          reading its history entirely.
        </p>
        {loadFailed ? (
          <p className="text-[var(--destructive)] text-xs">
            Couldn't read your collection settings. Reopen Settings to try
            again.
          </p>
        ) : (
          <div className="space-y-3">
            {loading
              ? collectionFlags.map((flag) => (
                  <SettingsToggleRowSkeleton key={flag.key} />
                ))
              : collectionFlags.map((flag) => {
                  const raw = settings?.[flag.key];
                  const value = typeof raw === "boolean" ? raw : flag.default;
                  return (
                    <SettingsToggleRow
                      checked={value}
                      description={flag.description}
                      disabled={saving === flag.key}
                      error={errors[flag.key]}
                      key={flag.key}
                      label={flag.label}
                      onToggle={() => handleToggle(flag.key, value)}
                    />
                  );
                })}
          </div>
        )}
      </CardContent>
    </Card>
  );
}
