import { vi } from "vitest";

const REAL_TO_LOCALE_STRING: (
  this: number,
  locales?: Intl.LocalesArgument,
  options?: Intl.NumberFormatOptions
) => string = Number.prototype.toLocaleString;

const RealNumberFormat = Intl.NumberFormat;

export function useGermanDefaultLocale(): void {
  vi.spyOn(Number.prototype, "toLocaleString").mockImplementation(function (
    this: number,
    locales?: Intl.LocalesArgument,
    options?: Intl.NumberFormatOptions
  ): string {
    return REAL_TO_LOCALE_STRING.call(this, locales ?? "de-DE", options);
  });
  // biome-ignore lint/complexity/useArrowFunction: production calls this with `new`, and an arrow is not constructable.
  vi.spyOn(Intl, "NumberFormat").mockImplementation(function (
    locales?: Intl.LocalesArgument,
    options?: Intl.NumberFormatOptions
  ): Intl.NumberFormat {
    return new RealNumberFormat(locales ?? "de-DE", options);
  });
}
