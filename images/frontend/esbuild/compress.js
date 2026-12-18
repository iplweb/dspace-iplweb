// Pre-compressed copies (.br, .gz) of the built browser files, what upstream's
// webpack build made with compression-webpack-plugin (webpack.browser.ts, same
// settings): JS, CSS, HTML, SVG and JSON files of at least 10 KiB that shrink
// below 80 %. The SSR server sends them (express-static-gzip, brotli first),
// so the proxy does not compress the same files again on every request.
// apply-site.js and the server's theme hashing refresh the copies of the
// files they rewrite. index.csr.html is left out: the server rewrites it at
// every start.
//
// Usage: node compress.js <dist/browser directory>
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const util = require('util');
const zlib = require('zlib');

// zlib's asynchronous calls run in libuv's thread pool (4 threads by default);
// set before the first one.
process.env.UV_THREADPOOL_SIZE = String(Math.min(8, Math.max(1, os.availableParallelism() - 1)));

const brotli = util.promisify(zlib.brotliCompress);
const gzip = util.promisify(zlib.gzip);

const TEST = /\.(js|css|html|svg|json)$/;
const THRESHOLD = 10240;
const MIN_RATIO = 0.8;
const SKIP = new Set(['index.csr.html']);

function files(dir) {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) return files(p);
    return TEST.test(e.name) && !SKIP.has(e.name) ? [p] : [];
  });
}

async function compress(file) {
  const buf = await fs.promises.readFile(file);
  if (buf.length < THRESHOLD) return 0;
  let written = 0;
  const variants = [
    ['.br', () => brotli(buf, { params: { [zlib.constants.BROTLI_PARAM_QUALITY]: 11, [zlib.constants.BROTLI_PARAM_SIZE_HINT]: buf.length } })],
    ['.gz', () => gzip(buf, { level: 9 })],
  ];
  for (const [ext, run] of variants) {
    const out = await run();
    if (out.length / buf.length < MIN_RATIO) {
      await fs.promises.writeFile(file + ext, out);
      written++;
    }
  }
  return written;
}

async function main(dir) {
  if (!dir || !fs.existsSync(dir)) {
    console.error('usage: compress.js <dist/browser directory>');
    process.exit(2);
  }
  const queue = files(dir);
  const total = queue.length;
  let written = 0;
  const workers = Array.from({ length: Number(process.env.UV_THREADPOOL_SIZE) }, async () => {
    while (queue.length) {
      const n = await compress(queue.pop());
      written += n;
    }
  });
  await Promise.all(workers);
  console.log(`compress: ${written} .br/.gz file(s) for ${total} candidate file(s) in ${dir}`);
}

main(process.argv[2]).catch((e) => {
  console.error(e);
  process.exit(1);
});
