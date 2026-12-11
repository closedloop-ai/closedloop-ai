import type { ResolvedInlineImage as ApiResolvedInlineImage } from "@repo/api/src/types/attachment";
import type { AnyExtension, Editor } from "@tiptap/react";

export type TiptapEditor = Editor & {
  resetContent: (markdown: string) => void;

  insertInlineImageFile?: (file: File) => Promise<void>;
};

export type InlineImageUploadResult = {
  src: string;
  alt?: string;
};

export type ResolvedInlineImage = ApiResolvedInlineImage;

export type InlineImageResolver = (
  attachmentIds: string[]
) => Promise<{ images: ResolvedInlineImage[] }>;

export type RichTextEditorProps = {
  value: string;
  onChange: (value: string) => void;
  onEditorReady?: (editor: TiptapEditor | null) => void;
  placeholder?: string;
  readOnly?: boolean;
  className?: string;

  ariaLabel?: string;

  collaborationExtension?: AnyExtension;

  scrollMode?: "inner" | "outer";

  externalToolbar?: boolean;

  toolbarMode?: "always" | "focus";
  /**
   * The placeholder's size while the editor loads. Absent, a full-page slab;
   * a host whose editor is a short field passes its own height so the slab
   * never flashes larger than the field (ISS-14493 IL-14).
   */
  skeletonClassName?: string;

  inlineImagesEnabled?: boolean;

  uploadInlineImage?: (file: File) => Promise<InlineImageUploadResult>;

  resolveInlineImages?: InlineImageResolver;

  validateInlineImageFile?: (file: File) => string | null;
  onInlineImageUploadError?: (message: string) => void;
};
