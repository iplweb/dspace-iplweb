// Build-time helper: let the privacy statement and the end user agreement
// pages show per-installation text from site/texts/ (see apply-site.js).
//
// The upstream templates hold hard-coded English text. We wrap them so that a
// translation key, filled at container start from site/texts/<page>.<lang>.html,
// takes precedence when it is set:
//   privacy:            Site "dspace.cms.privacy-statement" (CMS metadata, read by
//                       the overlay component) > site text > upstream text
//   end user agreement: Site "dc.rights" (upstream, editable as CMS metadata)
//                       > site text > upstream text
// Unset keys translate to themselves, which is how "not set" is detected.
//
// Usage: node patch-templates.js <dspace-angular source dir>
// Fails the build if the upstream templates no longer look as expected.
'use strict';
const fs = require('fs');
const path = require('path');

const root = process.argv[2];
if (!root) {
  console.error('usage: node patch-templates.js <source dir>');
  process.exit(2);
}

const MARK = '<!-- dspace-iplweb: site text -->';

function siteBlock(key) {
  return `@let siteText = '${key}' | translate;\n`;
}

function siteDiv() {
  return '<div class="site-text" [innerHTML]="siteText"></div>';
}

function patch(rel, transform) {
  const file = path.join(root, rel);
  const src = fs.readFileSync(file, 'utf8');
  if (src.includes(MARK)) {
    console.log(`${rel}: already patched`);
    return;
  }
  const out = transform(src);
  fs.writeFileSync(file, out);
  console.log(`${rel}: patched`);
}

function splitHeading(rel, src) {
  const nl = src.indexOf('\n');
  const first = src.slice(0, nl);
  if (!/^<h1>.*<\/h1>\s*$/.test(first)) {
    throw new Error(`${rel}: expected the first line to be the <h1> heading, got: ${first}`);
  }
  return [first, src.slice(nl + 1)];
}

const PRIVACY = 'src/app/info/privacy/privacy-content/privacy-content.component.html';
patch(PRIVACY, (src) => {
  const [heading, rest] = splitHeading(PRIVACY, src);
  const key = 'iplweb.site.privacy';
  // privacyText$ (Site metadata) comes from the component in images/frontend/overlay.
  return `${heading}\n${MARK}\n${siteBlock(key)}` +
    '@if (privacyText$ | async; as text) {\n  <ds-markdown-viewer [value]="text"></ds-markdown-viewer>\n' +
    `} @else if (siteText && siteText !== '${key}') {\n  ${siteDiv()}\n} @else {\n${rest}\n}\n`;
});

const EUA = 'src/app/info/end-user-agreement/end-user-agreement-content/end-user-agreement-content.component.html';
patch(EUA, (src) => {
  const [heading, rest] = splitHeading(EUA, src);
  const key = 'iplweb.site.end-user-agreement';
  const elseLine = '} @else {';
  const count = rest.split(elseLine).length - 1;
  if (!rest.trimStart().startsWith('@if (userAgreementText$') || count !== 1) {
    throw new Error(`${EUA}: expected "@if (userAgreementText$ ...) {...} @else {...}"`);
  }
  return `${heading}\n${MARK}\n${siteBlock(key)}` + rest.replace(elseLine,
    `} @else if (siteText && siteText !== '${key}') {\n  ${siteDiv()}\n} @else {`);
});

