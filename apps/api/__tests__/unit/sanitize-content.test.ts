import type { IOptions } from "sanitize-html";
import { describe, expect, it, vi } from "vitest";

vi.mock("@repo/observability/log", () => ({
  log: { warn: vi.fn(), error: vi.fn() },
}));

let mockSanitizeHtmlOnce: (() => never) | null = null;

vi.mock("sanitize-html", async (importOriginal) => {
  const actual = await importOriginal<{
    default: (html: string, opts: IOptions) => string;
  }>();
  const sanitizeHtmlFn = actual.default;
  return {
    default: (html: string, opts: IOptions) => {
      if (mockSanitizeHtmlOnce) {
        const thrower = mockSanitizeHtmlOnce;
        mockSanitizeHtmlOnce = null;
        thrower();
      }
      return sanitizeHtmlFn(html, opts);
    },
  };
});

import {
  sanitizeAndLog,
  sanitizeDocumentContent,
} from "@/app/documents/sanitize-content";

const RAW_SCRIPT_TAG = /<script/i;

describe("sanitizeDocumentContent", () => {
  describe("dangerous element stripping", () => {
    it("strips script tags", () => {
      const result = sanitizeDocumentContent(
        "<script>alert('xss')</script>safe text"
      );
      expect(result.content).not.toContain("<script>");
      expect(result.stripped.length).toBeGreaterThan(0);
    });

    it("strips iframe tags", () => {
      const result = sanitizeDocumentContent(
        '<iframe src="https://evil.com"></iframe>text'
      );
      expect(result.content).not.toContain("<iframe");
      expect(result.stripped.length).toBeGreaterThan(0);
    });

    it("strips object tags", () => {
      const result = sanitizeDocumentContent(
        '<object data="file.swf"></object>text'
      );
      expect(result.content).not.toContain("<object");
      expect(result.stripped.length).toBeGreaterThan(0);
    });

    it("strips embed tags", () => {
      const result = sanitizeDocumentContent('<embed src="file.swf">text');
      expect(result.content).not.toContain("<embed");
      expect(result.stripped.length).toBeGreaterThan(0);
    });

    it("strips form tags", () => {
      const result = sanitizeDocumentContent(
        '<form action="/submit"><input type="text"></form>text'
      );
      expect(result.content).not.toContain("<form");
      expect(result.stripped.length).toBeGreaterThan(0);
    });

    it("strips on* event handlers from allowed tags", () => {
      const result = sanitizeDocumentContent('<p onclick="alert(1)">text</p>');
      expect(result.content).not.toContain("onclick");
    });

    it("strips javascript: href", () => {
      const result = sanitizeDocumentContent(
        '<a href="javascript:alert(1)">click</a>'
      );
      expect(result.content).not.toContain("javascript:");
    });

    it("strips data: src from images", () => {
      const result = sanitizeDocumentContent(
        '<img src="data:image/png;base64,abc123">'
      );
      expect(result.content).not.toContain("data:");
    });
  });

  describe("markdown preservation", () => {
    it("preserves headings", () => {
      const content = "# Heading 1\n## Heading 2\n### Heading 3";
      const result = sanitizeDocumentContent(content);
      expect(result.content).toBe(content);
      expect(result.stripped.length).toBe(0);
    });

    it("preserves unordered and ordered lists", () => {
      const content = "- item one\n- item two\n1. first\n2. second";
      const result = sanitizeDocumentContent(content);
      expect(result.content).toBe(content);
      expect(result.stripped.length).toBe(0);
    });

    it("preserves fenced code blocks", () => {
      const content = "```typescript\nconst x = 1;\n```";
      const result = sanitizeDocumentContent(content);
      expect(result.content).toBe(content);
      expect(result.stripped.length).toBe(0);
    });

    it("preserves inline code", () => {
      const content = "Use `const x = 1` here.";
      const result = sanitizeDocumentContent(content);
      expect(result.content).toBe(content);
      expect(result.stripped.length).toBe(0);
    });

    it("preserves https links", () => {
      const content = "See [docs](https://example.com) for details.";
      const result = sanitizeDocumentContent(content);
      expect(result.content).toBe(content);
      expect(result.stripped.length).toBe(0);
    });

    it("preserves https images", () => {
      const content = "![alt text](https://example.com/image.png)";
      const result = sanitizeDocumentContent(content);
      expect(result.content).toBe(content);
      expect(result.stripped.length).toBe(0);
    });

    it("preserves bold and italic", () => {
      const content = "**bold** and _italic_ and *also italic*";
      const result = sanitizeDocumentContent(content);
      expect(result.content).toBe(content);
      expect(result.stripped.length).toBe(0);
    });

    it("preserves strikethrough", () => {
      const content = "~~strikethrough text~~";
      const result = sanitizeDocumentContent(content);
      expect(result.content).toBe(content);
      expect(result.stripped.length).toBe(0);
    });

    it("preserves tables", () => {
      const content = "| col1 | col2 |\n|------|------|\n| a    | b    |";
      const result = sanitizeDocumentContent(content);
      expect(result.content).toBe(content);
      expect(result.stripped.length).toBe(0);
    });

    it("preserves blockquotes exactly", () => {
      const content = "> This is a blockquote\n> spanning two lines";
      const result = sanitizeDocumentContent(content);
      expect(result.content).toBe(content);
      expect(result.stripped.length).toBe(0);
    });

    it("preserves markdown autolink URLs", () => {
      const content = "See <https://example.com> for details";
      const result = sanitizeDocumentContent(content);
      expect(result.content).toBe(content);
      expect(result.stripped.length).toBe(0);
    });

    it("preserves markdown autolink emails", () => {
      const content = "Contact <foo@example.com> please";
      const result = sanitizeDocumentContent(content);
      expect(result.content).toBe(content);
      expect(result.stripped.length).toBe(0);
    });

    it("preserves angle-bracket placeholders", () => {
      const content = "Use <YOUR_API_KEY> in the request";
      const result = sanitizeDocumentContent(content);
      expect(result.content).toBe(content);
      expect(result.stripped.length).toBe(0);
    });

    it("preserves angle-bracket placeholders (REPLACE_ME pattern)", () => {
      const content = "replace <REPLACE_ME> with real value";
      const result = sanitizeDocumentContent(content);
      expect(result.content).toBe(content);
      expect(result.stripped.length).toBe(0);
    });

    it("preserves bare less-than in prose (x < 5)", () => {
      const content = "If x < 5 and y > 3";
      const result = sanitizeDocumentContent(content);
      expect(result.content).toBe(content);
      expect(result.stripped.length).toBe(0);
    });

    it("preserves bare less-than without closing angle (a<b)", () => {
      const content = "Use a<b for comparison";
      const result = sanitizeDocumentContent(content);
      expect(result.content).toBe(content);
      expect(result.stripped.length).toBe(0);
    });

    it("preserves arrow functions in prose", () => {
      const content = "Pass (x) => x*2";
      const result = sanitizeDocumentContent(content);
      expect(result.content).toBe(content);
      expect(result.stripped.length).toBe(0);
    });

    it("preserves inline code containing HTML tags", () => {
      const content = '`<div class="foo">`';
      const result = sanitizeDocumentContent(content);
      expect(result.content).toBe(content);
      expect(result.stripped.length).toBe(0);
    });

    it("preserves inline code containing TypeScript generics", () => {
      const content = "`Array<T>`";
      const result = sanitizeDocumentContent(content);
      expect(result.content).toBe(content);
      expect(result.stripped.length).toBe(0);
    });

    it("preserves inline code with escaped angle brackets", () => {
      const content = "Avoid `<script>` in user input";
      const result = sanitizeDocumentContent(content);
      expect(result.content).toBe(content);
      expect(result.stripped.length).toBe(0);
    });

    it("preserves JSX/component references in prose", () => {
      const content = "Render <Component /> in your tree";
      const result = sanitizeDocumentContent(content);
      expect(result.content).toBe(content);
      expect(result.stripped.length).toBe(0);
    });

    it("preserves details/summary elements", () => {
      const content = "<details><summary>Click</summary>Hidden</details>";
      const result = sanitizeDocumentContent(content);
      expect(result.content).toBe(content);
      expect(result.stripped.length).toBe(0);
    });

    it("preserves kbd, sub, sup elements", () => {
      const content =
        "<kbd>Ctrl</kbd>+<kbd>C</kbd>, H<sub>2</sub>O, 10<sup>3</sup>";
      const result = sanitizeDocumentContent(content);
      expect(result.content).toBe(content);
      expect(result.stripped.length).toBe(0);
    });

    it("preserves HTML comments", () => {
      const content = "text <!-- a comment --> more text";
      const result = sanitizeDocumentContent(content);
      expect(result.content).toContain("<!-- a comment -->");
      expect(result.stripped.length).toBe(0);
    });

    it("preserves indented code blocks", () => {
      const content =
        "Paragraph before.\n\n    <script>alert(1)</script>\n    more code\n\nParagraph after.";
      const result = sanitizeDocumentContent(content);
      expect(result.content).toContain("<script>alert(1)</script>");
      expect(result.stripped.length).toBe(0);
    });

    it("strips uppercase HTML tags instead of restoring them as placeholders", () => {
      const content = "<SCRIPT>alert(1)</SCRIPT>";
      const result = sanitizeDocumentContent(content);
      expect(result.content).toBe("");
      expect(result.content).not.toContain("<SCRIPT>");
      expect(result.stripped).toContain("<SCRIPT>");
    });

    it("preserves comparison operators without corrupting allowed tag closers", () => {
      const content =
        '<a href="https://example.com" >docs</a>\n\nIf x < 5 and y > 3';
      const result = sanitizeDocumentContent(content);
      expect(result.content).toBe(
        '<a href="https://example.com">docs</a>\n\nIf x < 5 and y > 3'
      );
      expect(result.content).not.toContain("&gt;");
      expect(result.content).not.toContain("__SANITIZE_");
    });

    it("does not leak internal placeholders when preserving mixed markdown constructs", () => {
      const content =
        "Use <YOUR_API_KEY>, `Array<T>`, (x) => x * 2, and <https://example.com> while x < 5 and y > 3";
      const result = sanitizeDocumentContent(content);
      expect(result.content).toBe(content);
      expect(result.content).not.toContain("__SANITIZE_");
      expect(result.stripped.length).toBe(0);
    });
  });

  describe("code block protection", () => {
    it("preserves script text inside triple-backtick code block", () => {
      const content =
        "Some text\n```html\n<script>alert('xss')</script>\n```\nMore text";
      const result = sanitizeDocumentContent(content);
      expect(result.content).toContain("<script>alert('xss')</script>");
    });

    it("preserves mermaid code blocks intact", () => {
      const content = "```mermaid\ngraph TD\n  A --> B\n```";
      const result = sanitizeDocumentContent(content);
      expect(result.content).toBe(content);
      expect(result.stripped.length).toBe(0);
    });

    it("preserves replacement tokens inside fenced code blocks", () => {
      const content = "```js\nconst tokens = '$& $$ $` $\\'';\n```";
      const result = sanitizeDocumentContent(content);
      expect(result.content).toBe(content);
      expect(result.stripped.length).toBe(0);
    });

    it("does not strip tags from code block in blockquote (stripped.length === 0)", () => {
      const content =
        "> Here is a quote\n> ```js\n> const evil = '<script>';\n> ```";
      const result = sanitizeDocumentContent(content);
      expect(result.stripped.length).toBe(0);
    });
  });

  describe("return value correctness", () => {
    it("stripped array is non-empty when content was modified", () => {
      const result = sanitizeDocumentContent(
        "<script>bad()</script>clean content"
      );
      expect(result.stripped.length).toBeGreaterThan(0);
    });

    it("stripped array is empty when input is already clean", () => {
      const result = sanitizeDocumentContent(
        "# Clean markdown\n\nNo HTML here."
      );
      expect(result.stripped.length).toBe(0);
    });

    it("reports attribute-only sanitization in stripped", () => {
      const result = sanitizeDocumentContent('<p onclick="alert(1)">text</p>');
      expect(result.content).toBe("<p>text</p>");
      expect(result.stripped).toContain('<p onclick="alert(1)">');
    });
  });

  describe("falsy content handling", () => {
    it("returns { content: null, stripped: [] } for null input", () => {
      const result = sanitizeDocumentContent(null);
      expect(result).toEqual({ content: null, stripped: [] });
    });

    it("returns { content: '', stripped: [] } for empty string input", () => {
      const result = sanitizeDocumentContent("");
      expect(result).toEqual({ content: "", stripped: [] });
    });
  });

  describe("adversarial ReDoS", () => {
    it("sanitizes 5000 lines with one or two unclosed backticks each without corrupting them", () => {
      const lines: string[] = [];
      for (let i = 0; i < 2500; i++) {
        lines.push("`single backtick line", "``double backtick line");
      }
      const content = lines.join("\n");

      const result = sanitizeDocumentContent(content);

      expect(result.content).toBe(content);
      expect(result.stripped).toEqual([]);
    }, 2000);
  });

  describe("bare ampersand preservation (ISS-9925)", () => {
    const saveTwice = (content: string) => {
      const first = sanitizeDocumentContent(content);
      const second = sanitizeDocumentContent(first.content);
      return { first: first.content, second: second.content };
    };

    it.each([
      ["a heading", "## Goals & Success Metrics"],
      ["prose", "The R&D team shipped it."],
      ["a link query string", "[x](https://example.com/s?a=1&b=2)"],
      ["an inline code span", "Write `a && b` to combine them."],
      ["a fenced code block", "```ts\nconst ok = a && b;\n```"],
    ])(
      "leaves a bare & in %s untouched across two saves",
      (_label, content) => {
        const { first, second } = saveTwice(content);
        expect(first).toBe(content);
        expect(second).toBe(content);
      }
    );

    it("leaves an author's deliberate &amp; single-escaped across two saves", () => {
      const content = "Literally &amp; in the source.";
      const { first, second } = saveTwice(content);
      expect(first).toBe(content);
      expect(second).toBe(content);
    });

    it("leaves an author's deliberate &lt; single-escaped across two saves", () => {
      const content = "Escaped &lt;tag&gt; in the source.";
      const { first, second } = saveTwice(content);
      expect(first).toBe(content);
      expect(second).toBe(content);
    });

    it("keeps a bare & bare while an entity-spelling & stays an entity", () => {
      const result = sanitizeDocumentContent(
        "bare & and entity &amp; together"
      );
      expect(result.content).toBe("bare & and entity &amp; together");
    });

    it.each([
      ["a bare initialism", "Q&A; see below"],
      ["a finance abbreviation", "P&L; and more"],
      ["a company name", "AT&T; the carrier"],
      ["an unknown named reference", "Ships &foo; and &NotAnEntity; verbatim"],
    ])("preserves %s that only looks like an entity", (_label, content) => {
      const { first, second } = saveTwice(content);
      expect(first).toBe(content);
      expect(second).toBe(content);
    });

    it("leaves a real entity inside an HTML attribute for sanitize-html to escape", () => {
      const result = sanitizeDocumentContent(
        '<a href="https://x.com/?a=1&b=2">x</a>'
      );
      expect(result.content).toBe('<a href="https://x.com/?a=1&amp;b=2">x</a>');
    });

    describe("adversarial input", () => {
      it.each([
        ["an escaped script tag", "&lt;script&gt;alert(1)&lt;/script&gt;"],
        ["a double-encoded payload", "&amp;lt;script&amp;gt;"],
        ["a triple-encoded payload", "&amp;amp;lt;script&amp;amp;gt;"],
        ["an unknown named reference", "&NotAnEntity;"],
      ])("round-trips %s unchanged and inert", (_label, content) => {
        const { first, second } = saveTwice(content);
        expect(first).toBe(content);
        expect(second).toBe(content);
        expect(first).not.toMatch(RAW_SCRIPT_TAG);
      });

      it.each([
        ["a decimal reference", "&#60;script&#62;", "&lt;script&gt;"],
        ["a hex reference", "&#x3C;script&#x3E;", "&lt;script&gt;"],
      ])(
        "normalizes %s to its escaped form rather than decoding it to markup",
        (_label, content, expected) => {
          const { first, second } = saveTwice(content);
          expect(first).toBe(expected);
          expect(second).toBe(expected);
          expect(first).not.toMatch(RAW_SCRIPT_TAG);
        }
      );

      it("strips a real script tag that follows a bare &", () => {
        const result = sanitizeDocumentContent("&<script>alert(1)</script>");
        expect(result.content).toBe("&");
        expect(result.stripped.length).toBeGreaterThan(0);
      });

      it("does not hide a semicolon-less numeric reference from the scheme gate", () => {
        expect(
          sanitizeDocumentContent('<a href="javascript&#58alert(1)">x</a>')
            .content
        ).toBe("<a>x</a>");
        expect(
          sanitizeDocumentContent("[x](javascript&#58alert(1))").content
        ).toBe("[x](javascript:alert(1))");
      });

      it("keeps a lone & stable beside a tag character on either side", () => {
        for (const content of ["&", "x &", "&<", "<&"]) {
          const { first, second } = saveTwice(content);
          expect(first).toBe(content);
          expect(second).toBe(content);
        }
      });

      it("escapes a splice that would mint a semicolon-less legacy entity", () => {
        const { first, second } = saveTwice("&<span>lt</span>script>");
        expect(first).toBe("&amp;ltscript&gt;");
        expect(second).toBe(first);
      });

      it("sanitizes a 1 MB body dense with ampersands without corrupting it", () => {
        const line = "see [x](https://e.com/?a=1&b=2) and R&D plus AT&T.\n";
        const content = line.repeat(20_000);

        const result = sanitizeDocumentContent(content);

        expect(result.content).toBe(content);
        expect(result.stripped).toEqual([]);
      }, 1000);
    });

    it("escapes a protected & that tag-stripping would splice into an entity", () => {
      const { first, second } = saveTwice("A &<span>#60;script>");
      expect(first).toBe("A &amp;#60;script&gt;");
      expect(second).toBe(first);
    });
  });

  describe("idempotency", () => {
    it("applying sanitize twice yields the same result as applying once", () => {
      const mixedInput =
        "# Title\n\n<script>alert(1)</script>\n\nSafe paragraph with [link](https://example.com).\n\n```js\nconst x = '<div>';\n```";
      const firstPass = sanitizeDocumentContent(mixedInput);
      const secondPass = sanitizeDocumentContent(firstPass.content!);
      expect(secondPass.content).toBe(firstPass.content);
    });
  });

  describe("nested placeholder restore (ISS-10138)", () => {
    it("restores an inline span captured inside an indented code block", () => {
      const nested = INDENT_AROUND_INLINE_CODE;

      expect(sanitizeDocumentContent(nested).content).toBe(nested);
    });

    it("restores an inline span captured inside an HTML comment", () => {
      const nested = COMMENT_AROUND_INLINE_CODE;

      expect(sanitizeDocumentContent(nested).content).toBe(nested);
    });

    it("does not add a body scan per placeholder", () => {
      expect(countFullBodyScans(MANY_SPANS)).toBe(
        countFullBodyScans(FEW_SPANS)
      );
    });
  });
});

