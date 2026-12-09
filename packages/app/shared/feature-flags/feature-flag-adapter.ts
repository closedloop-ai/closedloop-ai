export type FeatureFlagAdapter = {
  useFeatureFlagEnabled: (key: string) => boolean;
  useFeatureFlagResolved?: (key: string) => boolean;
  useFeatureFlagProductionValue?: (key: string) => boolean | undefined;
};
