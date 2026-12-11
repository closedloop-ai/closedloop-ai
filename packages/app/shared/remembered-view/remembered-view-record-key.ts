export const OWN_RECORD_KEY_SUFFIX = ":remembered-view";

export function ownRecordKey(scopedBaseKey: string): string {
  return `${scopedBaseKey}${OWN_RECORD_KEY_SUFFIX}`;
}