// Footer: upstream shows the "top footer" (Site "dspace.cms.footer", editable
// in Site texts) only with homePage.showTopFooter, which otherwise shows
// placeholder Lorem ipsum. Show the text whenever it is set; the placeholder
// still only with showTopFooter.
const FOOTER = 'src/app/footer/footer.component.html';
patch(FOOTER, (src) => {
  const before = '  @if (showTopFooter) {\n    <div class="top-footer">\n' +
    '      @if (footerMetadataValue$ | async; as footerMetadataValue) {\n' +
    '        <ds-markdown-viewer [value]="footerMetadataValue"></ds-markdown-viewer>\n';
  if (!src.includes(before)) {
    throw new Error(`${FOOTER}: expected the "@if (showTopFooter)" block with footerMetadataValue$`);
  }
  let out = `${MARK}\n@let footerText = footerMetadataValue$ | async;\n` +
    '@let footerBottomText = footerBottomText$ | async;\n' + src.replace(before,
    '  @if (showTopFooter || footerText) {\n    <div class="top-footer">\n' +
    '      @if (footerText; as footerMetadataValue) {\n' +
    '        <div class="container py-3"><ds-markdown-viewer [value]="footerMetadataValue"></ds-markdown-viewer></div>\n');
  // Credit after the LYRASIS link (which stays, BSD licence attribution):
  // "with dspace-iplweb improvements" / "wraz z poprawkami dspace-iplweb",
  // the words around the link from iplweb.footer.credit.before/.after (an
  // unset one is left out). The span starts with a space: Angular drops the
  // whitespace-only text between the LYRASIS link and it.
  const lyrasis = "{{ 'footer.link.lyrasis' | translate}}</a>\n      </p>\n";
  if (out.split(lyrasis).length !== 2) {
    throw new Error(`${FOOTER}: expected one LYRASIS link closing the copyright paragraph`);
  }
  out = out.replace(lyrasis, "{{ 'footer.link.lyrasis' | translate}}</a>\n" +
    "        @let creditBefore = 'iplweb.footer.credit.before' | translate;\n" +
    "        @let creditAfter = 'iplweb.footer.credit.after' | translate;\n" +
    "        <span class=\"iplweb-credit\"> {{ creditBefore === 'iplweb.footer.credit.before' ? '' : creditBefore }}\n" +
    '          <a class="text-white" href="https://dspace.iplweb.pl" rel="noopener">dspace-iplweb{{ iplwebVersionSuffix }}</a>\n' +
    "          {{ creditAfter === 'iplweb.footer.credit.after' ? '' : creditAfter }}</span>\n" +
    '      </p>\n');
  // "DSpace software 10.2": the DSpace version after the link text
  // (dspaceVersionSuffix, '' with CREDIT_VERSIONS=0).
  const dspace = "{{ 'footer.link.dspace' | translate}}</a>";
  if (out.split(dspace).length !== 2) {
    throw new Error(`${FOOTER}: expected one "footer.link.dspace" link`);
  }
  out = out.replace(dspace, "{{ 'footer.link.dspace' | translate}}{{ dspaceVersionSuffix }}</a>");
  // Bottom bar: Site "dspace.cms.footer-bottom" (footerBottomText$ from the
  // overlay component) replaces the copyright line and the links when set.
  const start = '    <div class="content-container align-self-center">\n';
  const end = '      </ul>\n    </div>\n';
  const i = out.indexOf(start);
  const j = i < 0 ? -1 : out.indexOf(end, i);
  if (i < 0 || j < 0 || out.indexOf(start, i + 1) >= 0) {
    throw new Error(`${FOOTER}: expected one "content-container" block (copyright line and links)`);
  }
  const stock = out.slice(i, j + end.length);
  out = out.slice(0, i) +
    '    @if (footerBottomText) {\n' +
    '      <div class="content-container align-self-center iplweb-footer-bottom" (click)="onFooterBottomClick($event)">\n' +
    '        <ds-markdown-viewer [value]="footerBottomText"></ds-markdown-viewer>\n' +
    '      </div>\n' +
    '    } @else {\n' + stock + '    }\n' + out.slice(j + end.length);
  return out;
});

// The footer component comes from images/frontend/overlay (footerBottomText$).
if (!fs.readFileSync(path.join(root, FOOTER.replace(/\.html$/, '.ts')), 'utf8').includes('footerBottomText$')) {
  throw new Error(`${FOOTER.replace(/\.html$/, '.ts')} is not the dspace-iplweb overlay version (no footerBottomText$)`);
}

// The two components come from images/frontend/overlay (Site metadata with the
// dspace-iplweb language rule); fail if the overlay was not applied.
for (const file of [PRIVACY, EUA]) {
  const ts = fs.readFileSync(path.join(root, file.replace(/\.html$/, '.ts')), 'utf8');
  if (!ts.includes('siteTextFor(')) {
    throw new Error(`${file.replace(/\.html$/, '.ts')} is not the dspace-iplweb overlay version (no siteTextFor)`);
  }
}

// Both components must import TranslateModule for the pipe used above.
for (const ts of [PRIVACY, EUA].map((p) => p.replace(/\.html$/, '.ts'))) {
  const src = fs.readFileSync(path.join(root, ts), 'utf8');
  if (!src.includes('TranslateModule')) {
    throw new Error(`${ts}: TranslateModule is not imported, the template patch would not compile`);
  }
}
