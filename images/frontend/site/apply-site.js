// Apply per-installation content from the site/ directory (mounted read-only
// at /site) to the built UI, at every container start, before the SSR server
// starts. Nothing here needs an image rebuild.
//
//   site/branding/logo.{svg,png,jpg,jpeg,webp,gif}  header logo
//   site/branding/favicon.{svg,ico,png}             browser icon(s)
//   site/branding/banner.{jpg,webp}                 home page banner
//   site/css/*.css                                  appended to the theme CSS
//   site/i18n/<lang>.json                           translation overrides
//   site/texts/privacy.<lang>.html                  privacy statement
//   site/texts/end-user-agreement.<lang>.html       end user agreement
//   UI_LANGUAGES / UI_DEFAULT_LANGUAGE (env)        languages in the menu
//   CREDIT_VERSIONS (env)                           versions in the footer (0: none)
//
// Files ending in .example are ignored. Documentation: docs/site.md.
//
// Idempotent: every file touched is first saved to /app/.site-orig, and every
// start begins by restoring those originals, so removing a file from site/
// and restarting the container brings back the upstream content.
'use strict';
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

const APP = '/app';
const SITE = process.env.SITE_MOUNT || '/site';
const BROWSER = 'dist/browser';
const ORIG = path.join(APP, '.site-orig');
const CREATED = path.join(ORIG, '.created.json');
const TOOLS = path.dirname(__filename);

// Upstream defaults extracted at build time (extract-defaults.js).
const DEFAULTS = JSON.parse(fs.readFileSync(path.join(TOOLS, 'defaults.json'), 'utf8'));
// Error reporting settings from SENTRY_* (images/frontend/error-reporting/settings.js).
const { errorReportingSettings } = require(path.join(TOOLS, 'error-reporting-settings.js'));

const TEXT_PAGES = {
  'privacy': 'iplweb.site.privacy',
  'end-user-agreement': 'iplweb.site.end-user-agreement',
};

class SiteError extends Error {}

const log = (msg) => console.log(`site: ${msg}`);
const warn = (msg) => console.error(`site: WARNING: ${msg}`);
const error = (msg) => console.error(`site: ERROR: ${msg}`);

// ---------------------------------------------------------------- bookkeeping

let created = [];

function abs(rel) {
  return path.join(APP, rel);
}

function walk(dir, base = dir) {
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) return walk(p, base);
    return [path.relative(base, p)];
  });
}

/** Put back every original file and delete every file we created before. */
function restore() {
  for (const rel of walk(ORIG)) {
    if (rel === '.created.json') continue;
    fs.copyFileSync(path.join(ORIG, rel), abs(rel));
  }
  if (fs.existsSync(CREATED)) {
    for (const rel of JSON.parse(fs.readFileSync(CREATED, 'utf8'))) {
      fs.rmSync(abs(rel), { force: true });
    }
  }
  created = [];
}

/** Remember the original of rel (or that it did not exist) before changing it. */
function track(rel) {
  const backup = path.join(ORIG, rel);
  if (fs.existsSync(backup) || created.includes(rel)) return;
  if (fs.existsSync(abs(rel))) {
    fs.mkdirSync(path.dirname(backup), { recursive: true });
    fs.copyFileSync(abs(rel), backup);
  } else {
    created.push(rel);
  }
}

/** Write a file; refresh its pre-compressed .br/.gz siblings if it has them. */
function writeFile(rel, content) {
  track(rel);
  fs.mkdirSync(path.dirname(abs(rel)), { recursive: true });
  fs.writeFileSync(abs(rel), content);
  const buf = Buffer.isBuffer(content) ? content : Buffer.from(content);
  if (fs.existsSync(abs(rel) + '.br')) {
    track(rel + '.br');
    fs.writeFileSync(abs(rel) + '.br', zlib.brotliCompressSync(buf));
  }
  if (fs.existsSync(abs(rel) + '.gz')) {
    track(rel + '.gz');
    fs.writeFileSync(abs(rel) + '.gz', zlib.gzipSync(buf, { level: 9 }));
  }
}

function siteFiles(sub) {
  const dir = path.join(SITE, sub);
  if (!fs.existsSync(dir)) return [];
  // *.example files (as shipped in site.example/) and dotfiles are inactive.
  return fs.readdirSync(dir)
    .filter((f) => !f.startsWith('.') && !f.endsWith('.example'))
    .filter((f) => fs.statSync(path.join(dir, f)).isFile())
    .sort();
}

