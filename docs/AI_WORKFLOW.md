# AI-Assisted Development Workflow

This project is designed to be developed with an AI coding assistant. The
assistant can inspect, edit and test the code; the human owner reviews the
result and decides what is published.

## Principles

1. Read the repository and the relevant source before editing.
2. Keep the development profile separate from the daily Zotero profile.
3. Change one coherent behavior at a time and verify it.
4. Prefer local, reversible changes; ask before deleting a library or a
   development environment.
5. Keep every research-facing behavior traceable to code, tests or evidence.

## Required Verification

```bash
npm run typecheck
npx vitest run
npm run check:i18n
```

For changes involving Zotero APIs, run the relevant `test/zotero` suite or
perform a manual check in the isolated development instance.

## Privacy Rules

Never upload:

- `.env`, tokens, passwords or API keys;
- Zotero library files, personal PDFs, annotations or notes;
- real patient data, private research topics or personal screenshots;
- absolute local paths, personal email addresses or machine names;
- Git history containing a personal email or machine name.

Before publishing:

1. Search the working tree for personal paths and email addresses.
2. Inspect the Git author history.
3. Inspect screenshots for the mouse cursor, overlays and private data.
4. Check `git status` and `git diff --check`.
5. Verify that `.env` is not tracked.

## Screenshot Checklist

- Use the built-in example project.
- Do not show the daily Zotero library or private paper titles.
- Move the mouse outside the captured content and crop any cursor or floating
  assistant overlay.
- Prefer a readable close-up of a feature over a large, crowded screenshot.
- Review the final PNG before committing it.

## Git Workflow

- Commit only when the owner explicitly asks.
- Push only when the owner explicitly asks.
- Do not rewrite history without a backup.
- Do not force-push a shared branch.
- Keep third-party license notices with the project.

## Licensing and Third Parties

The public code is AGPL-3.0-only. A separate commercial license may be
available; see `COMMERCIAL_LICENSE.md`.

- Keep `LICENSE` complete.
- Keep third-party notices current.
- The example PDF generator uses PyMuPDF, which is AGPL or commercial.
- `zotero-plugin-scaffold` is a build-time AGPL tool.
- Zotero itself is AGPLv3; do not imply official endorsement.

## Handoff or Local Cleanup

Before removing a local development checkout:

1. Confirm the intended branch and commit are on GitHub.
2. Verify the remote contains README, development docs, license and notices.
3. Build the XPI and install it in the intended formal profile.
4. Verify the plugin appears in the formal Zotero profile.
5. Remove only the local development checkout and its ignored build artifacts
   after the owner confirms the exact paths.

Do not delete Obsidian notes, memory files or personal data as part of an
automated cleanup unless those exact paths were explicitly approved.
