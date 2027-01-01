# Development

这份文档说明如何从源码构建、运行和调试 ResearchGraph。所有路径都使用
占位符；不要把本机路径、账号、文献库或真实研究数据提交到仓库。

## Requirements

- Node.js 22.8 or newer
- npm
- Zotero 10 target
- A separate Zotero profile and data directory for development
- Python + PyMuPDF only if you regenerate the example PDF

**不要使用日常 Zotero 配置或日常文献库做开发。**

## First Setup

```bash
npm install
```

Copy `.env.example` to `.env` and fill in an isolated development environment:

```text
ZOTERO_PLUGIN_ZOTERO_BIN_PATH=<Zotero executable>
ZOTERO_PLUGIN_PROFILE_PATH=<isolated development profile>
ZOTERO_PLUGIN_DATA_DIR=<isolated development data directory>
```

`.env` is ignored by git and must never be committed.

## Development Loop

```bash
npm start
```

`npm start` launches the plugin in the isolated profile configured in `.env`.
After source or locale changes, rebuild and restart the development instance
when hot reload does not pick up the change.

Before restarting a Zotero process, inspect its command line. Stop only the
process whose command line contains your isolated development profile. Never
stop a Zotero process that uses the daily profile.

## Checks

```bash
npm run typecheck
```

```bash
npx vitest run
```

```bash
npm run check:i18n
```

```bash
npm run test:zotero
```

`npm test` is an alias for the unit test suite. The Zotero integration suite is
slower and requires a prepared isolated profile. For a smaller Zotero run, set
`RG_TEST_ENTRIES` to one test directory.

## Build

```bash
npm run build
```

The build creates:

```text
.scaffold/build/research-graph-for-zotero.xpi
```

Install that XPI through Zotero's Add-ons Manager when testing a release-like
build. Keep the development and formal Zotero profiles separate.

## Install in the Formal Zotero

1. Build the XPI.
2. Open Zotero's Tools → Plugins.
3. Install the XPI from file.
4. Restart Zotero if requested.
5. Confirm the ResearchGraph menu entry appears under Tools.

Installing or uninstalling the plugin does not delete the user's Zotero
library. If you need a clean demo, use a separate profile rather than deleting
real literature.

## Development Workspace

Keep all development work inside this repository. Use `docs/` for design and planning,
`docs/history/` for earlier task briefs and measurements, `zotero-dev/profile/` and
`zotero-dev/data/` for the isolated development environment, `.scaffold/` for tests
and builds, and `local-backups/` for local installation and migration backups.
The formal Zotero application and daily library stay outside this workspace.

## Data Locations

- Zotero database: `zotero.sqlite` (owned by Zotero)
- ResearchGraph database: `researchgraph.sqlite` (separate plugin data)
- Plugin preferences: Zotero profile preferences
- Development build: `.scaffold/build/` (ignored)

Never write ResearchGraph data into `zotero.sqlite`.

## Common Pitfalls

- **Wrong Zotero instance**: inspect the process command line; only stop the
  isolated development profile.
- **Old UI or old settings**: rebuild, clear the plugin cache if needed, and
  restart the development instance.
- **Settings stored in preferences**: an old preference can override a new
  default. Add a migration or reset the specific setting.
- **Database locked**: close the Zotero instance using that database before
  moving or inspecting it.
- **CRLF warnings on Windows**: `.gitattributes` normalizes line endings; do
  not commit whitespace-only churn.
- **Unsigned development XPI**: install it manually in a development profile.
- **Third-party licenses**: PyMuPDF is AGPL or commercial; the build tool
  `zotero-plugin-scaffold` is AGPL. See `THIRD_PARTY_NOTICES.md`.
- **Personal data in screenshots**: use the built-in example project, crop the
  mouse cursor and overlays, and inspect the image before committing.

## Project Map

| Path | Responsibility |
| --- | --- |
| `src/domain` | Graph model, settings, layout, relationships, rules |
| `src/ui` | React workbench, canvas, panels and settings |
| `src/zotero` | Zotero host adapter, papers and reader integration |
| `src/mcp` | Optional AI/MCP tools |
| `src/storage` | SQLite schemas, migrations and persistence |
| `addon` | Zotero manifest, locale, example PDF and plugin assets |
| `test/unit` | Fast unit tests |
| `test/zotero` | Zotero integration tests |

## Release Checklist

- Run typecheck, unit tests and i18n checks.
- Run the relevant Zotero integration tests.
- Build the XPI and install it once in an isolated profile.
- Bump `package.json`, commit the changes, and push a matching `v<version>` tag (for example `v0.0.3`).
- The `Release Zotero EvidenceGraph` workflow builds both language editions and publishes their XPI files and update manifests to this repository.
- Zotero and the plugin maintenance panel use the installed edition’s update manifest. The original `update.json` and unsuffixed XPI filename keep upgrades from pre-edition versions working.
- Check the README screenshots for personal data.
- Check `LICENSE`, `COMMERCIAL_LICENSE.md` and `THIRD_PARTY_NOTICES.md`.
- Commit only the intended files; never commit `.env`.