// ------------------------------------------------------------------- images

/** Width and height of a PNG, JPEG, GIF, WebP or ICO image, or null. */
function imageSize(buf) {
  if (buf.length > 24 && buf.toString('ascii', 1, 4) === 'PNG') {
    return { w: buf.readUInt32BE(16), h: buf.readUInt32BE(20) };
  }
  if (buf.length > 10 && buf.toString('ascii', 0, 3) === 'GIF') {
    return { w: buf.readUInt16LE(6), h: buf.readUInt16LE(8) };
  }
  if (buf.length > 30 && buf.toString('ascii', 0, 4) === 'RIFF' && buf.toString('ascii', 8, 12) === 'WEBP') {
    const chunk = buf.toString('ascii', 12, 16);
    if (chunk === 'VP8 ') return { w: buf.readUInt16LE(26) & 0x3fff, h: buf.readUInt16LE(28) & 0x3fff };
    if (chunk === 'VP8L') {
      const b = buf.readUInt32LE(21);
      return { w: (b & 0x3fff) + 1, h: ((b >> 14) & 0x3fff) + 1 };
    }
    if (chunk === 'VP8X') return { w: buf.readUIntLE(24, 3) + 1, h: buf.readUIntLE(27, 3) + 1 };
    return null;
  }
  if (buf.length > 4 && buf[0] === 0xff && buf[1] === 0xd8) {
    let i = 2;
    while (i + 9 < buf.length) {
      if (buf[i] !== 0xff) return null;
      const marker = buf[i + 1];
      const len = buf.readUInt16BE(i + 2);
      // SOF0..SOF15 except DHT (c4), JPG (c8) and DAC (cc)
      if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) {
        return { w: buf.readUInt16BE(i + 7), h: buf.readUInt16BE(i + 5) };
      }
      i += 2 + len;
    }
    return null;
  }
  if (buf.length > 8 && buf.readUInt16LE(0) === 0 && buf.readUInt16LE(2) === 1) {
    return { w: buf[6] || 256, h: buf[7] || 256 };
  }
  return null;
}

const MIME = {
  '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif',
  '.webp': 'image/webp', '.ico': 'image/x-icon', '.svg': 'image/svg+xml',
};

/** An SVG document for the image: the file itself, or a raster image embedded in SVG. */
function asSvg(file) {
  const ext = path.extname(file).toLowerCase();
  const buf = fs.readFileSync(file);
  if (ext === '.svg') return buf;
  const size = imageSize(buf);
  if (!size) throw new SiteError(`cannot read the image dimensions of ${file}`);
  const href = `data:${MIME[ext]};base64,${buf.toString('base64')}`;
  return `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" ` +
    `width="${size.w}" height="${size.h}" viewBox="0 0 ${size.w} ${size.h}">` +
    `<image width="${size.w}" height="${size.h}" href="${href}" xlink:href="${href}"/></svg>\n`;
}

/** The first existing site/branding/<name>.<ext>, in the order of exts. */
function branding(name, exts) {
  for (const ext of exts) {
    const p = path.join(SITE, 'branding', `${name}.${ext}`);
    if (fs.existsSync(p)) return p;
  }
  return null;
}

function applyBranding() {
  const logo = branding('logo', ['svg', 'png', 'jpg', 'jpeg', 'webp', 'gif']);
  if (logo) {
    writeFile(`${BROWSER}/assets/images/dspace-logo.svg`, asSvg(logo));
    log(`logo from ${logo}`);
  }

  const fav = `${BROWSER}/assets/dspace/images/favicons`;
  const svg = branding('favicon', ['svg']);
  const png = branding('favicon', ['png']);
  const ico = branding('favicon', ['ico']);
  if (ico) writeFile(`${fav}/favicon.ico`, fs.readFileSync(ico));
  if (png) {
    for (const f of ['apple-touch-icon.png', 'android-chrome-192x192.png', 'android-chrome-512x512.png']) {
      writeFile(`${fav}/${f}`, fs.readFileSync(png));
    }
  }
  // Browsers prefer the SVG icon, so it must not stay the DSpace one.
  const svgSource = svg || png || ico;
  if (svgSource) {
    writeFile(`${fav}/favicon.svg`, asSvg(svgSource));
    log(`favicon from ${[svg, png, ico].filter(Boolean).join(', ')}`);
  }

  const name = process.env.dspace__P__name;
  if (name) {
    const rel = `${fav}/manifest.webmanifest`;
    const manifest = JSON.parse(fs.readFileSync(abs(rel), 'utf8'));
    manifest.name = name;
    manifest.short_name = name;
    writeFile(rel, JSON.stringify(manifest, null, 4) + '\n');
  }

  // The <picture> lists WebP first; a JPEG served under the .webp names is
  // still decoded by browsers (they sniff image content), so one file is enough.
  const jpg = branding('banner', ['jpg', 'jpeg']);
  const webp = branding('banner', ['webp']);
  if (jpg || webp) {
    for (const size of ['banner', 'banner-half', 'banner-tall']) {
      writeFile(`${BROWSER}/assets/dspace/images/${size}.jpg`, fs.readFileSync(jpg || webp));
      writeFile(`${BROWSER}/assets/dspace/images/${size}.webp`, fs.readFileSync(webp || jpg));
    }
    log(`home page banner from ${[jpg, webp].filter(Boolean).join(', ')}`);
  }
}

