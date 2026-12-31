# Public README demo capture

All fixtures are illustrative; none is a real research claim or paper. The capture runs
inside the disposable `.scaffold/test` Zotero environment, never the daily profile.
The fixture sets the **dark theme** and creates three projects with 7 nodes each.

## Reproduce

Run these commands from the repository root in PowerShell:

```powershell
python scripts/readme-demo/make_pdf.py
```

The PDF generator requires ReportLab. It creates two original, clearly labelled demo
pages in `scripts/readme-demo/demo-material.pdf`, which the source fixture imports as
an attachment in the disposable library.

```powershell
$env:RG_TEST_ENTRIES = 'scripts/readme-demo'
npm run test:zotero
```

```powershell
python scripts/readme-demo/package.py
```

```powershell
python scripts/readme-demo/package_sources.py
```

The first command uses the existing scaffold runner and its configured Zotero executable.
It rebuilds the plugin without changing its version. Screenshots are captured from the
actual workbench DOM through `drawWindow`, which excludes native cursor highlights,
mouse pointers, other windows and desktop automation overlays.

The second command requires Pillow and the Windows Microsoft YaHei font. It packages
six PNGs and a captioned GIF in `docs/public/assets`. GIF captions are outside the captured
UI; graph rendering and selection indicators are not redrawn or retouched. The GIF
contains real captured key states and lasts approximately 10.5 seconds. Full raw
captures and all final animation frames remain in `.scaffold/readme-demo` for review.

`sources.test.ts` adds a fourth project for PDF and Zotero-drop demonstrations.
It enables page previews and waits for actual rendered preview images before capture.
The evidence locator targets page 2. The drop fixture first selects its demo item in
the real Zotero library, then dispatches Zotero's `zotero/item` transfer through the
workbench's actual DOM dragover/drop handlers. It asserts that the source-linked paper
node was created and that a repeat drop does not duplicate it. This is a sequence of
captured operation states, not a continuous mouse recording. No drag ghost is drawn.

`package_sources.py` adds two three-frame GIFs, each approximately 9.2 seconds, using
the full captured interface and captions outside it. It leaves the existing assets
untouched. Library frames use `drawWindow` on the disposable Zotero main window;
PDF frames capture only the workbench content. Keep `demo-material.pdf` and all
reproduction scripts in the private repository.

## Check before publishing

- Inspect all six PNGs and every GIF frame at full resolution.
- Check dark-theme contrast, labels, relation directions, clipping and layer overlap.
- Verify that the focus stays on the origin while candidates change, then moves on release.
- Verify that both PDF preview pages and their captions are fully visible, and the new
  dropped node is inside the canvas. Check the source fixture's render/drop assertions.
- Reject any capture with an OS cursor, orange highlight, private content or desktop overlay.
- Check Markdown links and that the GIF is under 5 MB.

`docs/public/README.md` is the source for the public release repository's root README.
Copy it together with `docs/public/assets/` to that repository. Keep generation scripts
in the private source repository; do not publish local profiles or raw test data.
