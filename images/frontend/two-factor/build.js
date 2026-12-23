// Build-time step of the two-factor login (docs/two-factor.md; code in overlay
// src/app/iplweb-two-factor), run in the image build after the overlay is copied:
//
//   1. patch upstream files (each patch checks the text it expects and fails
//      the build if upstream changed):
//        src/app/core/auth/auth.interceptor.ts               passes on X-DSpace-Two-Factor of a refused login
//        src/app/shared/log-in/methods/password/...          the second step in place of the password form
//        src/app/profile-page/profile-page-routes.ts         /profile/two-factor
//        src/app/profile-page/profile-page.component.html    the card in the profile
//        src/app/access-control/.../eperson-form.component.* "Turn off two-factor login" for administrators
//        the profile page components, base and custom theme  (the card in their imports)
//   2. merge i18n/<lang>.json5 into src/assets/i18n/<lang>.json5.
//
// Usage: node build.js <dspace-angular source dir>
// No dependencies of its own (json5 comes from the dspace-angular tree).
'use strict';
const fs = require('fs');
const path = require('path');

const root = process.argv[2];
if (!root) {
  console.error('usage: node build.js <source dir>');
  process.exit(2);
}
const HERE = __dirname;
const MARK = 'dspace-iplweb: two-factor login';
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

// ------------------------------------------------------------------ login

patch('src/app/core/auth/auth.interceptor.ts', [
  ["import { CoreState } from '../core-state.model';\n",
    `// ${MARK}\nimport { TwoFactorLoginState } from '../../iplweb-two-factor/two-factor-login.state';\n` +
    "import { CoreState } from '../core-state.model';\n"],
  ['            // Create a new HttpResponse and return it, so it can be handle properly by AuthService.\n',
    `            // ${MARK}: does the login need a second step?\n` +
    '            if (this.isLoginResponse(error)) {\n' +
    "              this.inj.get(TwoFactorLoginState).refused(error.headers.get('X-DSpace-Two-Factor'));\n" +
    '            }\n\n' +
    '            // Create a new HttpResponse and return it, so it can be handle properly by AuthService.\n'],
]);

const PASSWORD = 'src/app/shared/log-in/methods/password/log-in-password.component';
patch(`${PASSWORD}.ts`, [
  ["import { fadeOut } from '../../../animations/fade';\n",
    `// ${MARK}\nimport { errorKey } from '../../../../iplweb-two-factor/two-factor.model';\n` +
    "import { TwoFactorLoginComponent } from '../../../../iplweb-two-factor/two-factor-login.component';\n" +
    "import { TwoFactorLoginState } from '../../../../iplweb-two-factor/two-factor-login.state';\n" +
    "import { fadeOut } from '../../../animations/fade';\n"],
  ['import {\n  Component,\n  Inject,\n', 'import {\n  Component,\n  Inject,\n  inject,\n'],
  ['    TranslateModule,\n  ],\n', '    TranslateModule,\n    TwoFactorLoginComponent,\n  ],\n'],
  ['  public showPassword = false;\n',
    '  public showPassword = false;\n\n' +
    `  /** ${MARK} */\n  readonly twoFactor = inject(TwoFactorLoginState);\n  readonly twoFactorErrorKey = errorKey;\n`],
  ['  public submit() {\n', '  public submit() {\n    this.twoFactor.problem.set(null);\n'],
]);
patch(`${PASSWORD}.html`, [
  ['<form class="form-login"\n',
    `<!-- ${MARK} -->\n@if (twoFactor.step()) {\n  <ds-iplweb-two-factor-login></ds-iplweb-two-factor-login>\n} @else {\n<form class="form-login"\n`],
  ['  @if ((error | async) && hasError) {\n',
    '  @if (twoFactor.problem(); as problem) {\n' +
    '    <div class="alert alert-danger" role="alert">{{ twoFactorErrorKey(problem) | translate }}</div>\n  }\n' +
    '  @if ((error | async) && hasError) {\n'],
  // the end of the file: "register" and "forgot password", also left out in the second step
  ['tabindex="0">{{"login.form.forgot-password" | translate}}</a>\n      }\n    </div>\n  }\n',
    'tabindex="0">{{"login.form.forgot-password" | translate}}</a>\n      }\n    </div>\n  }\n}\n'],
]);

