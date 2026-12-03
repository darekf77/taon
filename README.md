# Taon Framework/CLI/Cloud
<p style="text-align: center;"><img src="./images/logo-header-bold-taon.png" ></p>

<!-- cspell: disable-next-line  -->
TAON  **T**ypescript **A**ngular **O**rm **N**ode )


( RC VERSION )

**Taon** 🔥🔥🔥 is a:<br>
1. **CLI** <br>
2. **Framework**<br>
3. **Cloud**<br>

<br>
for building/testing/deploying modern:<br>
<br>

\+
[TypesScript](https://www.typescriptlang.org/) isomorphic libraries/backends/frontends ✅

\+
[Angular](https://angular.io/) libraries and PWA apps ✅

\+ Databases with Orm ([TypeORM](https://typeorm.io/)) <br> 
&nbsp;- [sql.js](https://sql.js.org)<br>
&nbsp;&nbsp;&nbsp;->  local development mode ✅<br>
&nbsp;&nbsp;&nbsp;->  local development with backend in browser mode (WEBSQL) ✅<br>
&nbsp;&nbsp;&nbsp;->  production dockerized mode ✅<br>
&nbsp;&nbsp;&nbsp;->  production backend in browser mode (WEBSQL) ✅<br>
&nbsp;- [mysql](https://www.mysql.com/)  
&nbsp;&nbsp;&nbsp;-> production dockerized mode (NOT READY YET) <br>
&nbsp;- [D1](https://developers.cloudflare.com/d1/)  
&nbsp;&nbsp;&nbsp;-> production read sql db ✅<br>

\+
[NodeJS](https://nodejs.org/en/) backends deployable on any server with on command (Taon Cloud - localhost proof of concept ready)

\+
[NodeJS](https://nodejs.org/en/) backends deployable [Cloudflare Wokers®](https://developers.cloudflare.com/workers/) on command ✅
  
\+
[Electron](https://www.electronjs.org/) desktop apps ✅

\+
[Capacitor](https://capacitorjs.com/) mobile apps (NOT READY YET)

\+
[Visual Studio Code](https://www.electronjs.org/)/ [VScodium](https://vscodium.com/) plugins ✅

<!-- \+ Documentation websites with:<br>
- [MkDocs](https://www.mkdocs.org/) beautifull material wrapper for *.md docs files ✅<br>
- [Storybook](https://storybook.js.org/docs/get-started/angular) ui elements documentation (NOT READY YET)<br>
- [Compodoc](https://compodoc.app/) docs from comments (NOT READY YET) <br> -->



**[READ DOCUMENTATION](https://taon.dev/#/docs)**

**Initial requirements of taon**
1. Installed git 

2. Increased watchers limit (only on linux):
```bash
echo fs.inotify.max_user_watches=524288 | sudo tee -a /etc/sysctl.conf && sudo sysctl -p
```


## Supported OS-es:
- Win10, Win11 (gitbash, pwsh)
- MacOS 
- Linux (fedora, arch, ubuntu)/(KDE, Gnome, DDE-Deepin)

## Supported editors
- [Visual Studio Code](https://www.electronjs.org/)
- [VScodium](https://vscodium.com/)
<!-- 
## Not supported yet maybe in the future:
- [Cursor](https://cursor.com/) 
- [Theia](https://theia-ide.org/) 
 -->


## Required version of NodeJS
- Windows 10/11 >= v22
- MacOS: >= v22
- Linux: >= v22


## How to install taon

**every OS (except linux Arch)**
```bash
npm i -g taon
```

**linux Arch:**
```bash
SHARP_IGNORE_GLOBAL_LIBVIPS=1 npm i -g taon
```

## How to update Taon's core container

Update active core containers for your current cli version

( for taon@**21** => container-**21** )

```bash
taon sync 
```

for other containers you have to reinstall whole taon, ex.
`npm i -g taon@19` and then `taon sync`
 

##  How to uninstall taon from local machine
Taon stores a big global container (in ~/.taon) for npm packages <br>
that are being shared across all taon projects.

```bash
npm uninstall -g taon
rm -rf ~/.taon  # taon local repositories, databases, settings, caches.
```


## Taon Ecosystem Repositories

The Taon ecosystem consists of the core framework, development tools,
utility libraries, and reusable full-stack modules.

| Repository Link | Purpose | Notes |
| --- | --- | --- |
| [taon](https://github.com/darekf77/taon) | Core isomorphic full-stack TypeScript framework | |
| [tnp](https://github.com/darekf77/tnp) | Main CLI, project management, and code structuring tool | |
| [tnp-core](https://github.com/darekf77/tnp-core) | Essential core utilities shared across Taon projects | |
| [tnp-helpers](https://github.com/darekf77/tnp-helpers) | Extended utilities for project automation and development | |
| [ng2-rest](https://github.com/darekf77/ng2-rest) | Simplified, strongly typed REST API communication | |
| [json10](https://github.com/darekf77/json10) | Extended JSON serialization and manipulation | |
| [ng2-logger](https://github.com/darekf77/ng2-logger) | Isomorphic logging for browser and backend environments | |
| [taon-typeorm](https://github.com/darekf77/taon-typeorm) | Taon-compatible fork of TypeORM | |
| [taon-type-sql](https://github.com/darekf77/taon-type-sql) | Strongly typed SQL queries in TypeScript | |
| [incremental-compiler](https://github.com/darekf77/incremental-compiler) | Node.js abstraction for incremental compilation and file watching | |
| [taon-storage](https://github.com/darekf77/taon-storage) | TypeScript decorator-based storage solution | |
| [lodash-walk-object](https://github.com/darekf77/lodash-walk-object) | Deep object traversal and nested property manipulation | |
| [typescript-class-helpers](https://github.com/darekf77/typescript-class-helpers) | Class-based utilities for object-oriented TypeScript 
| [manager](https://github.com/taon-dev/manager) | Management tools for the Taon ecosystem | |
| [marketing](https://github.com/taon-dev/marketing) | Marketing tools and campaign management | |
| [analytics](https://github.com/taon-dev/analytics) | Website analytics and user activity tracking | |
| [seo](https://github.com/taon-dev/seo) | Search engine optimization and website metadata management | |
| [e-commerce](https://github.com/taon-dev/e-commerce) | Product management, payments, and online commerce | |
| [cms](https://github.com/taon-dev/cms) | Content management system for Taon applications | |
| [sudo](https://github.com/taon-dev/sudo) | Privileged administration, database migrations, and application state management | |
| [cloud](https://github.com/taon-dev/cloud) | Cloud infrastructure, application hosting, and deployment management | |
| [session](https://github.com/taon-dev/session) | Authentication, authorization, and user session management | |
| [emails](https://github.com/taon-dev/emails) | Email delivery and email management | |
| [ui](https://github.com/taon-dev/ui) | Reusable UI components and shared design utilities | |
| [i18n](https://github.com/taon-dev/i18n) | Internationalization, localization, and translation management | |
| [messenger](https://github.com/taon-dev/messenger) | Messaging, conversations, attachments, and notifications | |
| [docs](https://github.com/taon-dev/docs) | Markdown-based documentation generation and presentation | |
| [testbench](https://github.com/taon-dev/testbench) | Framework testing and integration experiments | |
| [baseline](https://github.com/taon-dev/baseline) | Baseline app/lib for --baseline project | |
| [baseline-docs](https://github.com/taon-dev/baseline-docs) | Baseline app/lib for --docs project| |

## Global npm dependencies installed with taon  

The following global npm dependencies are automatically installed
when you run Taon for the first time.

Dependencies with a specific version are pinned to ensure
compatibility with the Taon development environment.

| Package Name | Specific Version | Purpose | Notes |
| --- | --- | --- | --- |
| [npm-run](https://www.npmjs.com/package/npm-run) | `4.1.2` | Alternative to npx that runs locally installed npm binaries without automatically downloading missing packages | |
| [rimraf](https://www.npmjs.com/package/rimraf) | `3.0.2` | Cross-platform recursive file and directory removal | @deprecarted - I am removing this from global deps soon |
| [mkdirp](https://www.npmjs.com/package/mkdirp) | — | Recursive directory creation | @deprecated - I am removing this from global deps soon |
| [yarn](https://www.npmjs.com/package/yarn) | — | Package and dependency management | |
| [taon-http-server](https://www.npmjs.com/package/taon-http-server) | — | HTTP/HTTPS development server with base href support | this thing have additional --basename param  |
| [prettier](https://www.npmjs.com/package/prettier) | — | Consistent, automated source code formatting | |
| [fkill-cli](https://www.npmjs.com/package/fkill-cli) | — | Cross-platform process termination | |
| [ts-node](https://www.npmjs.com/package/ts-node) | — | Direct execution of TypeScript files in Node.js | |
| [taon-vsce](https://www.npmjs.com/package/taon-vsce) | — | Fork of VSCE without the original npm dependency restrictions | |
| [webpack-bundle-analyzer](https://www.npmjs.com/package/webpack-bundle-analyzer) | — | Interactive visualization and analysis of application bundle sizes | |
