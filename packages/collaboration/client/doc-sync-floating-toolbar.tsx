"use client";

import "./comments.css";
import "./doc-sync-floating-toolbar.css";

import { Button } from "@repo/design-system/components/ui/button";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
} from "@repo/design-system/components/ui/select";
import { Separator } from "@repo/design-system/components/ui/separator";
import { Toggle } from "@repo/design-system/components/ui/toggle";
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "@repo/design-system/components/ui/tooltip";
import { resolveScrollParent } from "@repo/design-system/lib/scroll-parent";
import type { Editor } from "@tiptap/core";
import { PluginKey } from "@tiptap/pm/state";
import { useEditorState } from "@tiptap/react";
import { BubbleMenu } from "@tiptap/react/menus";
import type { LucideIcon } from "lucide-react";
import {
  Bold,
  Code,
  Heading1,
  Heading2,
  Heading3,
  Italic,
  List,
  ListOrdered,
  MessageSquarePlus,
  Pilcrow,
  Quote,
  Strikethrough,
  Underline,
} from "lucide-react";
import {
  createContext,
  type ReactNode,
  useContext,
  useEffect,
  useMemo,
  useState,
} from "react";
import {
  DocSyncToolbarLabel,
  DocSyncToolbarShortcut,
  shortcutKeys,
} from "./doc-sync-floating-toolbar-labels";

export function DocSyncFloatingToolbar({
  editor,
  onAddComment,
}: Readonly<{ editor: Editor | null; onAddComment?: () => void }>) {
  if (!editor) {
    return null;
  }
  return (
    <AddCommentContext.Provider value={onAddComment ?? null}>
      <DocSyncBubbleToolbar editor={editor} />
    </AddCommentContext.Provider>
  );
}

export const DOC_SYNC_FLOATING_TOOLBAR_KEY = new PluginKey(
  "docSyncFloatingToolbar"
);

const BUBBLE_MENU_OPTIONS = {
  strategy: "fixed",
  placement: "top",
  offset: 6,
} as const;

const COLLISION_PADDING = 10;

const BLOCK_SELECT_SIDE_OFFSET = 10;

function DocSyncBubbleToolbar({ editor }: Readonly<{ editor: Editor }>) {
  const [container, setContainer] = useState<HTMLElement | null>(null);
  const [scrollTarget, setScrollTarget] = useState<HTMLElement | Window>(
    globalThis.window
  );
  useEffect(() => {
    const element = globalThis.document.createElement("div");
    globalThis.document.body.append(element);
    setContainer(element);
    return () => element.remove();
  }, []);
  useEffect(() => {
    setScrollTarget(resolveScrollParent(editor.view.dom) ?? globalThis.window);
  }, [editor]);
  const options = useMemo(() => {
    const overflow = {
      padding: COLLISION_PADDING,
      ...(scrollTarget instanceof HTMLElement && { boundary: scrollTarget }),
    };
    return {
      ...BUBBLE_MENU_OPTIONS,
      scrollTarget,
      flip: { ...overflow, crossAxis: false },
      shift: overflow,
    };
  }, [scrollTarget]);
  if (!container) {
    return null;
  }
  return (
    <BubbleMenu
      appendTo={container}
      className="doc-sync-floating-toolbar-menu"
      editor={editor}
      options={options}
      pluginKey={DOC_SYNC_FLOATING_TOOLBAR_KEY}
    >
      <TooltipProvider>
        <div
          aria-label={DocSyncToolbarLabel.Toolbar}
          aria-orientation="horizontal"
          className="doc-sync-floating-toolbar"
          role="toolbar"
        >
          <DocSyncToolbarSections container={container} editor={editor} />
        </div>
      </TooltipProvider>
    </BubbleMenu>
  );
}

