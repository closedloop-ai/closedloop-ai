"use client";

import { Button } from "@repo/design-system/components/ui/button";
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "@repo/design-system/components/ui/tooltip";
import { cn } from "@repo/design-system/lib/utils";
import type { Editor } from "@tiptap/react";
import type { LucideIcon } from "lucide-react";
import {
  Bold,
  Code,
  FileText,
  Heading1,
  Heading2,
  Heading3,
  ImagePlus,
  Italic,
  Link as LinkIcon,
  List,
  ListOrdered,
  MessageSquarePlus,
  Network,
  Quote,
  Redo,
  Table as TableIcon,
  Undo,
} from "lucide-react";
import {
  type ReactNode,
  useCallback,
  useEffect,
  useRef,
  useState,
} from "react";
import { sanitizeLinkUrl } from "./sanitize-link-url";
import type { TiptapEditor } from "./types";

export type TiptapToolbarProps = {
  editor: Editor | null;
  readOnly?: boolean;
  onPasteMarkdown?: () => void;
  onAddComment?: () => void;
  onUploadInlineImage?: (file: File) => void;
  className?: string;
};

export function TiptapToolbar({
  editor,
  readOnly = false,
  onPasteMarkdown,
  onAddComment,
  onUploadInlineImage,
  className,
}: Readonly<TiptapToolbarProps>) {
  const [canUndo, setCanUndo] = useState(false);
  const [canRedo, setCanRedo] = useState(false);
  const [hasTextSelection, setHasTextSelection] = useState(false);
  const [editorUploadHandler, setEditorUploadHandler] = useState<
    ((file: File) => Promise<void>) | undefined
  >();
  const imageInputRef = useRef<HTMLInputElement | null>(null);

  const updateHistoryState = useCallback(() => {
    if (!editor) {
      setCanUndo(false);
      setCanRedo(false);
      setHasTextSelection(false);
      setEditorUploadHandler(undefined);
      return;
    }
    setCanUndo(editor.can().undo());
    setCanRedo(editor.can().redo());
    const selection = editor.state?.selection;
    setHasTextSelection(selection ? selection.from !== selection.to : false);
    setEditorUploadHandler(() =>
      readOnly ? undefined : (editor as TiptapEditor).insertInlineImageFile
    );
  }, [editor, readOnly]);

  useEffect(() => {
    if (!editor) {
      return;
    }

    updateHistoryState();
    editor.on("transaction", updateHistoryState);
    return () => {
      editor.off("transaction", updateHistoryState);
    };
  }, [editor, updateHistoryState]);

  function toggleLink() {
    const previousUrl = editor?.getAttributes("link").href as
      | string
      | undefined;
    // biome-ignore lint/suspicious/noAlert: usage of prompt is fine for now.
    const url = globalThis.prompt("URL", previousUrl);

    if (url === null) {
      return;
    }

    if (url.trim() === "") {
      editor?.chain().extendMarkRange("link").unsetLink().run();
      return;
    }

    const safeUrl = sanitizeLinkUrl(url);
    if (safeUrl === null) {
      // biome-ignore lint/suspicious/noAlert: matches the prompt() used above.
      globalThis.alert(
        "That link could not be added. Enter a valid URL — javascript:, data: and vbscript: links are not allowed."
      );
      return;
    }

    editor?.chain().extendMarkRange("link").setLink({ href: safeUrl }).run();
  }

  const uploadHandler = readOnly
    ? undefined
    : (onUploadInlineImage ?? editorUploadHandler);

  const addCommentButton = onAddComment ? (
    <ToolbarButton
      disabled={readOnly || !hasTextSelection}
      icon={MessageSquarePlus}
      label="Add Comment"
      onClick={onAddComment}
    />
  ) : null;

  return (
    <TooltipProvider>
      <div className={cn("border-b bg-background p-2", className)}>
        {/* ISS-14493 IL-8: each group carries its own leading divider, and the
            divider that would start a wrapped line sits outside this clip, so
            no line starts or ends on a divider. The 3px pad keeps the focus
            ring of a line's first and last button visible; the 9px pull is a
            group's ml-1, border and pl-1. */}
        <div className="-mx-0.75 overflow-x-clip px-0.75">
          <div className="-ml-2.25 flex flex-wrap gap-y-1">
            <ToolbarGroup>
              <ToolbarButton
                disabled={readOnly || !canUndo}
                icon={Undo}
                label="Undo"
                onClick={() => editor?.commands.undo()}
              />
              <ToolbarButton
                disabled={readOnly || !canRedo}
                icon={Redo}
                label="Redo"
                onClick={() => editor?.commands.redo()}
              />
            </ToolbarGroup>
            <ToolbarGroup>
              <ToolbarButton
                disabled={readOnly}
                icon={Heading1}
                label="Heading 1"
                onClick={() => editor?.commands.toggleHeading({ level: 1 })}
              />
              <ToolbarButton
                disabled={readOnly}
                icon={Heading2}
                label="Heading 2"
                onClick={() => editor?.commands.toggleHeading({ level: 2 })}
              />
              <ToolbarButton
                disabled={readOnly}
                icon={Heading3}
                label="Heading 3"
                onClick={() => editor?.commands.toggleHeading({ level: 3 })}
              />
            </ToolbarGroup>
            <ToolbarGroup>
              <ToolbarButton
                disabled={readOnly}
                icon={Bold}
                label="Bold"
                onClick={() => editor?.commands.toggleBold()}
              />
              <ToolbarButton
                disabled={readOnly}
                icon={Italic}
                label="Italic"
                onClick={() => editor?.commands.toggleItalic()}
              />
              <ToolbarButton
                disabled={readOnly}
                icon={Code}
                label="Inline Code"
                onClick={() => editor?.commands.toggleCode()}
              />
            </ToolbarGroup>
            <ToolbarGroup>
              <ToolbarButton
                disabled={readOnly}
                icon={List}
                label="Bullet List"
                onClick={() => editor?.commands.toggleBulletList()}
              />
              <ToolbarButton
                disabled={readOnly}
                icon={ListOrdered}
                label="Numbered List"
                onClick={() => editor?.commands.toggleOrderedList()}
              />
            </ToolbarGroup>
            <ToolbarGroup>
              <ToolbarButton
                disabled={readOnly}
                icon={Quote}
                label="Blockquote"
                onClick={() => editor?.commands.toggleBlockquote()}
              />
              <ToolbarButton
                disabled={readOnly}
                icon={LinkIcon}
                label="Link"
                onClick={toggleLink}
              />
              <ToolbarButton
                disabled={readOnly}
                icon={TableIcon}
                label="Insert Table"
                onClick={() =>
                  editor?.commands.insertTable({
                    rows: 3,
                    cols: 3,
                    withHeaderRow: true,
                  })
                }
              />
              {uploadHandler && (
                <ToolbarButton
                  disabled={readOnly}
                  icon={ImagePlus}
                  label="Insert Image"
                  onClick={() => imageInputRef.current?.click()}
                />
              )}
            </ToolbarGroup>
            <ToolbarGroup>
              <ToolbarButton
                disabled={readOnly}
                icon={Network}
                label="Insert Mermaid Diagram"
                onClick={() =>
                  editor?.commands.insertContent({
                    type: "mermaid",
                    attrs: { content: "graph TD\n    A[Start] --> B[End]" },
                  })
                }
              />
              {onPasteMarkdown ? null : addCommentButton}
            </ToolbarGroup>
            {onPasteMarkdown ? (
              <ToolbarGroup>
                <ToolbarButton
                  disabled={readOnly}
                  icon={FileText}
                  label="Paste Markdown"
                  onClick={onPasteMarkdown}
                />
                {addCommentButton}
              </ToolbarGroup>
            ) : null}
          </div>
        </div>
        {uploadHandler && (
          <input
            accept="image/jpeg,image/png,image/gif,image/webp"
            className="hidden"
            onChange={(event) => {
              const file = event.currentTarget.files?.[0];
              event.currentTarget.value = "";
              if (file) {
                uploadHandler(file);
              }
            }}
            ref={imageInputRef}
            type="file"
          />
        )}
      </div>
    </TooltipProvider>
  );
}

type ToolbarButtonProps = {
  icon: LucideIcon;
  label: string;
  onClick: () => void;
  active?: boolean;
  disabled?: boolean;
};

function ToolbarButton({
  icon: Icon,
  label,
  onClick,
  active,
  disabled,
}: Readonly<ToolbarButtonProps>) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button
          aria-label={label}
          className={cn("h-8 w-8 p-0 text-foreground", active && "bg-accent")}
          disabled={disabled}
          onClick={onClick}
          size="sm"
          type="button"
          variant="ghost"
        >
          <Icon className="h-4 w-4" />
        </Button>
      </TooltipTrigger>
      <TooltipContent>
        <p>{label}</p>
      </TooltipContent>
    </Tooltip>
  );
}

/** One run of buttons, led by the divider that separates it from the last. */
function ToolbarGroup({ children }: Readonly<{ children: ReactNode }>) {
  return (
    <div
      className="ml-1 flex items-center gap-1 border-border border-l pl-1"
      data-slot="toolbar-group"
    >
      {children}
    </div>
  );
}
