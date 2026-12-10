// Bundled by the tests (esbuild) and loaded into the test page as
// window.HtmlEditorUtil: the helpers, plus the TipTap editor configured as in
// html-editor.component.ts (same extensions and options).
import { Editor } from '@tiptap/core';
import Image from '@tiptap/extension-image';
import StarterKit from '@tiptap/starter-kit';

import { cleanHtml } from '../../overlay/src/app/shared/iplweb-html-editor/html-editor.util';

export * from '../../overlay/src/app/shared/iplweb-html-editor/html-editor.util';

/** Loads stored HTML into the visual editor, as the admin pages do, and returns what it would save. */
export function loadInEditor(html: string): string {
  const element = document.createElement('div');
  document.body.appendChild(element);
  const editor = new Editor({
    element,
    extensions: [
      StarterKit.configure({
        link: { openOnClick: false, autolink: true, HTMLAttributes: { target: null, rel: null, class: null } },
      }),
      Image,
    ],
    content: html,
  });
  return editor.isEmpty ? '' : cleanHtml(editor.getHTML());
}