function DocSyncToolbarSections({
  editor,
  container,
}: Readonly<{ editor: Editor; container: HTMLElement }>) {
  "use no memo";
  useEditorState({
    editor,
    equalityFn: Object.is,
    selector: (context) => context.editor?.state,
  });
  const onAddComment = useContext(AddCommentContext);
  const blockItems = availableBlockItems(editor);
  const activeBlock =
    (editor.isInitialized
      ? blockItems.find((item) => item.isActive(editor))
      : undefined) ?? blockItems[0];
  return (
    <>
      <BlockSelector
        active={activeBlock}
        container={container}
        editor={editor}
        items={blockItems}
      />
      {inlineControls(editor).map((control) => (
        <InlineToggle
          control={control}
          disabled={
            !editor.can().chain().focus().toggleMark(control.mark).run()
          }
          editor={editor}
          key={control.name}
          pressed={editor.isActive(control.mark)}
        />
      ))}
      {onAddComment ? (
        <>
          <Separator
            className="doc-sync-floating-toolbar-separator"
            decorative={false}
            orientation="vertical"
          />
          <ToolbarTooltip content={DocSyncToolbarLabel.AddComment}>
            <Button onClick={onAddComment} size="sm" variant="ghost">
              <MessageSquarePlus aria-hidden="true" />
              {DocSyncToolbarLabel.Comment}
            </Button>
          </ToolbarTooltip>
        </>
      ) : null}
    </>
  );
}

type InlineControl = {
  name: DocSyncToolbarLabel;
  icon: LucideIcon;
  shortcut: DocSyncToolbarShortcut;
  mark: string;
  command: string;
};

const INLINE_CONTROLS: readonly InlineControl[] = [
  {
    name: DocSyncToolbarLabel.Bold,
    icon: Bold,
    shortcut: DocSyncToolbarShortcut.Bold,
    mark: "bold",
    command: "toggleBold",
  },
  {
    name: DocSyncToolbarLabel.Italic,
    icon: Italic,
    shortcut: DocSyncToolbarShortcut.Italic,
    mark: "italic",
    command: "toggleItalic",
  },
  {
    name: DocSyncToolbarLabel.Underline,
    icon: Underline,
    shortcut: DocSyncToolbarShortcut.Underline,
    mark: "underline",
    command: "toggleUnderline",
  },
  {
    name: DocSyncToolbarLabel.Strikethrough,
    icon: Strikethrough,
    shortcut: DocSyncToolbarShortcut.Strikethrough,
    mark: "strike",
    command: "toggleStrike",
  },
  {
    name: DocSyncToolbarLabel.InlineCode,
    icon: Code,
    shortcut: DocSyncToolbarShortcut.InlineCode,
    mark: "code",
    command: "toggleCode",
  },
];

function inlineControls(editor: Editor) {
  return INLINE_CONTROLS.filter(({ command }) => command in editor.commands);
}

function InlineToggle({
  editor,
  control,
  pressed,
  disabled,
}: Readonly<{
  editor: Editor;
  control: InlineControl;
  pressed: boolean;
  disabled: boolean;
}>) {
  const { name, icon: Icon, shortcut, mark } = control;
  const toggle = () => editor.chain().focus().toggleMark(mark).run();
  return (
    <ToolbarTooltip content={name} shortcut={shortcut}>
      <Toggle
        aria-label={name}
        disabled={disabled}
        onClick={toggle}
        pressed={pressed}
        size="sm"
      >
        <Icon aria-hidden="true" />
      </Toggle>
    </ToolbarTooltip>
  );
}

type BlockItem = {
  name: DocSyncToolbarLabel;
  icon: LucideIcon;
  command: string | null;
  isActive: (editor: Editor) => boolean;
  setActive: (editor: Editor) => void;
};

