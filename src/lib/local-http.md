# Browser-local HTTP and persistent WebSQL KV

## URL and dispatch contract

Nonremote WebSQL and Electron contexts use ordinary app-relative URLs by default:

```text
https://example.test/my-app/__taon/api/MyContext/tcp/Assets/download?key=a%2Fb&token=...
taon://localhost/__taon/api/MyContext/ipc/Assets/download?key=a%2Fb&token=...
```

`getThisControllerMethodFullUrl()` remains synchronous. `local-http-url.ts`
maps these URLs to the original Fetch Express route without duplicating its
context, decoding its path, or rebuilding its ordered query string. Custom
controller routes use the `_custom/` segment. Signatures must continue to be
verified against the controller's canonical key/payload, not the transient
public origin or deployment port. Never put access bearer tokens in links.

Once the context is initialized and the page is actually controlled:

* WebSQL: native request -> worker -> owning page -> Fetch Express.
* Electron: native request -> worker -> owning renderer -> dedicated preload
  `taonRequest` -> main's Fetch Express adapter.

Existing ng2-rest interceptors, resource strategies, response types and
observable APIs remain in place. Their lower dispatch functions are also used
behind the worker; they never recursively invoke the public fetch path.
Backend-initialization calls can use lower dispatch before readiness, avoiding
a cycle with their own page's startup.

`localHttp: false` explicitly retains the legacy private transport. It does
not make native image or anchor requests work through that transport.
`localHttpPublicBase` overrides the trusted application base; Electron main
must use the same base as its renderer. Remote contexts and routes outside the
reserved namespace remain ordinary HTTP.

## Shipping and lifecycle

The build system's Angular/Electron inside-structure generator copies
`assets/shared/taon-local-worker.js` to the application source root and includes
it as a root Angular asset. The script must be served as JavaScript, never an
index.html fallback. The registration scope is the app's deployment base.
Browser development requires localhost or HTTPS; an insecure LAN HTTP origin
is unsupported and startup reports an error.

The bridge is installed before control is awaited. The worker calls
`skipWaiting()` and `clients.claim()`. Initialization waits for an actual
matching controller, with a ten-second control deadline. It does not equate
`register()` or `ready` with control.

For Angular PWA applications, register `taon-local-worker.js?pwa=1` rather than
registering `ngsw-worker.js` independently. The combined script registers local
handling first and imports Angular's worker for other requests. The bridge
also recognizes an already active Angular worker and upgrades to this combined
owner. Applications must not subsequently register the competing Angular
script again. Unrelated workers are never unregistered.

Every matched fetch calls `respondWith()` synchronously. It never falls back
to the network or PWA app shell, including failures. Responses are `no-store`;
successful dispatches carry `X-Taon-Local-Handler: service-worker`.
Missing owners return 503, ambiguous owners 403, invalid contexts 404, and
dispatch deadlines 504.

Requests use separate MessageChannels and correlation IDs, transferable
ArrayBuffers, explicit credentials modes, filtered headers, and nullable
body bytes. HEAD and bodyless statuses have no response body. Buffered
requests are limited to 64 MiB. Timeout/cancellation signals are forwarded to
the page's native Request; application code must cooperate with its signal.
Cancellation cannot undo a mutation already performed, and uncertain
mutations are never retried by the local bridge.

Ownership is probed per request, so worker-global state need not survive a
restart. The requesting client ID is preferred. Navigation/download requests
without a usable client require exactly one ready, scoped context owner.
Independent tabs are not selected by enumeration order. Context destruction
removes its owner and closes its cookie/KV/object storage connections.

**Links are local to the running installation. They do not work with the
application closed or without a ready owning page, and are not publicly
shareable URLs.**

## Downloads

Chromium testing showed that an anchor's native `download` attribute can
bypass worker interception. An ordinary navigation anchor, with backend
`Content-Disposition: attachment`, did work through the worker.

A centralized capture listener handles only same-origin, reserved-namespace
anchors with an explicit `download` attribute. It uses native fetch followed
by a temporary Blob anchor, preserves backend filenames including RFC 5987
Unicode names, and revokes the Blob URL after consumption. Other HTTP and
external anchors are untouched. Failures are logged and emit
`taon:download-error`; no false successful download is reported.

This is a targeted download fallback, not an image resolver or a global fetch
patch. Images and native fetch use the ordinary generated URL directly.

## Packaged Electron origin

Register `registerElectronLocalHttpScheme()` **before** `app.whenReady()`.
It registers `taon` as standard, secure, fetch-enabled, CORS-enabled,
stream-enabled and Service Worker-enabled. After readiness call
`installElectronLocalHttpAssets(assetDirectory, windowSession)` on the session
used by application windows, then initialize contexts and load
`taon://localhost/`.

Development keeps the existing HTTP server. Configure its trusted base in
main with `configureElectronLocalHttpPublicBase()` before context
initialization. The testbench entry demonstrates both paths.

The static protocol handler permits only `taon://localhost`, GET/HEAD and
paths inside the configured asset directory. It refuses reserved API requests
that escaped worker handling rather than returning index.html.
Main's IPC adapter validates the main frame, trusted public base, context,
backend origin, method, exact registered route and binary body limit.
Keep contextIsolation, sandbox and webSecurity enabled and nodeIntegration
disabled. The worker never accesses Electron APIs.

Electron 30.5.1 genuinely packaged fixture tests verify worker registration,
control, controller-generated fetch/image/download URLs, main dispatch and
native download bytes. **No protocol-only API fallback was used.**

