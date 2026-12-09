"use client";

import {
  SessionFrustrationErrorState,
  SessionFrustrationLoadingState,
  SessionFrustrationToggleCard,
} from "@repo/app/settings/components/session-frustration-card";
import {
  useFrustrationSetting,
  useSetFrustrationSetting,
} from "@repo/app/settings/hooks/use-frustration-setting";

type SessionFrustrationCardProperties = {
  isAdmin: boolean;
};

export function SessionFrustrationCard({
  isAdmin,
}: Readonly<SessionFrustrationCardProperties>) {
  const settingQuery = useFrustrationSetting();
  const setSetting = useSetFrustrationSetting();

  if (!isAdmin) {
    return null;
  }

  if (settingQuery.error) {
    return (
      <SessionFrustrationErrorState message={settingQuery.error.message} />
    );
  }

  if (settingQuery.data === undefined) {
    return <SessionFrustrationLoadingState />;
  }

  return (
    <SessionFrustrationToggleCard
      checked={settingQuery.data.calculateSessionFrustration ?? false}
      hasSaveError={setSetting.isError}
      isSaving={setSetting.isPending}
      onToggle={(checked: boolean) => setSetting.mutate(checked)}
    />
  );
}
