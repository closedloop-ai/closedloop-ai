import { describe, expect, it } from "vitest";
import {
  centerOnSvgPoint,
  computeFitTransform,
  cropSvgToBBox,
  encodeSvgToBase64,
  MAX_SCALE,
  MIN_SCALE,
  prepareSvg,
  sanitizeSvg,
  type Transform,
  zoomAtPoint,
} from "./mermaid-viewer-utils";

const RE_RECT_WIDTH_100 = /<rect width="100"/;
const RE_MAX_WIDTH = /max-width:/;
const RE_ONLOAD_ATTR = /onload=/i;
const RE_ONERROR_ATTR = /onerror=/i;
const RE_ONCLICK_ATTR = /onclick=/i;
const RE_SCRIPT_TAG = /<script/i;
const RE_ANY_EVENT_HANDLER = /\son\w+\s*=/i;
const RE_JAVASCRIPT_URI = /(?:href|src|data)\s*=\s*["']?\s*javascript:/i;
const RE_FOREIGN_OBJECT = /<foreignobject/i;
const RE_IFRAME_TAG = /<iframe/i;
const RE_RESOURCE_OR_INTERACTIVE_TAG =
  /<(?:image|img|video|audio|source|track|picture|iframe|object|embed|form|input|button|textarea|select|a|link|base|meta)\b/i;
const RE_STYLE_URL = /url\(/i;
const RE_LABEL_LAYOUT_STYLE = /style="[^"]*table-cell/i;
const RE_EXTERNAL_CSS_URL = /url\(\s*["']?https?:/i;
const RE_AT_IMPORT = /@import/i;

function flowchartNodeLabel(text: string): string {
  return `<foreignObject width="80" height="24"><div xmlns="http://www.w3.org/1999/xhtml" style="display: table-cell; white-space: nowrap; line-height: 1.5; text-align: center;"><span class="nodeLabel "><p>${text}</p></span></div></foreignObject>`;
}

function flowchartSvg(labelText: string): string {
  return `<svg id="m1" viewBox="0 0 200 100" role="graphics-document" aria-roledescription="flowchart-v2"><style>#m1 .nodeLabel{fill:#333;}</style><g class="root"><g class="nodes"><g class="node default"><rect class="basic label-container" width="120" height="40"></rect><g class="label" transform="translate(-40,-12)">${flowchartNodeLabel(labelText)}</g></g></g></g></svg>`;
}

describe("prepareSvg", () => {
  it("extracts dims from a viewBox and rewrites width/height", () => {
    const input =
      '<svg viewBox="0 0 100 200" width="100%" style="max-width: 100px;"><rect width="100" height="200"/></svg>';
    const { html, dims } = prepareSvg(input);
    expect(dims).toEqual({ width: 100, height: 200 });
    expect(html).toContain('width="100"');
    expect(html).toContain('height="200"');
    expect(html).toMatch(RE_RECT_WIDTH_100);
  });

  it("strips max-width declarations from style attributes", () => {
    const input =
      '<svg viewBox="0 0 50 50" style="max-width: 50px; color: red;"></svg>';
    const { html } = prepareSvg(input);
    expect(html).not.toMatch(RE_MAX_WIDTH);
    expect(html).toContain("color: red");
  });

  it("adds width/height attributes when missing", () => {
    const input = '<svg viewBox="0 0 300 400"></svg>';
    const { html, dims } = prepareSvg(input);
    expect(dims).toEqual({ width: 300, height: 400 });
    expect(html).toContain('width="300"');
    expect(html).toContain('height="400"');
  });

  it("handles comma-separated viewBox values", () => {
    const input = '<svg viewBox="0,0,80,60"></svg>';
    const { dims } = prepareSvg(input);
    expect(dims).toEqual({ width: 80, height: 60 });
  });

  it("handles viewBox with a non-zero origin", () => {
    const input = '<svg viewBox="10 20 300 400"></svg>';
    const { dims } = prepareSvg(input);
    expect(dims).toEqual({ width: 300, height: 400 });
  });

  it("returns null dims when viewBox is missing", () => {
    const input = "<svg><rect/></svg>";
    const { html, dims } = prepareSvg(input);
    expect(dims).toBeNull();
    expect(html).toContain("<svg>");
    expect(html).toContain("<rect");
  });

  it("strips <script> elements from the SVG", () => {
    const input =
      '<svg viewBox="0 0 10 10"><script>alert(1)</script><rect/></svg>';
    const { html } = prepareSvg(input);
    expect(html).not.toContain("<script");
    expect(html).not.toContain("alert(1)");
    expect(html).toContain("<rect");
  });

  it("strips event-handler attributes (onload/onerror/onclick)", () => {
    const input =
      '<svg viewBox="0 0 10 10"><rect onload="evil()" onclick="evil()"/><image onerror="evil()"/></svg>';
    const { html } = prepareSvg(input);
    expect(html).not.toMatch(RE_ONLOAD_ATTR);
    expect(html).not.toMatch(RE_ONERROR_ATTR);
    expect(html).not.toMatch(RE_ONCLICK_ATTR);
    expect(html).not.toContain("evil()");
  });

  it("preserves mermaid foreignObject text while stripping active content", () => {
    const input =
      '<svg viewBox="0 0 120 80"><foreignObject x="8" y="8" width="100" height="40"><div xmlns="http://www.w3.org/1999/xhtml" onclick="evil()" style="color: #fff;"><script>bad()</script><b>Readable label</b></div></foreignObject></svg>';
    const { html } = prepareSvg(input);

    expect(html).toMatch(RE_FOREIGN_OBJECT);
    expect(html).toContain("Readable label");
    expect(html).not.toContain("<script");
    expect(html).not.toMatch(RE_ONCLICK_ATTR);
    expect(html).not.toContain("evil()");
    expect(html).not.toContain("bad()");
  });

  it("returns null dims when viewBox has fewer than 4 parts", () => {
    const input = '<svg viewBox="0 0 100"></svg>';
    const { dims } = prepareSvg(input);
    expect(dims).toBeNull();
  });

  it("returns null dims when viewBox has zero or negative dimensions", () => {
    expect(prepareSvg('<svg viewBox="0 0 0 100"></svg>').dims).toBeNull();
    expect(prepareSvg('<svg viewBox="0 0 100 -1"></svg>').dims).toBeNull();
  });
});

describe("cropSvgToBBox", () => {
  it("rewrites viewBox, width, and height to the given bbox", () => {
    const input =
      '<svg viewBox="0 0 1000 2000" width="1000" height="2000"></svg>';
    const result = cropSvgToBBox(input, {
      x: 50,
      y: 100,
      width: 400,
      height: 600,
    });
    expect(result).toContain('viewBox="50 100 400 600"');
    expect(result).toContain('width="400"');
    expect(result).toContain('height="600"');
  });
});

describe("computeFitTransform", () => {
  it("centers the diagram and applies an 8% margin when it fits both axes", () => {
    const t = computeFitTransform({ width: 100, height: 100 }, 1000, 800);
    expect(t.scale).toBeCloseTo(0.92);
    expect(t.x).toBeCloseTo(454);
    expect(t.y).toBeCloseTo(354);
  });

  it("never upscales past native (cap scale at 1 * 0.92)", () => {
    const t = computeFitTransform({ width: 50, height: 50 }, 1000, 1000);
    expect(t.scale).toBeCloseTo(0.92);
  });

  it("falls back to fit-to-width for very tall diagrams", () => {
    const t = computeFitTransform({ width: 100, height: 10_000 }, 800, 400);
    expect(t.scale).toBeCloseTo(0.92);
    expect(t.x).toBeCloseTo((800 - 100 * 0.92) / 2);
    expect(t.y).toBe(16);
  });

  it("fits to height when height is the limiting axis (but within threshold)", () => {
    const t = computeFitTransform({ width: 100, height: 300 }, 400, 200);
    expect(t.scale).toBeCloseTo(0.613, 2);
  });
});

describe("zoomAtPoint", () => {
  const current: Transform = { scale: 1, x: 0, y: 0 };

  it("clamps scale to [MIN_SCALE, MAX_SCALE]", () => {
    expect(zoomAtPoint(current, 0.01, 0, 0).scale).toBe(MIN_SCALE);
    expect(zoomAtPoint(current, 100, 0, 0).scale).toBe(MAX_SCALE);
    expect(zoomAtPoint(current, 2, 0, 0).scale).toBe(2);
  });

  it("keeps the given point fixed on screen (fixed-point identity)", () => {
    const zoomed = zoomAtPoint(current, 2, 100, 50);
    const svgXBefore = (100 - current.x) / current.scale;
    const svgYBefore = (50 - current.y) / current.scale;
    const svgXAfter = (100 - zoomed.x) / zoomed.scale;
    const svgYAfter = (50 - zoomed.y) / zoomed.scale;
    expect(svgXAfter).toBeCloseTo(svgXBefore);
    expect(svgYAfter).toBeCloseTo(svgYBefore);
  });

  it("preserves the fixed-point identity for a non-identity starting transform", () => {
    const start: Transform = { scale: 1.5, x: 40, y: -20 };
    const cx = 200;
    const cy = 120;
    const svgXBefore = (cx - start.x) / start.scale;
    const svgYBefore = (cy - start.y) / start.scale;
    const zoomed = zoomAtPoint(start, 3, cx, cy);
    const svgXAfter = (cx - zoomed.x) / zoomed.scale;
    const svgYAfter = (cy - zoomed.y) / zoomed.scale;
    expect(svgXAfter).toBeCloseTo(svgXBefore);
    expect(svgYAfter).toBeCloseTo(svgYBefore);
  });
});

describe("centerOnSvgPoint", () => {
  it("produces a translation that puts (svgX, svgY) at the container center", () => {
    const current: Transform = { scale: 2, x: 0, y: 0 };
    const result = centerOnSvgPoint(current, 50, 25, 400, 200);
    expect(result.x).toBe(100);
    expect(result.y).toBe(50);
    expect(result.scale).toBe(2);
  });
});

describe("encodeSvgToBase64", () => {
  it("round-trips ASCII", () => {
    const input = '<svg viewBox="0 0 10 10"></svg>';
    const decoded = atob(encodeSvgToBase64(input));
    expect(decoded).toBe(input);
  });

  it("round-trips UTF-8 with non-Latin-1 characters", () => {
    const input = "<svg>→ 🙂 你好</svg>";
    const binary = atob(encodeSvgToBase64(input));
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) {
      bytes[i] = binary.charCodeAt(i);
    }
    expect(new TextDecoder().decode(bytes)).toBe(input);
  });
});

describe("sanitizeSvg: flowchart foreignObject labels (FEA-2086)", () => {
  it("preserves a simple flowchart node label", () => {
    const out = sanitizeSvg(flowchartSvg("Start"));
    expect(out).toMatch(RE_FOREIGN_OBJECT);
    expect(out).toContain("Start");
    expect(out).toContain('class="nodeLabel');
  });

  it("preserves route/path-like and quoted label text", () => {
    const out = sanitizeSvg(flowchartSvg("GET /api/v1/users?id=1"));
    expect(out).toContain("GET /api/v1/users?id=1");

    const quoted = sanitizeSvg(flowchartSvg("Return &quot;data&quot;"));
    expect(quoted).toContain('Return "data"');
  });

  it("preserves every label in a multi-node flowchart", () => {
    const svg = `<svg viewBox="0 0 400 200"><g class="nodes">${[
      "Implementation fit",
      "Renderer",
      "Sanitizer",
    ]
      .map(
        (t) =>
          `<g class="node"><g class="label">${flowchartNodeLabel(t)}</g></g>`
      )
      .join("")}</g></svg>`;
    const out = sanitizeSvg(svg);
    expect(out).toContain("Implementation fit");
    expect(out).toContain("Renderer");
    expect(out).toContain("Sanitizer");
  });

  it("preserves sequence-diagram <text> labels", () => {
    const seq =
      '<svg viewBox="0 0 200 100"><text class="messageText" x="10" y="20">Login(user)</text><text class="actor" x="5" y="5">Browser</text></svg>';
    const out = sanitizeSvg(seq);
    expect(out).toContain("Login(user)");
    expect(out).toContain("Browser");
  });

  it("keeps labels through the full prepareSvg pipeline", () => {
    const { html, dims } = prepareSvg(flowchartSvg("Persist record"));
    expect(dims).toEqual({ width: 200, height: 100 });
    expect(html).toContain("Persist record");
    expect(html).toMatch(RE_FOREIGN_OBJECT);
  });
});

describe("sanitizeSvg: XSS hardening still holds with foreignObject allowed", () => {
  const payloads: ReadonlyArray<readonly [string, string]> = [
    [
      "script inside foreignObject",
      "<svg><foreignObject><div><script>alert(1)</script></div></foreignObject></svg>",
    ],
    [
      "img onerror inside foreignObject",
      '<svg><foreignObject><img src="x" onerror="alert(1)"></foreignObject></svg>',
    ],
    [
      "anchor javascript: URI",
      '<svg><foreignObject><a href="javascript:alert(1)">x</a></foreignObject></svg>',
    ],
    [
      "iframe javascript: URI",
      '<svg><foreignObject><iframe src="javascript:alert(1)"></iframe></foreignObject></svg>',
    ],
    [
      "object data javascript: URI",
      '<svg><foreignObject><object data="javascript:alert(1)"></object></foreignObject></svg>',
    ],
    [
      "nested svg re-entering script context",
      "<svg><foreignObject><svg><script>alert(1)</script></svg></foreignObject></svg>",
    ],
    [
      "details ontoggle handler",
      '<svg><foreignObject><details ontoggle="alert(1)" open></details></foreignObject></svg>',
    ],
    [
      "mutation-XSS namespace confusion",
      '<svg></p><foreignObject><math><mtext></table><div><style><a title="</style><img src=x onerror=alert(1)>"></div></foreignObject></svg>',
    ],
  ];

  for (const [name, payload] of payloads) {
    it(`neutralizes: ${name}`, () => {
      const out = sanitizeSvg(payload);
      expect(out).not.toMatch(RE_SCRIPT_TAG);
      expect(out).not.toMatch(RE_ANY_EVENT_HANDLER);
      expect(out).not.toMatch(RE_JAVASCRIPT_URI);
      expect(out).not.toContain("alert(1)");
    });
  }

  it("still strips script/event-handler/iframe from a benign-looking flowchart label", () => {
    const malicious = flowchartSvg(
      "ok<img src=x onerror=\"fetch('/steal?c='+document.cookie)\">"
    );
    const out = sanitizeSvg(malicious);
    expect(out).toContain("ok");
    expect(out).not.toMatch(RE_ANY_EVENT_HANDLER);
    expect(out).not.toMatch(RE_SCRIPT_TAG);
    expect(out).not.toMatch(RE_IFRAME_TAG);
    expect(out).not.toContain("document.cookie");
  });
});

describe("sanitizeSvg: passive resource-loading is blocked (FEA-2086 review)", () => {
  const labelBeacons: ReadonlyArray<readonly [string, string]> = [
    ["img beacon", '<img src="http://attacker.example/b.gif">'],
    [
      "svg image href",
      '<svg><image href="http://attacker.example/i.png"/></svg>',
    ],
    ["video poster", '<video poster="http://attacker.example/p.jpg"></video>'],
    ["audio src", '<audio src="http://attacker.example/a.mp3"></audio>'],
    ["img srcset", '<img srcset="http://attacker.example/s.gif 1x">'],
    ["form/input clobber", '<form><input name="x"></form>'],
    ["anchor navigation", '<a href="http://attacker.example/phish">click</a>'],
  ];

  for (const [name, injected] of labelBeacons) {
    it(`strips resource/interactive markup: ${name}`, () => {
      const out = sanitizeSvg(flowchartSvg(`label ${injected}`));
      expect(out).toMatch(RE_FOREIGN_OBJECT);
      expect(out).toContain("label");
      expect(out).not.toMatch(RE_RESOURCE_OR_INTERACTIVE_TAG);
    });
  }

  it("neutralizes a CSS url() beacon in an inline style attribute", () => {
    const out = sanitizeSvg(
      flowchartSvg(
        '<span style="color:red;background:url(http://attacker.example/s)">x</span>'
      )
    );
    expect(out).toContain("x");
    expect(out).not.toMatch(RE_STYLE_URL);
  });

  it("keeps mermaid's legitimate top-level <style> theming and label layout style", () => {
    const out = sanitizeSvg(flowchartSvg("Themed"));
    expect(out).toContain("<style>");
    expect(out).toMatch(RE_LABEL_LAYOUT_STYLE);
  });

  it("scrubs @import and external url() from a label-owned <style> element", () => {
    const out = sanitizeSvg(
      flowchartSvg(
        "<span><style>@import url(https://attacker.example/x.css);b{background:url(http://attacker.example/p)}</style>label</span>"
      )
    );
    expect(out).toContain("label");
    expect(out).not.toMatch(RE_AT_IMPORT);
    expect(out).not.toMatch(RE_EXTERNAL_CSS_URL);
  });

  it("preserves internal url(#id) references (gradients, markers, filters)", () => {
    const svg =
      '<svg><style>.edge{stroke:url(#grad1)}</style><g><path marker-end="url(#arrow)"></path><foreignObject><span>L</span></foreignObject></g></svg>';
    const out = sanitizeSvg(svg);
    expect(out).toContain("url(#grad1)");
    expect(out).toContain("url(#arrow)");
  });

  it("disables mermaid click/href node links (security trade-off)", () => {
    const out = sanitizeSvg(
      '<svg><g class="node"><a href="http://attacker.example/phish"><g class="label"><foreignObject><span>Node</span></foreignObject></g></a></g></svg>'
    );
    expect(out).toContain("Node");
    expect(out).not.toMatch(RE_RESOURCE_OR_INTERACTIVE_TAG);
  });
});