Changing from `file://` changes the browser storage origin. Existing file-origin
storage is preserved, not deleted or automatically migrated. SQLite paths,
filesystem buckets, app identity and session partition are not changed.
Applications with production browser-origin data should explicitly plan that
migration before adopting the new origin.

## Cookies and authentication

Synthetic worker responses are not used to install browser cookies. The
adapter captures separate Set-Cookie strings before combining/filtering
headers; it never splits on commas.

WebSQL keeps session cookies in sessionStorage and persistent cookies in
IndexedDB, scoped by application and context. Cookie headers are injected
into the Express facade, not into a guarded browser Request (which discards
forbidden Cookie headers). Incoming caller-supplied cookies are ignored.
Domain, path, expiry, Max-Age, Secure, SameSite and credentials omission are
applied at the local boundary. Persistent expiration cleanup uses the same
transactional KV engine.

**Simulated HttpOnly is not a security boundary against same-origin
JavaScript.** Do not use WebSQL/localStorage KV as a substitute for protected
authentication cookies.

Electron keeps local cookies in main's session cookie store under an isolated
synthetic HTTPS app/context path. Renderer-supplied Cookie headers are ignored,
HttpOnly secrets are not returned in response messages, and logout deletion
uses the same cookie paths. Real remote HTTP authentication is separate.

ng2-rest now deduplicates refreshes by stable callback identity, not one global
Promise for unrelated sessions. The session middleware supplies a stable
callback per middleware/context instance and retains backend authentication
in WebSQL builds.

## Persistent KV

The existing synchronous and asynchronous repositories/controllers retain
their APIs. Node's synchronous memory implementation, Node LowDB and
Cloudflare async branches remain separate.

Namespaces use:

```text
taon:kv:v1:<JSON [application, context, registered repository]>
```

Names use registered class names, not minified constructor names or transient
ports. Existing per-user/session key scopes remain part of repository keys.
Sync uses the `:sync` localStorage entry. Async uses an IndexedDB database with
`:async`, schema version 1, object store `records` and record key `state`.

```ts
{ version: 1, data: Record<string, unknown>,
  expirations: Record<string, number> }
```

Expiration keys are encoded path arrays, separate from user data. Expiry is
absolute milliseconds; TTL input is seconds and output uses existing ceil
rounding. Reads, enumeration and mutations clean expiry. Replacement removes
stale descendant expiration. Arrays replace wholesale; leaf merge preserves
siblings and ignores null/undefined/function leaves as before.

Sync reads localStorage on every call, with no deferred hydration or memory
cache; the first read after reload is genuinely synchronous. Values must be
acyclic JSON-compatible values. Unsupported values such as Date, Map, Blob,
nonfinite numbers and undefined throw rather than being silently serialized
lossily. Quota, disabled storage and corrupt records are surfaced.
localStorage read-modify-write is **not atomic across tabs**; concurrent
writers can overwrite each other.

Async operations read, modify and write in a single readwrite transaction.
Promises resolve only on transaction completion. Values use structured clone,
including Blob-backed browser object storage. Failed/aborted writes preserve
the previous record. Open/transaction deadlines are ten seconds; blocked
opens are explicit errors, version changes close connections, and disposal
closes owned connections. No unrelated databases/storage are cleared.

## Verification and remaining coverage

Repeatable generated-backend suite commands (run after `taon build:lib`):

```sh
node node_modules/vitest/vitest.mjs run --config vitest.config-backend.ts \
  dist/lib/local-http.test.js dist/lib/local-http.electron.test.js \
  dist/lib/base-classes/browser-kv-storage.test.js \
  dist/lib/base-classes/base-kv-sync-repository.test.js \
  dist/lib/base-classes/base-kv-repository.test.js \
  dist/lib/base-classes/base-storage-multipart.test.js
```

The Chromium tests use real workers, storage, Fetch Express routing and DOM
consumers. Localization/token metadata is mocked in their small transport
fixture; cookie authentication there is a fixture, not the production session
controller. Electron tests use a copied/renamed real runtime with
`app.isPackaged === true`, actual Taon contexts/controllers, a dedicated
sandboxed preload and native main download events. Dependency symlinks are
test scaffolding, not a complete distributable testbench build.

Visible database testbench cases cover sync/async KV contracts and writing and
reading a reload fixture. Keep existing WebSQL SQL data retention enabled when
testing production session reloads; KV persistence alone does not prevent an
application from deliberately recreating its SQL database.

Full testbench application/PWA release smoke, real production session
login/refresh/profile scenarios, browser large multipart-session uploads and
all signed-link edge cases require additional coverage. Do not interpret the
transport fixtures or mocked R2 regression suite as those full application or
live Cloudflare verifications.

The full WebSQL app compiled and served, but the globally installed CLI used
an older bundled build generator and omitted the worker root asset (404 on
registration). Rebuilding a library does not necessarily update that global
CLI bundle. Use the rebuilt local `tnp` CLI/build generator or update the CLI
through the normal project workflow before application testing. No global CLI
installation or link was changed during this work. Further application smoke
testing and formatting/linting were stopped at the user's request.

Latest targeted Node regressions: 24 sync KV, 26 async KV and 25 storage
multipart tests passed. The storage suite uses mocked R2, not live Cloudflare.
ng2-rest mapping/scoped-refresh regressions: 28 tests passed. Framework, build
system, session and consuming testbench library builds completed successfully.
