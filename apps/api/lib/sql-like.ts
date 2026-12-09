const SQL_LIKE_ESCAPE_PATTERN = /[%_\\]/g;

export function escapeSqlLikeLiteral(value: string): string {
  return value.replace(SQL_LIKE_ESCAPE_PATTERN, "\\$&");
}

export function toSqlContainsPattern(value: string): string {
  return `%${escapeSqlLikeLiteral(value)}%`;
}
