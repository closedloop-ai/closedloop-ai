import {
  instrumentedPreviewDocument,
  previewDocumentForVersion,
} from "@repo/app/shell/v2/components/prototypes-preview/preview-document";
import { describe, expect, it } from "vitest";

const VERSION_DECLARATION = "let currentVersion = 8;";
const VERSION_DECLARATION_REGEX = /let currentVersion = [^;]*;/g;
const BRIDGE_SOURCE = "closedloop-prototype-bridge";
const HOST_SOURCE = "closedloop-prototype-host";

describe("instrumentedPreviewDocument", () => {
  it("declares the default version exactly once", () => {
    const matches = instrumentedPreviewDocument.match(
      VERSION_DECLARATION_REGEX
    );
    expect(matches).toEqual([VERSION_DECLARATION]);
  });

  it("carries the bridge and host message sources", () => {
    expect(instrumentedPreviewDocument).toContain(BRIDGE_SOURCE);
    expect(instrumentedPreviewDocument).toContain(HOST_SOURCE);
  });

  it("defines the three route templates", () => {
    for (const id of ["home-page", "about-page", "contact-page"]) {
      expect(instrumentedPreviewDocument).toContain(`<template id="${id}">`);
    }
  });
});

describe("previewDocumentForVersion", () => {
  it("returns the document unchanged for the default version 8", () => {
    expect(previewDocumentForVersion(8)).toBe(instrumentedPreviewDocument);
  });

  it("replaces the version declaration for other versions", () => {
    const result = previewDocumentForVersion(7);
    expect(result).toContain("let currentVersion = 7;");
    expect(result).not.toContain(VERSION_DECLARATION);
    expect(result.match(VERSION_DECLARATION_REGEX)).toEqual([
      "let currentVersion = 7;",
    ]);
  });

  it("changes only the version declaration", () => {
    const result = previewDocumentForVersion(3);
    expect(result.replace("let currentVersion = 3;", VERSION_DECLARATION)).toBe(
      instrumentedPreviewDocument
    );
  });

  it("interpolates zero and negative numbers verbatim", () => {
    expect(previewDocumentForVersion(0)).toContain("let currentVersion = 0;");
    expect(previewDocumentForVersion(-1)).toContain("let currentVersion = -1;");
  });

  it("interpolates NaN without validation", () => {
    expect(previewDocumentForVersion(Number.NaN)).toContain(
      "let currentVersion = NaN;"
    );
  });

  it("does not mutate the exported document", () => {
    previewDocumentForVersion(5);
    expect(instrumentedPreviewDocument).toContain(VERSION_DECLARATION);
  });
});
