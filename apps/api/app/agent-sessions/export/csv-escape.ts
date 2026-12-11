const CSV_FORMULA_PREFIX_PATTERN = /^\s*[=+\-@\t\r]/;

const CSV_QUOTED_VALUE_PATTERN = /[",\r\n]/;

export function escapeCsvValue(value: string | number): string {
  let text = String(value);
  if (CSV_FORMULA_PREFIX_PATTERN.test(text)) {
    text = `'${text}`;
  }
  if (CSV_QUOTED_VALUE_PATTERN.test(text)) {
    return `"${text.replaceAll('"', '""')}"`;
  }
  return text;
}
