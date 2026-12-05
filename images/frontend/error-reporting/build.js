// Build-time step of the optional error reporting (docs/error-reporting.md;
// code in overlay src/app/iplweb-error-reporting), run in the image build
// after the overlay is copied and the Sentry browser SDK is installed:
//
//   1. patch upstream files (each patch checks the text it expects and fails
//      the build if upstream changed):
//        src/app/app.config.ts                  error handler + SDK loader
//        src/config/app-config.interface.ts     errorReporting section
//        src/config/default-app-config.ts       its defaults (off)
//        server.ts                              SSR render failures reported
//   2. bundle the SSR instrumentation (ssr/instrument.ts, @sentry/node-core
//      light mode, no OpenTelemetry) and the test sender (ssr/send-test.ts)
//      into dist/*.cjs: preloaded by PM2 (node --require) / run by
//      "make error-reporting-test".
//
// Usage: node build.js <dspace-angular source dir>
'use strict';
const fs = require('fs');
const path = require('path');

const root = process.argv[2];
if (!root) {
  console.error('usage: node build.js <source dir>');
  process.exit(2);
}
const HERE = __dirname;
const MARK = 'dspace-iplweb: error reporting';
const src = (rel) => path.join(root, rel);

function patch(rel, edits) {
  const file = src(rel);
  let text = fs.readFileSync(file, 'utf8');
  if (text.includes(MARK)) {
    console.log(`${rel}: already patched`);
    return;
  }
  for (const [anchor, replacement] of edits) {
    if (text.split(anchor).length !== 2) {
      throw new Error(`${rel}: expected exactly one occurrence of ${JSON.stringify(anchor)}`);
    }
    text = text.replace(anchor, () => replacement);
  }
  fs.writeFileSync(file, text);
  console.log(`${rel}: patched`);
}

// ------------------------------------------------------------------ patches

patch('src/app/app.config.ts', [
  ["import { MENUS } from './app.menus';\n",
    "import { MENUS } from './app.menus';\n" +
    `// ${MARK}\nimport { provideIplwebErrorReporting } from './iplweb-error-reporting/error-reporting.service';\n`],
  ['    provideEnvironmentNgxMask(),\n',
    `    provideEnvironmentNgxMask(),\n    // ${MARK} (no-op without a DSN)\n    ...provideIplwebErrorReporting(),\n`],
]);

patch('src/config/app-config.interface.ts', [
  ["import { CmsMetadata } from './cms-metadata';\n",
    "import { CmsMetadata } from './cms-metadata';\n" +
    `// ${MARK}\nimport { ErrorReportingConfig } from '../app/iplweb-error-reporting/error-reporting.model';\n`],
  ['  cms: CmsMetadata;\n}\n',
    `  cms: CmsMetadata;\n  /** ${MARK}: Sentry/GlitchTip, off without a DSN (written from .env at container start) */\n` +
    '  errorReporting?: ErrorReportingConfig;\n}\n'],
]);

patch('src/config/default-app-config.ts', [
  ['  cms: CmsMetadata = {\n',
    `  // ${MARK}: off; apply-site.js fills it from SENTRY_* in .env\n` +
    "  errorReporting = { dsn: '', environment: 'production', release: '', tracesSampleRate: 0 };\n\n" +
    '  cms: CmsMetadata = {\n'],
]);

// SSR failures are caught (the page falls back to client-side rendering) and
// would never reach the SDK: report them.
patch('server.ts', [
  ["        console.warn('Error in server-side rendering (SSR)');\n",
    "        console.warn('Error in server-side rendering (SSR)');\n" +
    `        // ${MARK} (set by the SSR instrumentation only when a DSN is configured)\n` +
    '        (globalThis as any).__dspaceIplwebErrorReporter?.captureException(err, { tags: { ssr: \'render\' } });\n'],
]);

// -------------------------------------------------------------- SSR bundle

const esbuild = require(require.resolve('esbuild', { paths: [HERE] }));
for (const name of ['instrument', 'send-test']) {
  esbuild.buildSync({
    entryPoints: [path.join(HERE, 'ssr', `${name}.ts`)],
    outfile: path.join(HERE, 'dist', `${name}.cjs`),
    bundle: true,
    platform: 'node',
    target: 'node22',
    format: 'cjs',
    minify: true,
    legalComments: 'linked',
    logLevel: 'warning',
    // the model is shared with the browser code in the overlay
    alias: { '@iplweb-error-reporting': src('src/app/iplweb-error-reporting') },
  });
  console.log(`dist/${name}.cjs: bundled`);
}
