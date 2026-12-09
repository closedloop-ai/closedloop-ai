import { DOCUMENT_FRAGMENT_FIELD } from "@repo/document-schema/collaboration-field";
import { Doc, encodeStateAsUpdate, XmlElement, XmlText } from "yjs";

export function appendParagraph(doc: Doc, text: string): void {
  const fragment = doc.getXmlFragment(DOCUMENT_FRAGMENT_FIELD);
  doc.transact(() => {
    const paragraph = new XmlElement("paragraph");
    const node = new XmlText();
    node.insert(0, text);
    paragraph.insert(0, [node]);
    fragment.insert(fragment.length, [paragraph]);
  });
}

export function documentState(...paragraphs: string[]): Uint8Array {
  const doc = new Doc();
  for (const text of paragraphs) {
    appendParagraph(doc, text);
  }
  const state = encodeStateAsUpdate(doc);
  doc.destroy();
  return state;
}
