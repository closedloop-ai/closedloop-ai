import { ThemeProvider } from "@closedloop-ai/design-system/providers/theme";
import { render } from "@testing-library/react";
import { describe, expect, it } from "vitest";

describe("ThemeProvider client render", () => {
  it("types the client-created theme script as a JSON data block", () => {
    render(
      <ThemeProvider>
        <span />
      </ThemeProvider>
    );

    const scripts = document.querySelectorAll("script");
    expect(scripts).toHaveLength(1);
    expect(scripts[0]).toHaveAttribute("type", "application/json");
  });

  it("still applies the resolved theme class on the client", () => {
    render(
      <ThemeProvider>
        <span />
      </ThemeProvider>
    );

    expect(document.documentElement).toHaveClass("light");
    expect(document.documentElement).not.toHaveClass("dark");
  });
});
