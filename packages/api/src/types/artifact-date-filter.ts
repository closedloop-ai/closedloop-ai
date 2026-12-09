export const ArtifactDateField = {
  CreatedAt: "CREATED_AT",
  UpdatedAt: "UPDATED_AT",
} as const;
export type ArtifactDateField =
  (typeof ArtifactDateField)[keyof typeof ArtifactDateField];

export type ArtifactDateWindow = {
  field: ArtifactDateField;
  from: Date;
  to: Date;
};

export type ArtifactDateWindowParams = {
  dateField?: ArtifactDateField;
  dateFrom?: Date;
  dateTo?: Date;
};

export function resolveArtifactDateWindow(
  params: ArtifactDateWindowParams
): ArtifactDateWindow | undefined {
  const { dateField, dateFrom, dateTo } = params;
  if (
    dateField === undefined ||
    dateFrom === undefined ||
    dateTo === undefined
  ) {
    return undefined;
  }
  return { field: dateField, from: dateFrom, to: dateTo };
}