const BLOCK_ITEMS: readonly BlockItem[] = [
  {
    name: DocSyncToolbarLabel.Text,
    icon: Pilcrow,
    command: null,
    isActive: () => false,
    setActive: (editor) => editor.chain().focus().clearNodes().run(),
  },
  {
    name: DocSyncToolbarLabel.Heading1,
    icon: Heading1,
    command: "toggleHeading",
    isActive: (editor) => editor.isActive("heading", { level: 1 }),
    setActive: (editor) =>
      editor.chain().focus().clearNodes().toggleHeading({ level: 1 }).run(),
  },
  {
    name: DocSyncToolbarLabel.Heading2,
    icon: Heading2,
    command: "toggleHeading",
    isActive: (editor) => editor.isActive("heading", { level: 2 }),
    setActive: (editor) =>
      editor.chain().focus().clearNodes().toggleHeading({ level: 2 }).run(),
  },
  {
    name: DocSyncToolbarLabel.Heading3,
    icon: Heading3,
    command: "toggleHeading",
    isActive: (editor) => editor.isActive("heading", { level: 3 }),
    setActive: (editor) =>
      editor.chain().focus().clearNodes().toggleHeading({ level: 3 }).run(),
  },
  {
    name: DocSyncToolbarLabel.BulletList,
    icon: List,
    command: "toggleBulletList",
    isActive: (editor) => editor.isActive("bulletList"),
    setActive: (editor) =>
      editor.chain().focus().clearNodes().toggleBulletList().run(),
  },
  {
    name: DocSyncToolbarLabel.NumberedList,
    icon: ListOrdered,
    command: "toggleOrderedList",
    isActive: (editor) => editor.isActive("orderedList"),
    setActive: (editor) =>
      editor.chain().focus().clearNodes().toggleOrderedList().run(),
  },
  {
    name: DocSyncToolbarLabel.Blockquote,
    icon: Quote,
    command: "toggleBlockquote",
    isActive: (editor) => editor.isActive("blockquote"),
    setActive: (editor) =>
      editor.chain().focus().clearNodes().toggleBlockquote().run(),
  },
];

function availableBlockItems(editor: Editor) {
  return BLOCK_ITEMS.filter(
    ({ command }) => command === null || command in editor.commands
  );
}

function BlockSelector({
  editor,
  container,
  items,
  active,
}: Readonly<{
  editor: Editor;
  container: HTMLElement;
  items: readonly BlockItem[];
  active: BlockItem | undefined;
}>) {
  const selectItem = (name: string) => {
    items.find((item) => item.name === name)?.setActive(editor);
  };
  return (
    <Select onValueChange={selectItem} value={active?.name}>
      <ToolbarTooltip content={DocSyncToolbarLabel.BlockSelector}>
        <SelectTrigger
          className="doc-sync-floating-toolbar-block-trigger"
          size="sm"
        >
          {active?.name ?? DocSyncToolbarLabel.BlockSelector}
        </SelectTrigger>
      </ToolbarTooltip>
      <SelectContent
        collisionPadding={COLLISION_PADDING}
        container={container}
        sideOffset={BLOCK_SELECT_SIDE_OFFSET}
      >
        {items.map(({ name, icon: Icon }) => (
          <SelectItem key={name} value={name}>
            <Icon aria-hidden="true" />
            {name}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

function ToolbarTooltip({
  content,
  shortcut,
  children,
}: Readonly<{
  content: DocSyncToolbarLabel;
  shortcut?: DocSyncToolbarShortcut;
  children: ReactNode;
}>) {
  return (
    <Tooltip disableHoverableContent>
      <TooltipTrigger asChild>{children}</TooltipTrigger>
      <TooltipContent hideArrow>
        {content}
        {shortcut ? <ShortcutKbd shortcut={shortcut} /> : null}
      </TooltipContent>
    </Tooltip>
  );
}

function ShortcutKbd({
  shortcut,
}: Readonly<{ shortcut: DocSyncToolbarShortcut }>) {
  const keys = shortcutKeys(shortcut, globalThis.navigator?.platform ?? "");
  return (
    <kbd className="doc-sync-floating-toolbar-shortcut">
      {keys.map(({ title, key }) =>
        title === key ? (
          <span key={key}>{key}</span>
        ) : (
          <abbr key={key} title={title}>
            {key}
          </abbr>
        )
      )}
    </kbd>
  );
}

const AddCommentContext = createContext<(() => void) | null>(null);
