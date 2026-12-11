/// <reference path="./jsdom.d.ts" />
import { Editor, type JSONContent } from "@tiptap/core";
import type { Node as ProseMirrorNode } from "@tiptap/pm/model";
import { JSDOM } from "jsdom";
import {
  getDefaults,
  Hooks,
  Lexer,
  Marked,
  type MarkedOptions,
  type marked,
  Parser,
  Renderer,
  TextRenderer,
  Tokenizer,
} from "marked";
import { createDocumentExtensions } from "./extensions";
import { liveblocksSchemaExtensions } from "./liveblocks";

const EMPTY_DOCUMENT = { type: "doc", content: [{ type: "paragraph" }] };

let serverDomParser: ServerDomParser | undefined;

export function markdownToDocument(markdown: string): ProseMirrorNode {
  const editor = new Editor({
    extensions: [
      ...createDocumentExtensions({
        undoRedo: false,
        marked: createIsolatedMarked(),
        commentMarks: true,
      }),
      ...liveblocksSchemaExtensions,
    ],
    content: EMPTY_DOCUMENT,
  });
  try {
    const manager = editor.markdown;
    if (!manager) {
      throw new Error("document extensions registered no markdown manager");
    }
    editor.view.updateState(
      editor.state.reconfigure({ plugins: editor.extensionManager.plugins })
    );
    editor.commands.setContent(withDomParser(() => manager.parse(markdown)));
    return editor.state.doc;
  } finally {
    editor.destroy();
  }
}

function withDomParser(parse: () => JSONContent): JSONContent {
  if ("window" in globalThis) {
    return parse();
  }
  serverDomParser ??= createServerDomParser();
  Reflect.set(globalThis, "window", { DOMParser: serverDomParser });
  try {
    return parse();
  } finally {
    Reflect.deleteProperty(globalThis, "window");
  }
}
function createIsolatedMarked(): typeof marked {
  const instance = new Marked();
  function isolated(
    src: string,
    options: MarkedOptions & { async: true }
  ): Promise<string>;
  function isolated(
    src: string,
    options: MarkedOptions & { async: false }
  ): string;
  function isolated(
    src: string,
    options?: MarkedOptions | null
  ): string | Promise<string>;
  function isolated(src: string, options?: MarkedOptions | null) {
    return instance.parse(src, options);
  }
  isolated.options = isolated.setOptions = (options: MarkedOptions) => {
    instance.setOptions(options);
    isolated.defaults = instance.defaults;
    return isolated;
  };
  isolated.getDefaults = getDefaults;
  isolated.defaults = instance.defaults;
  isolated.use = (...extensions: Parameters<typeof instance.use>) => {
    instance.use(...extensions);
    isolated.defaults = instance.defaults;
    return isolated;
  };
  isolated.walkTokens = instance.walkTokens.bind(instance);
  isolated.parseInline = instance.parseInline;
  isolated.Parser = Parser;
  isolated.parser = Parser.parse;
  isolated.Renderer = Renderer;
  isolated.TextRenderer = TextRenderer;
  isolated.Lexer = Lexer;
  isolated.lexer = <ParserOutput = string, RendererOutput = string>(
    src: string,
    options?: MarkedOptions<ParserOutput, RendererOutput>
  ) => (options ? Lexer.lex(src, options) : instance.lexer(src));
  isolated.Tokenizer = Tokenizer;
  isolated.Hooks = Hooks;
  isolated.parse = isolated;
  return isolated;
}

type ServerDomParser = new () => {
  parseFromString(html: string, type: string): { body: HTMLElement };
};

function createServerDomParser(): ServerDomParser {
  const { document } = new JSDOM("").window;
  return class {
    parseFromString(html: string) {
      const body = document.createElement("body");
      body.innerHTML = html;
      return { body };
    }
  };
}
