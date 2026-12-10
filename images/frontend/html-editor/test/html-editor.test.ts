// Tests of the visual editor's HTML helpers (overlay
// src/app/shared/iplweb-html-editor/html-editor.util.ts) and of TipTap
// loading stored HTML, in a real browser,
// headless Chromium: jsdom would not show the bug they guard against, an
// event handler in stored HTML running while the editor reads that HTML.
// Run: cd images/frontend/html-editor && npm ci && npx playwright-core install chromium && npm test
import assert from 'node:assert/strict';
import path from 'node:path';
import {
  after,
  before,
  describe,
  it,
} from 'node:test';

import { build } from 'esbuild';
import {
  Browser,
  chromium,
  Page,
} from 'playwright-core';

const ENTRY = path.resolve(__dirname, 'browser-entry.ts');

/** Stored HTML that runs code if it is parsed in the page's document; each handler records its name. */
const PAYLOADS: Record<string, string> = {
  'img onerror': '<p>Text</p><img src=x onerror="__ran.push(\'img\')">',
  'script': '<script>__ran.push(\'script\')</script><p>Text</p>',
  'svg image onerror': '<svg><image href="x" onerror="__ran.push(\'svg\')"></image></svg>',
  'video source onerror': '<video><source src="x" onerror="__ran.push(\'video\')"></video>',
  'details ontoggle': '<details open ontoggle="__ran.push(\'details\')"><summary>s</summary>d</details>',
  'iframe srcdoc': '<iframe srcdoc="<script>parent.__ran.push(\'iframe\')</script>"></iframe>',
};

let browser: Browser;
let utilJs: string;

before(async () => {
  const out = await build({
    entryPoints: [ENTRY],
    bundle: true,
    format: 'iife',
    globalName: 'HtmlEditorUtil',
    write: false,
    target: 'es2022',
  });
  utilJs = out.outputFiles[0].text;
  try {
    browser = await chromium.launch();
  } catch (e) {
    throw new Error(`Cannot start Chromium; install it with "npx playwright-core install chromium".\n${e}`);
  }
});

after(async () => {
  await browser?.close();
});

async function freshPage(): Promise<Page> {
  const page = await browser.newPage();
  await page.setContent('<!DOCTYPE html><html><head></head><body></body></html>');
  await page.evaluate('window.__ran = []');
  await page.addScriptTag({ content: utilJs });
  return page;
}

/** What ran after the call: handlers fire asynchronously (image errors, toggle events). */
async function ranAfter(page: Page, call: string): Promise<string[]> {
  await page.evaluate(call);
  await page.waitForTimeout(500);
  return page.evaluate('window.__ran') as Promise<string[]>;
}

describe('stored HTML parsed by the editor does not run', () => {
  it('the old way (an element of the page document) runs it: the test sees the bug', async () => {
    const page = await freshPage();
    const html = JSON.stringify(PAYLOADS['img onerror']);
    await page.evaluate(`document.createElement('div').innerHTML = ${html}`);
    await page.waitForFunction('window.__ran.length > 0', undefined, { timeout: 5000 });
    assert.deepEqual(await page.evaluate('window.__ran'), ['img']);
    await page.close();
  });

  for (const [name, payload] of Object.entries(PAYLOADS)) {
    for (const fn of ['cleanHtml', 'normaliseHtml', 'inertContainer']) {
      it(`${fn}: ${name}`, async () => {
        const page = await freshPage();
        const ran = await ranAfter(page, `HtmlEditorUtil.${fn}(${JSON.stringify(payload)})`);
        assert.deepEqual(ran, []);
        await page.close();
      });
    }
  }

  for (const [name, payload] of Object.entries(PAYLOADS)) {
    it(`the TipTap editor loading it: ${name}`, async () => {
      const page = await freshPage();
      const ran = await ranAfter(page, `HtmlEditorUtil.loadInEditor(${JSON.stringify(payload)})`);
      assert.deepEqual(ran, []);
      await page.close();
    });
  }

  it('the editor saves an image without its event handler', async () => {
    const page = await freshPage();
    const saved = await page.evaluate(`HtmlEditorUtil.loadInEditor(${JSON.stringify(PAYLOADS['img onerror'])})`);
    assert.equal(saved, '<p>Text</p><img src="x">');
    await page.close();
  });

  it('inertContainer parses in a document without a browsing context', async () => {
    const page = await freshPage();
    const result = await page.evaluate(`(() => {
      const div = HtmlEditorUtil.inertContainer('<p>a</p>');
      return {
        samePageDocument: div.ownerDocument === document,
        hasWindow: div.ownerDocument.defaultView !== null,
        html: div.innerHTML,
      };
    })()`);
    assert.deepEqual(result, { samePageDocument: false, hasWindow: false, html: '<p>a</p>' });
    await page.close();
  });
});

describe('the helpers still do their job', () => {
  let page: Page;
  before(async () => {
    page = await freshPage();
  });
  after(async () => {
    await page.close();
  });
  const run = (call: string) => page.evaluate(`HtmlEditorUtil.${call}`);

  it('cleanHtml unwraps paragraphs in list items and quotes, drops empty paragraphs at the ends', async () => {
    assert.equal(
      await run(`cleanHtml('<p></p><ul><li><p>a</p></li></ul><blockquote><p>q</p></blockquote><p></p>')`),
      '<ul><li>a</li></ul><blockquote>q</blockquote>',
    );
  });

  it('cleanHtml keeps a paragraph that has text next to it', async () => {
    assert.equal(await run(`cleanHtml('<ul><li>x<p>a</p></li></ul>')`), '<ul><li>x<p>a</p></li></ul>');
  });

  it('normaliseHtml ignores attribute order, whitespace and empty paragraphs', async () => {
    assert.equal(
      await run(`normaliseHtml('<p><a title="t" href="/x">l</a></p>\\n  <p></p>')`),
      await run(`normaliseHtml('<p><a href="/x" title="t">l</a></p>')`),
    );
  });

  it('normaliseHtml tells different texts apart', async () => {
    assert.notEqual(await run(`normaliseHtml('<p>a</p>')`), await run(`normaliseHtml('<p>b</p>')`));
  });

  it('isPlainText', async () => {
    assert.equal(await run(`isPlainText('Just text.')`), true);
    assert.equal(await run(`isPlainText('<b>x</b>')`), false);
    assert.equal(await run(`isPlainText('# Heading')`), false);
  });
});
