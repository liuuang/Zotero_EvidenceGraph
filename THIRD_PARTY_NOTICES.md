# Third-Party Notices

ResearchGraph depends on third-party software and includes an example PDF with
an embedded font. This document is a summary. The authoritative license text
for each package is included in that package and the exact dependency tree is
recorded in `package-lock.json`.

## Runtime Dependencies

| Component | License |
| --- | --- |
| React and React DOM | MIT |
| `@xyflow/react` | MIT |
| `@modelcontextprotocol/sdk` | MIT |
| `zotero-types` | MIT |
| Other npm runtime dependencies | MIT, ISC, BSD, Apache-2.0, MPL-2.0 or BlueOak-1.0.0 |

When distributing a built plugin, keep the license and notice files required
by the dependencies included in that build.

## Build and Development Dependencies

| Component | License | Use |
| --- | --- | --- |
| `zotero-plugin-scaffold` | AGPL-3.0-or-later | Build and test tooling |
| TypeScript | Apache-2.0 | Type checking and compiler |
| Vitest, Mocha, Chai, esbuild, Prettier | MIT | Development and testing |
| `jszip` | MIT OR GPL-3.0-or-later | Transitive build dependency; the project uses the MIT option |
| PyMuPDF | AGPL-3.0 or commercial | Used by `scripts/make-example-pdf.py` to generate the example PDF |

The PyMuPDF library is not part of the plugin runtime. If the PDF generator is
redistributed, its use must comply with PyMuPDF's AGPL or a separate PyMuPDF
commercial license. The generated PDF itself is example content, not PyMuPDF
source code.

## Example Document Font

The example PDF embeds a subset of **Droid Sans Fallback**, distributed under
the Apache License 2.0. Keep the Apache-2.0 notice when redistributing or
modifying the embedded font.

## External Application

Zotero is a separate application licensed primarily under AGPLv3. ResearchGraph
is an independent project and is not affiliated with or endorsed by Zotero.
The ResearchGraph license does not grant rights to Zotero itself.

## Binary Distribution

If you distribute a compiled plugin, include the applicable license and notice
texts for the dependencies contained in that build. The commercial licensing
option for ResearchGraph does not replace the licenses of third-party
components.