describe("sanitizeAndLog", () => {
  describe("fail-open error handling", () => {
    it("returns original content unchanged when sanitize-html throws", () => {
      mockSanitizeHtmlOnce = () => {
        throw new Error("sanitize-html exploded");
      };

      const original = "Some <content> here";
      const result = sanitizeAndLog(original, "doc-123");

      expect(result).toBe(original);
    });

    it("does not throw when sanitize-html throws", () => {
      mockSanitizeHtmlOnce = () => {
        throw new Error("sanitize-html exploded");
      };

      expect(() => sanitizeAndLog("content", "doc-456")).not.toThrow();
    });

    it("returns the original content unchanged when fail-open is triggered", () => {
      mockSanitizeHtmlOnce = () => {
        throw new Error("boom");
      };

      expect(sanitizeAndLog("content", "doc-789")).toBe("content");
    });
  });

  describe("warn log when content is modified", () => {
    it("returns sanitized content when dangerous content is stripped", () => {
      expect(sanitizeAndLog("<script>bad()</script>clean", "doc-warn-1")).toBe(
        "clean"
      );
    });
  });

  describe("no log when nothing is stripped", () => {
    it("returns clean markdown content unchanged", () => {
      expect(
        sanitizeAndLog("# Clean heading\n\nSome **bold** text.", "doc-clean-1")
      ).toBe("# Clean heading\n\nSome **bold** text.");
    });
  });
});
const INDENT_AROUND_INLINE_CODE = [
  "intro paragraph",
  "",
  "    indented `inline` line",
  "    second line",
  "",
  "trailing",
  "",
].join("\n");

const COMMENT_AROUND_INLINE_CODE = "before <!-- note `code` here --> after";

const FEW_SPANS = 20;
const MANY_SPANS = 220;

function inlineSpanBody(spans: number): string {
  const lines: string[] = [];
  for (let index = 0; index < spans; index++) {
    lines.push(`paragraph ${index} holding \`token_${index}\` and prose.`, "");
  }
  return lines.join("\n");
}

function countFullBodyScans(spans: number): number {
  const body = inlineSpanBody(spans);
  const bodySized = Math.floor(body.length / 2);
  const actual = String.prototype.replaceAll;
  let scans = 0;
  const spy = vi
    .spyOn(String.prototype, "replaceAll")
    .mockImplementation(function (this: string, ...args: unknown[]): string {
      if (this.length >= bodySized) {
        scans++;
      }
      return Reflect.apply(actual, this, args) as string;
    });

  try {
    sanitizeDocumentContent(body);
  } finally {
    spy.mockRestore();
  }

  return scans;
}