// ---------------------------------------------------------------------- CSS

function applyCss() {
  const files = siteFiles('css').filter((f) => f.endsWith('.css'));
  if (!files.length) return;
  const extra = files.map((f) =>
    `\n/* site/css/${f} */\n` + fs.readFileSync(path.join(SITE, 'css', f), 'utf8')).join('\n');
  // Every theme's stylesheet; the server hashes the active one at start, so the
  // changed content also gets a new URL (no stale browser cache).
  const themes = fs.readdirSync(abs(BROWSER)).filter((f) => /^[\w-]+-theme\.css$/.test(f));
  for (const t of themes) {
    const rel = `${BROWSER}/${t}`;
    writeFile(rel, fs.readFileSync(abs(rel), 'utf8') + '\n' + extra + '\n');
  }
  log(`custom CSS (${files.join(', ')}) appended to ${themes.join(', ')}`);
}

// --------------------------------------------------------------------- i18n

function hashedI18n(dir, lang) {
  const re = new RegExp(`^${lang.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\.[0-9a-f]{32}\\.json$`);
  const found = fs.readdirSync(abs(dir)).filter((f) => re.test(f));
  return found.length === 1 ? `${dir}/${found[0]}` : null;
}

function readJsonObject(file) {
  let data;
  try {
    data = JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch (e) {
    if (e instanceof SyntaxError) {
      error(`${file} is not valid JSON, skipped: ${e.message}`);
      return null;
    }
    throw e;
  }
  if (typeof data !== 'object' || data === null || Array.isArray(data) ||
      Object.values(data).some((v) => typeof v !== 'string')) {
    error(`${file} must be a JSON object of "key": "text" pairs, skipped`);
    return null;
  }
  return data;
}

function applyI18n() {
  const perLang = {};
  const add = (lang, entries, source) => {
    perLang[lang] = Object.assign(perLang[lang] || {}, entries);
    log(`${source}: ${Object.keys(entries).length} translation(s) for ${lang}`);
  };

  for (const f of siteFiles('i18n')) {
    const m = f.match(/^([\w-]+)\.json$/);
    if (!m) {
      warn(`site/i18n/${f} ignored (expected <lang>.json)`);
      continue;
    }
    const data = readJsonObject(path.join(SITE, 'i18n', f));
    if (data) add(m[1], data, `site/i18n/${f}`);
  }
  for (const f of siteFiles('texts')) {
    const m = f.match(/^([\w-]+)\.([\w-]+)\.html$/);
    if (!m || !TEXT_PAGES[m[1]]) {
      warn(`site/texts/${f} ignored (expected ${Object.keys(TEXT_PAGES).join('|')}.<lang>.html)`);
      continue;
    }
    const html = fs.readFileSync(path.join(SITE, 'texts', f), 'utf8').trim();
    if (html) add(m[2], { [TEXT_PAGES[m[1]]]: html }, `site/texts/${f}`);
  }

  for (const [lang, entries] of Object.entries(perLang)) {
    // The SSR server and the browsers (when switching language) read the
    // same file, dist/browser/assets/i18n (the esbuild build copies the
    // assets to dist/browser only, images/frontend/esbuild/convert.js).
    for (const dir of [`${BROWSER}/assets/i18n`]) {
      const rel = hashedI18n(dir, lang);
      if (!rel) {
        error(`no translation file for language "${lang}" in ${dir}, overrides skipped`);
        continue;
      }
      const messages = JSON.parse(fs.readFileSync(abs(rel), 'utf8'));
      Object.assign(messages, entries);
      writeFile(rel, JSON.stringify(messages));
    }
  }
}

// ------------------------------------------------------------ runtime config

/** config/config.prod.yml: read by the UI server after config.yml. JSON is valid YAML. */
function applyConfig() {
  const config = {};
  const raw = (process.env.UI_LANGUAGES || '').trim();
  if (raw) {
    const known = DEFAULTS.languages;
    const codes = raw.split(/[\s,]+/).filter(Boolean);
    const languages = [];
    for (const code of codes) {
      const lang = known.find((l) => l.code.toLowerCase() === code.toLowerCase());
      if (!lang) {
        error(`UI_LANGUAGES: unknown language "${code}" (known: ${known.map((l) => l.code).join(', ')})`);
        continue;
      }
      languages.push({ code: lang.code, label: lang.label, active: true });
    }
    if (languages.length) {
      config.languages = languages;
      const wanted = (process.env.UI_DEFAULT_LANGUAGE || '').trim();
      const def = wanted ? languages.find((l) => l.code.toLowerCase() === wanted.toLowerCase()) : languages[0];
      if (!def) error(`UI_DEFAULT_LANGUAGE "${wanted}" is not one of UI_LANGUAGES`);
      // DSpace 10 has no separate default language: fallbackLanguage is used
      // when the browser asks for none of the active languages, and for
      // translation keys missing in the current language.
      config.fallbackLanguage = (def || languages[0]).code;
      log(`languages: ${languages.map((l) => l.code).join(', ')} (default ${config.fallbackLanguage})`);
      const envDefault = process.env.DSPACE_FALLBACKLANGUAGE;
      if (envDefault && !languages.some((l) => l.code === envDefault)) {
        warn(`DSPACE_FALLBACKLANGUAGE=${envDefault} overrides the default but is not in UI_LANGUAGES`);
      }
    }
  }
  // Let administrators edit the end user agreement (Site dc.rights), the
  // privacy statement, the default deposit licence and the bottom footer bar
  // (fields added by the backend image) in "Edit CMS metadata", next to the
  // upstream home page and footer texts.
  config.cms = {
    metadataList: [...new Set([...DEFAULTS.cmsMetadataList, 'dspace.cms.footer-bottom',
      'dc.rights', 'dspace.cms.privacy-statement', 'dspace.cms.deposit-license'])],
  };
  // Error reporting (docs/error-reporting.md): the browser gets the DSN with
  // the rest of the configuration; the SSR server reads SENTRY_* itself.
  const reporting = errorReportingSettings(process.env);
  reporting.problems.forEach(warn);
  if (reporting.dsn) {
    config.errorReporting = {
      dsn: reporting.dsn,
      environment: reporting.environment,
      release: reporting.release,
      tracesSampleRate: reporting.tracesSampleRate,
    };
    log(`error reporting: on (environment ${reporting.environment}, release ${reporting.release})`);
  }
  // Versions in the footer: "DSpace software 10.2", "dspace-iplweb 0.5.2"
  // (footer component, footerVersions). The image knows them
  // (IPLWEB_*_VERSION, Dockerfile); CREDIT_VERSIONS=0 or false leaves them out.
  config.footerVersions = footerVersions(process.env);
  writeFile('config/config.prod.yml', '# Generated at container start by apply-site.js; do not edit.\n' +
    JSON.stringify(config, null, 2) + '\n');
}

/** The versions the footer names, {} with CREDIT_VERSIONS=0/false. */
function footerVersions(env) {
  if (/^(0|false|no|off)$/i.test((env.CREDIT_VERSIONS || '').trim())) {
    return {};
  }
  const versions = {};
  if ((env.IPLWEB_DSPACE_VERSION || '').trim()) versions.dspace = env.IPLWEB_DSPACE_VERSION.trim();
  if ((env.IPLWEB_STACK_VERSION || '').trim()) versions.dspaceIplweb = env.IPLWEB_STACK_VERSION.trim();
  return versions;
}

// ---------------------------------------------------------------------- main

function main() {
  restore();
  try {
    applyConfig();
    if (fs.existsSync(SITE)) {
      try {
        applyBranding();
      } catch (e) {
        if (!(e instanceof SiteError)) throw e;
        error(`branding: ${e.message}`);
      }
      applyCss();
      applyI18n();
    } else {
      log(`${SITE} not mounted, upstream content only`);
    }
  } finally {
    fs.mkdirSync(ORIG, { recursive: true });
    fs.writeFileSync(CREATED, JSON.stringify(created));
  }
}

main();
