<p align="center">
  <img src="assets/peppermint-logo.png" width="96" alt="Peppermint logo">
</p>

<h1 align="center">Peppermint for Obsidian</h1>

<p align="center">
Sync your vault with <a href="https://peppermint.com">Peppermint</a> — bidirectional memory sync plus your <code>@-self</code> twin inline in the editor.
</p>

---

Peppermint is an AI memory assistant. This plugin makes your Obsidian vault a first-class source and surface for those memories:

- **Vault → Peppermint.** Notes you write show up as memories in Peppermint, available to your twin, Slack auto-reply, and everywhere else.
- **Peppermint → Vault.** The facts, daily summaries, and high-signal episodic memories Peppermint captures land back in your vault as markdown files, visible in the graph.
- **`@-self` twin in the editor.** Type `@yourname` while drafting a note and your own twin answers from your memories — right there in the callout block.

> Vault = curated knowledge. Peppermint handles the firehose; your vault gets the synthesized output.

---

## Install

### Via BRAT (recommended while in beta)

1. Install [BRAT](https://github.com/TfTHacker/obsidian42-brat) from the community plugins browser.
2. Open BRAT settings → **Add Beta plugin** → paste `Peppermint100m/peppermint-obsidian`.
3. Enable **Peppermint** in Community plugins.

### Manual

1. Download `main.js`, `manifest.json`, and `styles.css` from the [latest release](https://github.com/Peppermint100m/peppermint-obsidian/releases).
2. Copy them into `<your-vault>/.obsidian/plugins/peppermint/`.
3. Reload Obsidian (`Cmd/Ctrl + R`) and enable **Peppermint** in Community plugins.

---

## Setup

1. Open **Settings → Peppermint**.
2. Paste your Peppermint API key (starts with `pep_`). Generate one in the Peppermint macOS app under **Settings → Integrations**.
3. The key is verified automatically — a `✓ Connected` badge appears when it checks out. Your display name is pre-filled from your Peppermint profile.
4. That's it. The plugin starts syncing on its default intervals (every 5 min).

<!-- Screenshot: settings tab showing connected state -->

### Commands

- **Peppermint: Sync vault to Peppermint now** — manual pull (vault → Peppermint).
- **Peppermint: Pull from Peppermint now** — manual push (Peppermint → vault).
- **Peppermint: Bulk re-import vault** — re-scan the vault and re-send every eligible note, ignoring the local hash cache. Useful after changing source folders.

---

## Features

### Vault → Peppermint (pull)

The plugin scans your configured source folders (or the whole vault if unset), computes a SHA-256 of each note, and sends changed notes to Peppermint via `POST /obsidian/import`.

- Files in `.obsidian/` and the push-target folder (`Peppermint/` by default) are **never** imported.
- Files with `peppermint_id` in frontmatter are skipped — they're plugin-authored.
- Tags from frontmatter are preserved; Peppermint adds an `obsidian` tag server-side so these are easy to filter.
- Runs every 5 minutes, plus on every file save (debounced 3s).

### Peppermint → Vault (push)

The plugin polls Peppermint for:
- High-signal **memories** → `Peppermint/Memories/YYYY-MM-DD-<slug>.md`
- **Facts** (synthesized preferences, identity) → `Peppermint/Facts/YYYY-MM-DD-<slug>.md`
- **Daily summaries** → `Peppermint/Summaries/<date>-daily-summary.md`

Each file has full YAML frontmatter (`peppermint_id`, `type`, `created`, `updated`, `tags`, `importance` + type-specific fields like `fact_family`, `summary_date`, `episode_count`).

**Curation policy is opinionated.** Only `profile`-tier facts and `episode`-tier memories with `importance >= 0.5` are pulled into the vault. You can edit the constant in the plugin's source if you want a different policy, but the vault is meant for curated knowledge, not the full firehose.

### Conflict handling

Edit a Peppermint-authored file by hand and the plugin **never stomps your changes**. On the next push, if the on-disk content differs from what the plugin last wrote, the new Peppermint content is appended below a `---` divider with a timestamp. Your edits stay verbatim above.

This is the [Readwise pattern](https://github.com/readwiseio/obsidian-readwise) — proven, simple, no merge conflicts.

### `@-self` twin in the editor

Type `@` followed by your display name in any note:

1. The suggestion popup appears with your own name (and **only** your own name — the plugin will never surface teammates, by design).
2. Press **Tab** or **Enter** — your partial `@abd` expands to the full `@Abdullah` in place, and a `[!twin] Your twin` callout lands on a new block below.
3. The callout contains your twin's synthesized answer, grounded in your memories, facts, and daily summaries. Footer shows `sourced from N memories • confidence 0.XX • last Xh ago`.

<!-- Screenshot: @-self callout in a note -->

### Status bar

A tiny indicator in the bottom-right shows sync health at a glance:
- 🍃 **idle** — nothing to do right now (with last-sync time).
- 🔄 **syncing…** — the label narrows to `syncing vault…`, `pulling memories…`, or `asking twin…` based on what's active.
- ⚠️ **offline / rate-limited / error** — red/yellow icon with details on hover.

Click to open Peppermint settings.

---

## Settings reference

| Setting | Default | Notes |
| --- | --- | --- |
| Peppermint API URL | `https://dev-api.peppermint.com` | Staging. Change only if your account lives elsewhere. |
| API key | *(empty)* | Auto-verified on change. |
| Enable pull | on | Vault → Peppermint. |
| Source folders | *(empty = whole vault)* | Comma-separated. `.obsidian/` and the push target are always excluded. |
| Pull interval | 5 min | 1–60 min. |
| Vault name | *(defaults to vault folder name)* | Sent with each import for server-side dedup. |
| Enable push | on | Peppermint → Vault. |
| Push target folder | `Peppermint` | Root for plugin-authored files. Files here are never re-imported. |
| Push interval | 5 min | 1–60 min. |
| Enable @-twin | on | Toggles the `@<name>` autocomplete + callout. |
| Your display name | *(auto-filled from profile)* | Shown in the `@` autocomplete. Leave empty to defer to your Peppermint profile. |
| Dry-run mode | off | Logs intended ops without executing. |
| Bulk re-import | *(button)* | Re-scans every source file, ignoring the local hash cache. |
| Clear sync state | *(button)* | Wipes the hash cache + push cursors. Destructive — confirms first. |

---

## Privacy & consent

- **Only your own twin is queryable from this plugin.** The `@<name>` autocomplete is hardcoded to offer exactly one option — your own display name. The backend's `/obsidian/ask` endpoint is self-only by design. There is no path through this plugin that queries any other user's twin, even if they're in the same org.
- **Vault content leaves your machine only when you enable pull** and only for notes in your configured source folders.
- **The plugin never deletes anything server-side.** v1 is append-only — files you remove from the vault are not removed from Peppermint.

---

## Troubleshooting

**The `✗` shows "API key invalid or expired"**
Your key was rejected. Copy a fresh one from the Peppermint web app.

**The status bar says "offline — retrying"**
The plugin lost connection. It will retry with exponential backoff (1s → 2s → … → 30s cap). Syncs resume once reachable.

**The status bar says "rate-limited"**
You've hit the 30 req/min cap on `/obsidian/import` or the 20 req/min cap on `/obsidian/ask`. The plugin backs off and halves the next batch. No action needed.

**Edits I made to a Peppermint file show up twice**
This is the conflict-preservation path working as intended. Your edit stayed above a `---` divider; the incoming Peppermint update is below. Trim whichever you don't want.

**My vault has 100 K notes and bulk re-import is slow**
Use **Source folders** to narrow the scan to just the notes you want in Peppermint. The rate limit (30 req/min × 100 notes/batch) caps your throughput at ~3000 notes/min.

**Nothing appears in `Peppermint/` after "Pull from Peppermint now"**
The curation policy (`minImportance >= 0.5`, tiers = `profile` + `episode`) filters aggressively. If your Peppermint account is new, it may not have generated any content yet. Start using Peppermint elsewhere (Slack auto-reply, chat, desktop capture) and the folder will fill in as synthesis catches up.

---

## Development

```bash
git clone https://github.com/Peppermint100m/peppermint-obsidian
cd peppermint-obsidian
npm install
npm run dev       # esbuild watch — rebuilds main.js on save
npm test          # vitest run — 69 unit tests
npm run build     # production build (tsc + esbuild + minify)
```

To test against a real vault, symlink the repo into your vault's plugins dir:

```bash
ln -s /path/to/peppermint-obsidian \
  /path/to/test-vault/.obsidian/plugins/peppermint
```

Install the [Hot Reload](https://github.com/pjeby/hot-reload-obsidian) community plugin to get auto-reload on every rebuild — pairs well with `npm run dev`.

---

## License

MIT.

---

## Acknowledgements

- Conflict pattern inspired by [readwiseio/obsidian-readwise](https://github.com/readwiseio/obsidian-readwise).
- Plugin scaffold from [obsidianmd/obsidian-sample-plugin](https://github.com/obsidianmd/obsidian-sample-plugin).
