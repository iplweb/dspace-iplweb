# Two-factor login

With the two-factor login a password alone is not enough: the user also enters
a code from an app on the phone, or touches a security key. Each user turns it
on for the own account; nobody is forced to.

- **Authenticator app**: Google Authenticator, Microsoft Authenticator, Aegis,
  1Password, … (TOTP, RFC 6238: 6 digits, 30 seconds).
- **Security keys**: YubiKey and other FIDO2 keys, also the ones built into
  phones and laptops (WebAuthn). Up to 10 per account.
- **Recovery codes**: ten codes that work once each, for a lost phone or key.

The backend checks the second step, so it cannot be avoided by calling the REST
API directly.

## Turning it on for the site

Set `TWO_FACTOR_KEY` in `.env` (at least 32 random characters) and run
`make up`. `make init` generates it for a new installation; for an existing one:

    echo "TWO_FACTOR_KEY=$(openssl rand -hex 32)" >> .env && make up

Both web interfaces have it (`FRONTEND=plain` and `angular`). **Keep the key
with the backups and do not change it**: it encrypts the app secrets in the
database. With another key the apps' codes are refused; recovery codes and
security keys still work. Removing the key from `.env` turns the second step off
for everybody: passwords alone are enough again.

## For users

*Profile → Two-factor login*. Setting up asks for the password, shows a QR code
for the app and turns the login on after the first right code. Then the
recovery codes are shown, once: print them or keep them in a password manager.
Later changes (another phone, another key, turning it off) are confirmed with a
code or a key.

## Lost phone and no recovery codes

An administrator opens *Access control → People*, the account, and *Turn off
two-factor login*, after making sure that the request comes from the right
person. When no administrator can log in, on the server:

    make dspace ARGS='dsrun pl.iplweb.dspace.twofactor.ResetTwoFactor user@example.org'

## What it does not cover

- **Logins through another service** (OIDC, SAML, Shibboleth, ORCID) are not
  asked for the second step: turn it on in that service. An account that has
  both a password and such a login is only as strong as the weaker of the two.
- **dspace-cli** does not ask for a code yet; an account with the second step
  cannot log in there with the password. For scripts use a separate account
  without it. The [MCP server](mcp.md) does ask: its consent page recognises users
  logged in to the web interface, and its own login form has the second step.
- **SWORD** (off by default) cannot ask for a code: deposits with the password
  of such an account are refused.
- **Security keys belong to the host name** of `DSPACE_PUBLIC_URL`. After a
  change of the address users log in with a code and add their keys again.
  Keys need HTTPS (or `localhost`).
- Login tokens issued before the second step was turned on stay valid until they
  expire (30 minutes, renewed while the session is in use).

## Details

- A code works once. After 5 wrong codes in a row codes are refused for 15
  minutes; security keys work during that time.
- Security keys are asked for presence (a touch), not for a PIN: the password is
  the first factor.
- Turning the second step on or off, adding and removing keys, refused codes and
  resets are in the backend's log (`two-factor: …`), with the account's UUID.

### Data

The tables `iplweb_two_factor`, `iplweb_two_factor_key`,
`iplweb_two_factor_recovery` and `iplweb_two_factor_ticket` are created when first
needed, outside DSpace's own migrations, and are part of `make backup`. App
secrets are encrypted (AES-256-GCM); recovery codes and login tickets are stored
as SHA-256 hashes. Deleting an account deletes its rows. Standard DSpace ignores
the tables; to remove them: `DROP TABLE iplweb_two_factor_ticket,
iplweb_two_factor_recovery, iplweb_two_factor_key, iplweb_two_factor;`

### REST API

`POST /server/api/authn/login` with the right `user` and `password` of an account
with the second step answers 401 with the header `X-DSpace-Two-Factor`: base64url
JSON with `ticket` (valid 10 minutes), `methods` (`totp`, `key`, `recovery`) and
`publicKey` (WebAuthn request options, when there are keys). The second request to
the same address has `twoFactorTicket` and `twoFactorCode`, or
`twoFactorAssertion` (the browser's answer as JSON); it answers like a normal
login, or 401 with the header and `error`: `invalid`, `locked` or `expired`. A
client that knows the code at once may send `user`, `password` and `twoFactorCode`
together.

`/server/api/iplweb/two-factor` (GET: state; POST: `confirm`, `totp/start`,
`totp/finish`, `totp/remove`, `keys/start`, `keys/finish`, `keys/remove`,
`recovery-codes`, `disable`) manages the logged-in user's own account;
`users/<uuid>` (GET) and `users/<uuid>/reset` (POST) are for site administrators.
