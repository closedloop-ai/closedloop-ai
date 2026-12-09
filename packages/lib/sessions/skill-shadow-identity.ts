export type SkillShadowEvidence = {
  resolvedSkillNames: ReadonlySet<string>;
  vouchedCommandKeys: ReadonlySet<string>;
};

export function slashKeyBareName(
  componentKey: string | null | undefined
): string | null {
  if (!componentKey?.startsWith("/")) {
    return null;
  }
  const bareName = componentKey.slice(1);
  return bareName.length > 0 ? bareName : null;
}

export function isSkillInvokedSlashKey(
  evidence: SkillShadowEvidence,
  bareName: string | null,
  componentKey: string
): boolean {
  if (!(bareName && evidence.resolvedSkillNames.has(bareName))) {
    return false;
  }
  return !evidence.vouchedCommandKeys.has(componentKey);
}

export function carriesOwnDefinitionEvidence(row: {
  definitionHash?: string | null;
  definitionContent?: string | null;
}): boolean {
  return Boolean(row.definitionHash) || Boolean(row.definitionContent?.trim());
}
