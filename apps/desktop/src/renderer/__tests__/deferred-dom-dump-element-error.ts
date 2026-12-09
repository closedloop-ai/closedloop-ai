import { prettyDOM } from "@testing-library/react";

export function deferredDomDumpElementError(
  message: string | null,
  container: Element
): Error {
  const error = new Error(message ?? "");
  error.name = "TestingLibraryElementError";
  let rendered: string | undefined;
  Object.defineProperty(error, "message", {
    configurable: true,
    enumerable: false,
    get() {
      rendered ??= [
        message,
        `Ignored nodes: comments, script, style\n${prettyDOM(container)}`,
      ]
        .filter(Boolean)
        .join("\n\n");
      return rendered;
    },
  });
  return error;
}
