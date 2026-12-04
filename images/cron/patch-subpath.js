// Build-time patch: make the Cronicle web UI work under a URL prefix, e.g.
// https://<site>/cronicle/ behind Caddy (which strips the prefix), while it
// keeps working at the root of its own port (http://127.0.0.1:3012/).
//
// Upstream uses absolute paths (/api, /socket.io, /images). The patched client
// derives the prefix from the page address (app.base_path: "/cronicle" or "")
// and uses relative URLs or that prefix everywhere. It also:
//   - uses the DSpace login (external_user_api, see sso/cronicle-sso.js) only
//     under the prefix; at the root of the port the local login form stays,
//     as an emergency path that does not depend on DSpace;
//   - sends the logout to <prefix>/_auth/logout;
//   - connects the live job log to the server the page came from (single
//     server behind a proxy) instead of <job hostname>:<port>.
//
// Usage (in the Cronicle source dir, before `node bin/build.js dist`):
//   node patch-subpath.js .
// Every replacement must match exactly as often as expected, or the build fails
// (a new Cronicle version needs this file reviewed).
'use strict';
const fs = require('fs');
const path = require('path');

const root = process.argv[2] || '.';

function patch(rel, replacements) {
  const file = path.join(root, rel);
  let src = fs.readFileSync(file, 'utf8');
  for (const [from, to, expected = 1] of replacements) {
    const count = src.split(from).length - 1;
    if (count !== expected) {
      throw new Error(`${rel}: expected ${expected} occurrence(s) of ${JSON.stringify(from)}, found ${count}`);
    }
    src = src.split(from).join(to);
  }
  fs.writeFileSync(file, src);
  console.log(`${rel}: ${replacements.length} replacement(s)`);
}

patch('htdocs/index-dev.html', [
  ['href="/favicon.ico"', 'href="favicon.ico"'],
  ['src="/socket.io/socket.io.js"', 'src="socket.io/socket.io.js"'],
  ['src="/api/app/config"', 'src="api/app/config"'],
]);

patch('htdocs/css/style.css', [
  ['url(/images/', 'url(../images/', 4],
]);

patch('htdocs/js/app.js', [
  ["\tname: '',\n",
    "\tname: '',\n" +
    "\t// dspace-iplweb: URL prefix of the panel ('/cronicle' behind the proxy, '' on its own port)\n" +
    "\tbase_path: location.pathname.replace(/\\/[^\\/]*$/, ''),\n"],
  ["load_script( '/api/app/config' )", "load_script( 'api/app/config' )"],
  ["img.src = '/images/'+filename;", "img.src = 'images/'+filename;"],
  ["window.config = resp.config;\n",
    "window.config = resp.config;\n" +
    "\t\t// dspace-iplweb: DSpace login only behind the proxy, local login on the direct port\n" +
    "\t\tif (!app.base_path) resp.config.external_users = 0;\n"],
  ["app.api.post( '/api/user/external_login',", "app.api.post( 'user/external_login',"],
  ["var url = app.config.external_user_api;\n\t\turl += (url.match(/\\?/) ? '&' : '?') + 'logout=1';",
    "var url = app.base_path + '/_auth/logout';"],
  ['var socket = this.socket = io( url, {\n',
    "var socket = this.socket = io( url, {\n\t\t\tpath: app.base_path + '/socket.io',\n"],
  ['this.base_api_url = this.proto + location.host + config.base_api_uri;',
    'this.base_api_url = this.proto + location.host + app.base_path + config.base_api_uri;'],
]);

patch('htdocs/js/pages/JobDetails.class.js', [
  ["var url = app.proto + job.hostname + ':' + app.port;\n\t\tif (config.custom_live_log_socket_url) {",
    "var url = app.proto + job.hostname + ':' + app.port;\n" +
    '\t\tif (!config.web_direct_connect) {\n' +
    '\t\t\t// dspace-iplweb: one server behind a proxy, connect where the page came from\n' +
    '\t\t\turl = app.proto + location.host;\n' +
    '\t\t}\n' +
    '\t\telse if (config.custom_live_log_socket_url) {'],
  ['this.socket = io( url, {\n\t\t\tforceNew: true,',
    "this.socket = io( url, {\n\t\t\tpath: app.base_path + '/socket.io',\n\t\t\tforceNew: true,"],
  ["var remote_api_url = app.proto + job.hostname + ':' + app.port + config.base_api_uri;\n\t\tif (config.custom_live_log_socket_url) {",
    "var remote_api_url = app.proto + job.hostname + ':' + app.port + config.base_api_uri;\n" +
    '\t\tif (!config.web_direct_connect) {\n' +
    '\t\t\tremote_api_url = app.base_api_url;\n' +
    '\t\t}\n' +
    '\t\telse if (config.custom_live_log_socket_url) {'],
]);
