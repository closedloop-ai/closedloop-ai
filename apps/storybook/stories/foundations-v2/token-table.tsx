"use client";

import { useEffect, useState } from "react";
import { toHex } from "./color-hex";

export function useResolvedTokens(tokenNames: readonly string[]) {
  const [values, setValues] = useState<Record<string, string>>({});

  const tokenKey = tokenNames.join(",");

  useEffect(() => {
    const names = tokenKey.length > 0 ? tokenKey.split(",") : [];

    const read = () => {
      const computed = getComputedStyle(document.documentElement);
      const next: Record<string, string> = {};
      for (const name of names) {
        next[name] = computed.getPropertyValue(`--${name}`).trim();
      }
      setValues(next);
    };

    read();

    const observer = new MutationObserver(read);
    observer.observe(document.documentElement, {
      attributeFilter: ["class"],
      attributes: true,
    });
    return () => observer.disconnect();
  }, [tokenKey]);

  return values;
}

export function FoundationsPage({
  children,
  description,
  title,
}: Readonly<{
  children: React.ReactNode;
  description: string;
  title: string;
}>) {
  return (
    <div className="mx-auto flex max-w-6xl flex-col gap-10 p-6">
      <header className="space-y-2">
        <p className="font-medium text-muted-foreground text-sm uppercase tracking-[0.2em]">
          Foundations
        </p>
        <h1 className="font-semibold text-3xl tracking-tight">{title}</h1>
        <p className="max-w-3xl text-muted-foreground text-sm">{description}</p>
      </header>
      {children}
    </div>
  );
}

export function TokenSection({
  children,
  note,
  title,
}: Readonly<{
  children: React.ReactNode;
  note?: string;
  title: string;
}>) {
  return (
    <section className="space-y-4">
      <div className="space-y-1">
        <h2 className="font-semibold text-xl tracking-tight">{title}</h2>
        {note ? <p className="text-muted-foreground text-sm">{note}</p> : null}
      </div>
      {children}
    </section>
  );
}

export function ColorSwatchGrid({
  tokens,
}: Readonly<{ tokens: readonly string[] }>) {
  const values = useResolvedTokens(tokens);

  return (
    <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
      {tokens.map((token) => {
        const value = values[token];
        return (
          <div
            className="flex items-center gap-3 rounded-lg border bg-card p-3"
            key={token}
          >
            <div
              className="size-12 shrink-0 rounded-md border"
              style={{ background: `var(--${token})` }}
            />
            <div className="min-w-0 space-y-0.5">
              <p className="truncate font-medium text-sm">--{token}</p>
              <p className="truncate font-mono text-muted-foreground text-xs">
                {value ? toHex(value) : "not set"}
              </p>
            </div>
          </div>
        );
      })}
    </div>
  );
}

export function ColorPairGrid({
  pairs,
}: Readonly<{
  pairs: readonly { readonly bg: string; readonly fg: string }[];
}>) {
  return (
    <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
      {pairs.map(({ bg, fg }) => (
        <div className="overflow-hidden rounded-lg border" key={bg}>
          <div
            className="flex h-20 items-center justify-center px-3 text-center font-medium text-sm"
            style={{
              background: `var(--${bg})`,
              color: `var(--${fg})`,
            }}
          >
            The quick brown fox
          </div>
          <div className="space-y-0.5 bg-card p-3">
            <p className="truncate font-mono text-xs">--{fg}</p>
            <p className="truncate font-mono text-muted-foreground text-xs">
              on --{bg}
            </p>
          </div>
        </div>
      ))}
    </div>
  );
}
