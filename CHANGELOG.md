# Changelog

All notable changes to this project are documented here.
This project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [1.0.0] — 2026-04-20

Initial public release.

### Added

- **Vault → Peppermint sync.** Notes in configured source folders are SHA-256-hashed, batched, and submitted to `POST /obsidian/import` on a 5-minute interval plus on every save (debounced 3 s). Rate-limit-aware (30 req/min), batches of up to 100 notes. Server-side dedup via vault name + path.
- **Peppermint → Vault sync.** Polls `GET /obsidian/memories`, `/obsidian/facts`, and `/obsidian/summaries` with separate cursors. Writes markdown with YAML frontmatter to `Peppermint/Memories/`, `Peppermint/Facts/`, and `Peppermint/Summaries/`. Curation policy filters episodes to `importance >= 0.5` so the vault stays synthesized, not a firehose.
- **Readwise-style conflict handling.** On-disk SHA-256 is compared against the plugin's last-written hash before any overwrite. User edits are preserved below a `---` divider with a timestamp; Peppermint never stomps your prose.
- **`@-self` twin callout.** Type `@<yourname>` in the editor — popup offers only your own display name (self-only by design). Tab/Enter expands the partial to your full name and inserts a `> [!twin]` callout below with the synthesized reply. Footer shows `sourced from N memories • confidence 0.XX • last Xh ago` when the backend provides those fields.
- **Auto profile fetch.** API key verification uses `GET /user/me` to pre-fill your display name from your Peppermint profile.
- **Status bar indicator.** Bottom-right shows sync health at a glance; phase-aware labels (`asking twin…`, `syncing vault…`, `pulling memories…`). Click to open settings.
- **Error handling matrix.** Typed errors route to distinct status states — offline retries with exponential backoff, 401 opens settings with a modal, 429 honors `Retry-After`.
- **Day-3 nudge.** Fires once when the plugin has been installed ≥7 days and the vault has seen no user-authored writes for ≥3 days.
- **Wikilink resolution.** Memory/fact/summary references to other Peppermint UUIDs resolve to `[[<filename>]]` against the plugin's path map.

### Tests

- 69 unit tests covering conflict resolution, markdown rendering, frontmatter parsing, the @-self consent principle, and callout footer formatting.

### Known limitations

- No delete propagation in v1 — removing a note in the vault does not remove the memory on Peppermint.
- Plugin is append-only on the vault side — editing a Peppermint-authored file from the Peppermint app won't flow back to the vault as an overwrite; edits diverge into an append block.

[1.0.0]: https://github.com/Peppermint100m/peppermint-obsidian/releases/tag/v1.0.0
