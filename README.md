# Zotero EvidenceGraph

[Simplified Chinese README](README.zh-CN.md)

Connect research questions, ideas, actions, and supporting evidence in a graph inside Zotero. EvidenceGraph keeps the source of a claim visible so you can revisit it later.

## Install

- [English edition](https://github.com/liuuang/Zotero_EvidenceGraph/releases/latest/download/research-graph-for-zotero-en-US.xpi)
- [Simplified Chinese edition](https://github.com/liuuang/Zotero_EvidenceGraph/releases/latest/download/research-graph-for-zotero-zh-CN.xpi)

In Zotero, open **Tools → Plugins** and choose **Install Plugin From File**. Select the downloaded XPI. Installing the other edition switches the add-on language and keeps your existing data and settings. Updates stay in the installed edition. Existing installations that predate the language editions upgrade to Simplified Chinese.

## Use the workbench

1. Open **ResearchGraph** from Zotero's **Tools** menu.
2. Create a project and add questions, ideas, actions, concepts, or reasoning.
3. Connect nodes and link Zotero references, or select text in a PDF to create an evidence record with the passage and page number.
4. Search or filter nodes, compare versions, or export a project.

Data is stored locally. AI integration uses an optional MCP connection that you configure. See the [illustrated guide](docs/public/README.en.md), [AI workflow](docs/AI_WORKFLOW.md), and [development guide](DEVELOPMENT.md).

## Develop

Use Node.js 24 and run `npm ci`, `npm test`, and `npm run build:editions`. Both installers are written to `.scaffold/editions/`. Use an isolated Zotero profile when running client integration tests.

## License

[GNU Affero General Public License v3.0 only](LICENSE) · [Commercial licensing](COMMERCIAL_LICENSE.md) · [Third-party notices](THIRD_PARTY_NOTICES.md)