// ---------------------------------------------------------------- profile

patch('src/app/profile-page/profile-page-routes.ts', [
  ["import { ThemedProfilePageComponent } from './themed-profile-page.component';\n",
    `// ${MARK}\nimport { TWO_FACTOR_ROUTE } from '../iplweb-two-factor/two-factor-routes';\n` +
    "import { ThemedProfilePageComponent } from './themed-profile-page.component';\n"],
  ["    data: { breadcrumbKey: 'profile', title: 'profile.title' },\n  },\n",
    "    data: { breadcrumbKey: 'profile', title: 'profile.title' },\n  },\n  TWO_FACTOR_ROUTE,\n"],
]);

const ACCESSIBILITY = `      <div class="card mb-4">\n        <div class="card-header">{{'profile.card.accessibility.header' | translate}}</div>\n`;
patch('src/app/profile-page/profile-page.component.html', [
  [ACCESSIBILITY, `      <!-- ${MARK} -->\n      <ds-iplweb-two-factor-card></ds-iplweb-two-factor-card>\n\n` + ACCESSIBILITY],
]);

for (const [file, app] of [
  ['src/app/profile-page/profile-page.component.ts', '..'],
  ['src/themes/custom/app/profile-page/profile-page.component.ts', '../../../../app'],
]) {
  const first = `import { SuggestionsNotificationComponent } from '${app}/notifications/suggestions/notification/suggestions-notification.component';\n`;
  patch(file, [
    [first, `// ${MARK}\nimport { TwoFactorCardComponent } from '${app}/iplweb-two-factor/two-factor-card.component';\n` + first],
    ['    TranslateModule,\n    VarDirective,\n', '    TranslateModule,\n    TwoFactorCardComponent,\n    VarDirective,\n'],
  ]);
}

// ---------------------------------------------------------- administrators

const EPERSON = 'src/app/access-control/epeople-registry/eperson-form/eperson-form.component';
const FORM_IMPORT = "import { FormComponent } from '../../../shared/form/form.component';\n";
patch(`${EPERSON}.ts`, [
  [FORM_IMPORT, `// ${MARK}\nimport { TwoFactorResetComponent } from '../../../iplweb-two-factor/two-factor-reset.component';\n` + FORM_IMPORT],
  ['    ThemedLoadingComponent,\n    TranslateModule,\n', '    ThemedLoadingComponent,\n    TranslateModule,\n    TwoFactorResetComponent,\n'],
]);
patch(`${EPERSON}.html`, [
  ['        @if (canImpersonate$ | async) {\n',
    `        <!-- ${MARK} -->\n        @if (activeEPerson$ | async; as eperson) {\n` +
    '          <ds-iplweb-two-factor-reset between [eperson]="eperson"></ds-iplweb-two-factor-reset>\n        }\n' +
    '        @if (canImpersonate$ | async) {\n'],
]);

// --------------------------------------------------------------------- i18n

const JSON5 = require(require.resolve('json5', { paths: [root] }));
for (const file of fs.readdirSync(path.join(HERE, 'i18n'))) {
  const m = /^([\w-]+)\.json5$/.exec(file);
  if (!m) continue;
  const target = src(`src/assets/i18n/${m[1]}.json5`);
  const base = JSON5.parse(fs.readFileSync(target, 'utf8'));
  const add = JSON5.parse(fs.readFileSync(path.join(HERE, 'i18n', file), 'utf8'));
  Object.assign(base, add);
  fs.writeFileSync(target, JSON.stringify(base, null, 2) + '\n');
  console.log(`${target}: ${Object.keys(add).length} two-factor login strings`);
}
