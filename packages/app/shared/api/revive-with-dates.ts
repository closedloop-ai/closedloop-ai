import { isDateRevivalKey } from "./date-revival-keys";
import { stringOnlyDateKeysForPath } from "./endpoint-date-revival";

export function reviveWithDates(key: string, value: unknown): unknown {
  if (typeof value === "string" && isDateRevivalKey(key)) {
    const result = RegEx.isoDate.exec(value);
    if (result) {
      return new Date(value);
    }
  }
  return value;
}

const RegEx = {
  /**
   * Matches an ISO 8601 date string.
   *
   * This regex is useful for validating and parsing ISO 8601 date strings, which are commonly used in APIs and data interchange formats.
   *
   * - `^`: Anchors the match to the beginning of the string.
   * - `(\d{4})`: Matches a four-digit year.
   * - `-(\d{2})`: Matches a hyphen followed by a two-digit month.
   * - `-(\d{2})`: Matches a hyphen followed by a two-digit day.
   * - `T`: Matches the literal character "T".
   * - `(\d{2})`: Matches a two-digit hour.
   * - `:(\d{2})`: Matches a colon followed by a two-digit minute.
   * - `:(\d{2}(?:\.\d*)?)`: Matches a colon followed by a two-digit second and optional fractional seconds.
   * - `(?:Z|(\+|-)([\d|:]*))?$`: Matches either "Z" (for UTC) or a timezone offset (+ or -) followed by hours and optional minutes.
   * - `$`: Anchors the match to the end of the string.
   *
   * Examples:
   * - "2023-07-24T12:34:56Z" => matches
   * - "2023-07-24T12:34:56.789+01:00" => matches
   * - "2023-07-24" => does not match
   *
   * @type {RegExp}
   */
  isoDate:
    /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2}(?:\.\d*)?)(?:Z|(\+|-)([\d|:]*))?$/,
};

export function createDateReviver(
  requestPath: string
): (key: string, value: unknown) => unknown {
  const stringOnlyKeys = stringOnlyDateKeysForPath(requestPath);
  if (stringOnlyKeys.size === 0) {
    return reviveWithDates;
  }
  return (key: string, value: unknown): unknown =>
    stringOnlyKeys.has(key) ? value : reviveWithDates(key, value);
}
