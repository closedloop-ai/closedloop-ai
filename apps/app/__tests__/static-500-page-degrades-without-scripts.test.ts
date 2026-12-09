import { join } from "node:path";
import { createPagesMapping } from "next/dist/build/route-discovery";
import AppError from "next/dist/client/components/builtin/app-error";
import { findPagesDir } from "next/dist/lib/find-pages-dir";
import type { PAGE_TYPES } from "next/dist/lib/page-types";
import { UNDERSCORE_GLOBAL_ERROR_ROUTE_ENTRY } from "next/dist/shared/lib/entry-constants";
import { describe, expect, it } from "vitest";

const JSX_EVENT_HANDLER_PROP = /^on[A-Z]/;
const BUILT_IN_APP_ERROR_MODULE = /builtin[/\\]app-error\.js$/;
const APP_ROOT = join(import.meta.dirname, "..");
const APP_PAGES_TYPE = "app" as PAGE_TYPES;

type ElementNode = {
  type: unknown;
  props: Record<string, unknown>;
};

type FunctionComponent = (props: Record<string, unknown>) => unknown;

describe("the static 500 document Next serves under the enforcing CSP", () => {
  it("is the built-in app-error component, not the runtime global-error", async () => {
    const { pagesDir, appDir } = findPagesDir(APP_ROOT);
    expect(pagesDir).toBeUndefined();

    const mapping = await createPagesMapping({
      isDev: false,
      pageExtensions: ["tsx", "ts"],
      pagePaths: [],
      pagesType: APP_PAGES_TYPE,
      pagesDir,
      appDir,
      appDirOnly: pagesDir === undefined,
    });

    expect(mapping[UNDERSCORE_GLOBAL_ERROR_ROUTE_ENTRY]).toMatch(
      BUILT_IN_APP_ERROR_MODULE
    );
  });

  it("offers exactly one control: an enabled submit inside a form that re-requests this url as a GET", () => {
    const nodes = flattenElements(AppError());
    const forms = nodes.filter((node) => node.type === "form");

    expect(forms).toHaveLength(1);
    expect(nodes.filter((node) => node.type === "button")).toHaveLength(1);
    expect(nodes.filter((node) => node.type === "a")).toHaveLength(0);

    expect(forms[0]?.props.action).toBeUndefined();
    expect(forms[0]?.props.method).toBeUndefined();

    const submits = flattenElements(forms[0]).filter(
      (node) => node.type === "button"
    );

    expect(submits).toHaveLength(1);
    expect(submits[0]?.props.type).toBe("submit");
    expect(submits[0]?.props.disabled).toBeFalsy();
  });

  it("attaches no event handler anywhere in that document", () => {
    expect(eventHandlerPropsIn(AppError())).toEqual([]);
  });

  it("finds handlers when a document has them", () => {
    const withHandler = {
      type: "div",
      props: {
        children: { type: "button", props: { onClick: () => undefined } },
      },
    };

    expect(eventHandlerPropsIn(withHandler)).toEqual(["onClick"]);
  });

  it("finds a handler a component hides one level down", () => {
    const Reload = () => ({
      type: "button",
      props: { onClick: () => undefined },
    });
    const withComponent = {
      type: "div",
      props: { children: { type: Reload, props: {} } },
    };

    expect(eventHandlerPropsIn(withComponent)).toEqual(["onClick"]);
  });

  it("refuses an element it cannot walk rather than calling it a leaf", () => {
    expect(() =>
      flattenElements({ type: Symbol.for("react.memo"), props: {} })
    ).toThrow("cannot walk element type");
  });
});

function eventHandlerPropsIn(node: unknown): string[] {
  return flattenElements(node).flatMap((element) =>
    Object.keys(element.props).filter((prop) =>
      JSX_EVENT_HANDLER_PROP.test(prop)
    )
  );
}

function flattenElements(node: unknown): ElementNode[] {
  if (Array.isArray(node)) {
    return node.flatMap((child) => flattenElements(child));
  }
  if (!isElementNode(node)) {
    return [];
  }
  if (isFunctionComponent(node.type)) {
    return [node, ...flattenElements(node.type(node.props))];
  }
  if (typeof node.type !== "string") {
    throw new Error(
      `cannot walk element type ${String(node.type)} in the static 500 document`
    );
  }
  return [node, ...flattenElements(node.props.children)];
}

function isElementNode(value: unknown): value is ElementNode {
  return (
    typeof value === "object" &&
    value !== null &&
    "type" in value &&
    "props" in value &&
    typeof (value as ElementNode).props === "object" &&
    (value as ElementNode).props !== null
  );
}

function isFunctionComponent(value: unknown): value is FunctionComponent {
  return typeof value === "function";
}
