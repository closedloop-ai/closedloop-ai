import {
  createCommentAttachmentDeleteHandler,
  createCommentAttachmentGetHandler,
} from "@/app/comments/unified-route-handlers";

export const GET = createCommentAttachmentGetHandler();
export const DELETE = createCommentAttachmentDeleteHandler();
