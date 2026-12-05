// Entry of the CSS editor bundle (assets/appearance/vendor/codemirror.js),
// built by build.js with esbuild as a classic script: it defines
// window.dspaceCssEditor, loaded on demand by the appearance designer only.
import { EditorView, basicSetup } from 'codemirror';
import { css } from '@codemirror/lang-css';
import { keymap } from '@codemirror/view';
import { indentWithTab } from '@codemirror/commands';

window.dspaceCssEditor = {
  /** Create an editor in parent; onChange(text) after every edit. */
  create(parent, text, onChange) {
    const view = new EditorView({
      doc: text,
      parent,
      extensions: [
        basicSetup,
        css(),
        keymap.of([indentWithTab]),
        EditorView.lineWrapping,
        EditorView.updateListener.of((update) => {
          if (update.docChanged) {
            onChange(update.state.doc.toString());
          }
        }),
      ],
    });
    return {
      setValue(value) {
        if (value !== view.state.doc.toString()) {
          view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: value } });
        }
      },
      destroy() {
        view.destroy();
      },
    };
  },
};
