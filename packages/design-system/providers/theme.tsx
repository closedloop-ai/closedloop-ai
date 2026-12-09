"use client";

import { ThemeProvider as BaseThemeProvider } from "next-themes";
import type { FC, ReactNode, ScriptHTMLAttributes } from "react";

type ThemeProviderProperties = {
  children: ReactNode;
  themes?: string[];
  forcedTheme?: string;
  nonce?: string;
  enableSystem?: boolean;
  disableTransitionOnChange?: boolean;
  enableColorScheme?: boolean;
  storageKey?: string;
  defaultTheme?: string;
  attribute?: string | string[];
  value?: Record<string, string>;
};

type NextThemeProviderProperties = ThemeProviderProperties & {
  scriptProps?: ScriptHTMLAttributes<HTMLScriptElement>;
};

const NextThemeProvider =
  BaseThemeProvider as unknown as FC<NextThemeProviderProperties>;

export const ThemeProvider = ({
  children,
  ...properties
}: ThemeProviderProperties) => (
  <NextThemeProvider
    attribute="class"
    defaultTheme="system"
    disableTransitionOnChange
    enableSystem
    {...properties}
    scriptProps={clientScriptProps}
  >
    {children}
  </NextThemeProvider>
);

const clientScriptProps: NextThemeProviderProperties["scriptProps"] =
  typeof window === "undefined" ? undefined : { type: "application/json" };
