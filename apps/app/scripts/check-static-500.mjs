import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { isDeepStrictEqual } from "node:util";
import { JSDOM } from "jsdom";

const EXPECTED_PAGES_MANIFEST = { "/500": "pages/500.html" };
const INTERACTIVE_ELEMENTS =
  "a[href], button, input, select, textarea, [contenteditable], [tabindex]";
const SUBMISSION_OVERRIDES = ["action", "method", "formaction", "formmethod"];
const EVENT_HANDLER_ATTRIBUTE = /^on/i;
const JAVASCRIPT_URL = /^\s*javascript:/i;
const EXPECTED_SCRIPT_COUNT = 19;
const EXPECTED_NONCED_SCRIPT_COUNT = 0;

function readOptional(filePath, findings) {
  try {
    return readFileSync(filePath);
  } catch (error) {
    if (error?.code === "ENOENT") {
      findings.push(
        `${filePath} no longer exists — ISS-10063's acceptance no longer holds, re-measure before changing this check`
      );
      return null;
    }
    throw error;
  }
}

export function inspectStatic500(serverDir) {
  const findings = [];

  const manifestRaw = readOptional(
    path.join(serverDir, "pages-manifest.json"),
    findings
  );
  if (manifestRaw !== null) {
    const manifest = JSON.parse(manifestRaw.toString("utf8"));
    if (!isDeepStrictEqual(manifest, EXPECTED_PAGES_MANIFEST)) {
      findings.push(
        `pages-manifest.json is ${JSON.stringify(manifest)}, expected ${JSON.stringify(EXPECTED_PAGES_MANIFEST)}`
      );
    }
  }

  const page = readOptional(
    path.join(serverDir, "pages", "500.html"),
    findings
  );
  const globalError = readOptional(
    path.join(serverDir, "app", "_global-error.html"),
    findings
  );
  if (page !== null && globalError !== null && !page.equals(globalError)) {
    findings.push(
      "pages/500.html is no longer a copy of app/_global-error.html"
    );
  }

  if (page === null) {
    return { findings, scripts: 0, noncedScripts: 0 };
  }

  const { document } = new JSDOM(page.toString("utf8")).window;
  findings.push(...controlFindings(document));
  const scripts = [...document.querySelectorAll("script")];
  return {
    findings,
    scripts: scripts.length,
    noncedScripts: scripts.filter((script) => script.hasAttribute("nonce"))
      .length,
  };
}

export function measurementDriftFindings(scripts, noncedScripts) {
  const findings = [];
  if (scripts !== EXPECTED_SCRIPT_COUNT) {
    findings.push(
      `script count is ${scripts}, expected ${EXPECTED_SCRIPT_COUNT} — re-measure before changing this check`
    );
  }
  if (noncedScripts !== EXPECTED_NONCED_SCRIPT_COUNT) {
    findings.push(
      `nonced script count is ${noncedScripts}, expected ${EXPECTED_NONCED_SCRIPT_COUNT} — re-measure before changing this check`
    );
  }
  return findings;
}

function controlFindings(document) {
  const findings = [];
  const forms = [...document.querySelectorAll("form")];
  const controls = [...document.querySelectorAll(INTERACTIVE_ELEMENTS)];
  const [form] = forms;
  const [control] = controls;
  const isOneEnabledSubmitInOneForm =
    forms.length === 1 &&
    controls.length === 1 &&
    control.form === form &&
    control.localName === "button" &&
    control.type === "submit" &&
    !isEffectivelyDisabled(control);
  if (!isOneEnabledSubmitInOneForm) {
    findings.push(
      `expected one enabled submit button inside one form as the only control, found ${forms.length} form(s) and ${controls.map((el) => el.outerHTML).join(", ") || "no controls"}`
    );
  }
  for (const element of [form, control].filter(Boolean)) {
    for (const name of SUBMISSION_OVERRIDES) {
      if (element.hasAttribute(name)) {
        findings.push(`<${element.localName}> sets ${name}`);
      }
    }
  }
  for (const element of document.querySelectorAll("*")) {
    for (const { name, value } of element.attributes) {
      if (EVENT_HANDLER_ATTRIBUTE.test(name) || JAVASCRIPT_URL.test(value)) {
        findings.push(`<${element.localName}> carries ${name}="${value}"`);
      }
    }
  }
  return findings;
}

function isEffectivelyDisabled(control) {
  if (control.disabled) {
    return true;
  }
  for (
    let ancestor = control.parentElement;
    ancestor;
    ancestor = ancestor.parentElement
  ) {
    if (ancestor.localName !== "fieldset" || !ancestor.disabled) {
      continue;
    }
    const firstLegend = ancestor.querySelector(":scope > legend");
    if (!firstLegend?.contains(control)) {
      return true;
    }
  }
  return false;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const serverDir =
    process.argv[2] ??
    path.join(path.dirname(fileURLToPath(import.meta.url)), "../.next/server");
  const { findings, scripts, noncedScripts } = inspectStatic500(serverDir);
  findings.push(...measurementDriftFindings(scripts, noncedScripts));
  console.log(
    `static 500 document: ${scripts} script(s), ${noncedScripts} nonced`
  );
  if (findings.length > 0) {
    console.error(
      `ISS-10063's acceptance no longer holds — re-measure before changing this check:\n- ${findings.join("\n- ")}`
    );
    process.exit(1);
  }
}
