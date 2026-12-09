const WHERE_CLAUSE_PATTERN = /\bWHERE\b([\s\S]*)$/;

export type RenderedSqlStatement = {
  readonly strings?: readonly string[];
  readonly text: string;
  readonly values: readonly unknown[];
};

export function renderSql(statement: RenderedSqlStatement): string {
  const segments = statement.strings ?? statement.text.split("?");
  if (segments.length - 1 !== statement.values.length) {
    throw new Error(
      `cannot render: ${segments.length - 1} placeholders for ${statement.values.length} values`
    );
  }
  return segments.reduce(
    (rendered, segment, index) =>
      index === 0
        ? segment
        : `${rendered}${JSON.stringify(statement.values[index - 1])}${segment}`,
    ""
  );
}

export function renderedWhereClause(
  statement: RenderedSqlStatement | undefined
): string {
  if (!statement) {
    return "";
  }
  return (WHERE_CLAUSE_PATTERN.exec(renderSql(statement))?.[1] ?? "").trim();
}
