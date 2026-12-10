// dspace-iplweb: HTML helpers of the visual editor (html-editor.component.ts),
// kept free of Angular so they can be tested in a browser on their own
// (images/frontend/editor, npm test).
//
// The value they handle is stored HTML: Site metadata ("Site texts", end user
// agreement, news) that anyone with administrator rights, or a stolen admin
// session, may have saved as any HTML, through the REST API as well as through
// this editor. It is therefore parsed only in an inert document (see
// inertContainer), never in an element of the page's own document: there,
// even an element that is not attached to the page runs event handlers such
// as <img src=x onerror=...> as soon as its HTML is set.

/**
 * A <div> holding the HTML, parsed in a new document without a browsing
 * context (document.implementation.createHTMLDocument): such a document loads
 * no images and runs no scripts or event handlers, so the HTML can be walked,
 * changed and serialised without any of it taking effect.
 */
export function inertContainer(html: string): HTMLDivElement {
  const doc = document.implementation.createHTMLDocument('');
  const div = doc.createElement('div');
  div.innerHTML = html || '';
  return div;
}

/**
 * Unwraps the <p> the editor puts around the text of every list item and
 * quote (extra spacing on the pages, and not what people write by hand).
 */
export function unwrapParagraphs(div: HTMLElement): void {
  div.querySelectorAll('li > p:only-child, blockquote > p:only-child').forEach((p) => {
    const otherText = Array.from(p.parentElement.childNodes)
      .some((n) => n !== p && n.nodeType === Node.TEXT_NODE && n.textContent.trim() !== '');
    if (!otherText) {
      p.replaceWith(...Array.from(p.childNodes));
    }
  });
}

/** The editor's HTML as stored: paragraphs in lists unwrapped, no empty paragraphs at the ends. */
export function cleanHtml(html: string): string {
  const div = inertContainer(html);
  unwrapParagraphs(div);
  return div.innerHTML.replace(/^(<p><\/p>)+|(<p><\/p>)+$/g, '');
}

/** Serialised HTML in a comparable form: what the editor changes without changing the content is ignored. */
export function normaliseHtml(html: string): string {
  const div = inertContainer(html);
  unwrapParagraphs(div);
  // Attribute order does not matter.
  div.querySelectorAll('*').forEach((el) => {
    const attrs = Array.from(el.attributes).map((a) => [a.name, a.value])
      .sort(([a], [b]) => a.localeCompare(b));
    attrs.forEach(([name]) => el.removeAttribute(name));
    attrs.forEach(([name, value]) => el.setAttribute(name, value));
  });
  return div.innerHTML
    .replace(/>\s+</g, '><')
    .replace(/\s+/g, ' ')
    .replace(/<p><\/p>/g, '')
    .trim();
}

/** Plain text without markup or Markdown syntax: the editor only wraps it in a paragraph. */
export function isPlainText(text: string): boolean {
  return !/[<>]/.test(text) && !/(^|\n)\s*([#>*+-]|\d+\.)\s|[*_`]|\]\(/.test(text);
}
