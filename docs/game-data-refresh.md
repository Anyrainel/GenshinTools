# Game data refresh

HoyoData owns the complete released-data export. From GenshinTools, this command
delegates to its `genshintools` target:

```powershell
npm run data:refresh
```

Explicit `scripts/codedump.py` flags run individual generation steps. Use the
command above for a full refresh.

The sequence is:

1. Pull the AGD checkout and export all GenshinTools source data, including character,
   weapon, artifact, enemy, achievement, boss, and capture-cache data.
2. Refresh HoYoWiki catalogs and artwork, plus artifact half sets.
3. Regenerate character metadata, including constellation talent bonuses.
4. Regenerate Enka stat IDs from the capture cache and GGScanner mappings from
   the exported game JSON and the new character metadata.
5. Check mapping coverage, character catalog coverage, website assets,
   scheduled boss artwork, and positive finite character/weapon/artifact stats.

If HoYoWiki listings lag behind the formal source, HoyoData promotes
character/weapon entries only after their full formal
stats and bilingual records are exported. It verifies the matching released
Lunaris artwork identity online; cached runs validate the existing image.
An entity that remains absent from the formal export stays a preview. The
published artifact IDs `artifact_15049` and `artifact_15050` remain stable after
their English release names arrive.

All wiki generation modes fail on scraping, parsing, and asset-download exceptions;
there is no permissive mode or optional strict flag. Expected exclusions such as
unreleased placeholder entries remain exclusions. Detailed wiki/Fandom extraction
is retained behind `npm run data:details` for explicit maintenance; routine refreshes
use HoYoWiki catalogs/names/artwork and HoyoData for detailed game data.

The command stops on failure and exits unsuccessfully. Earlier successful steps
may have written files; inspect the diff and rerun after addressing the failure.
Coverage baseline changes require separate review and acceptance in HoyoData.
The command does not commit, push, or deploy.

Achievement coverage follows eligible definitions in the released source, not
the historical release-version map. HoyoData annotates new IDs from cached
production history when available; missing optional version labels cannot
silently exclude new achievements. Logic, both languages, and scanner mappings
are generated together.

HoyoData recovers renamed numeric property/curve fields from content anchors
before generating stats. Final validation rejects zero or non-finite base stats
and artifact main stats, even when the exported collections are non-empty.

HoyoData (formerly GIlore) is expected at `../HoyoData`. Override it with
`npm run data:refresh -- --hoyodata-root <path>`. Both repositories need their
Python dependencies installed, and HoYoWiki scraping requires Playwright Chromium.

Other modes:

```powershell
# Show every step without downloading or writing
npm run data:refresh -- --dry-run

# Export the existing AGD checkout without pulling it
npm run data:refresh -- --skip-pull

# Export cached raw data and rebuild using existing website catalogs/artwork
npm run data:refresh -- --cached-sources
```

The producer stages updates in the target checkout and validates them before
replacing any website files. The runtime catalog, translations and GOOD
mappings keep their existing formats and paths.

- `npm run data:gcsim` updates the source index in HoyoData. Review changes in
  `data/reference/gcsim/source.json` against the indexed Go sources. A match is a
  review hint, not a particle count. Missing matches do not imply zero particles.
- `npm run data:energy` refreshes Fandom and Lunaris and merges the local
  gcsim batch. Without a batch, existing gcsim rows remain intact. No
  simulator code runs during either command.
- `npm run data:details` caches optional wiki details in HoyoData.

For a complete update including unreleased previews, finish the released-data
refresh first, then refresh Lunaris from its live API:

```powershell
npm run data:preview
```

This independently detects the latest Lunaris version and refreshes beta
characters, weapons, artifacts, bilingual text, catalogs, and artwork. A successful
released-data export does not establish that these previews are current. Inspect
the scraper output for individual failures and review the generated diff before
accepting an update; missing upstream data must not replace valid cached records.
An empty English effect alone does not identify a placeholder when the Chinese
source provides the real effect. Retain the available source text without
inventing a translation, following the beta Chinese-source priority rule.
The command regenerates character metadata afterward so new beta characters receive their
burst costs and C3/C5 talent-level bonuses in the calculator.

The live scan also checks released character/artifact endpoints for explicit
Enlightened enhancements. `previewEnhancements.ts` lists those overrides;
only opted-in preview sessions replace their formal text and stats. A declared
override that cannot load fails explicitly. Unlisted collisions continue to use
formal values. Character talent rows are aligned to the existing Chinese detail
labels and AGD parameter slots, with new parameters appended, so preview source
compression cannot repurpose the slots used by existing implementations.
Authored/saved/imported combos retain their action IDs and repetition counts.
New preview rotation defaults apply when creating or resetting a combo; enabling
previews does not insert beta actions into a saved formal rotation. Derived
rankings are invalidated at the versioned cache boundary, and input keys include
the preview enhancement mode so formal and preview results cannot be reused
interchangeably.

Damage implementations, particle/energy data, and manually curated metadata are
separate reviewed work; these refresh commands do not generate those implementations.

When adopting new or changed combat entities, also complete their damage
implementations before committing the update. Use `genshin-knowledge` and the
entity-scoped `dmg-agents` workers: implement, independent review, triage any new
tracker tickets, then implement new actionable tickets. Verify the resulting
changes and normal commit/push checks without weakening calculator readiness.
Keep source gaps explicit instead of registering placeholder implementations.

## Version update log

When adding data for a new game version, prepare a What's New entry before
publishing the release. Follow the [update-log skill](../.agents/skills/update-log/SKILL.md)
to review player-facing changes since the last entry, including the current
release work. Name the game version and distinguish opt-in previews from
released content.

After copy approval, update `src/content/updatelog/en.md` and
`src/content/updatelog/zh.md` together. Check that the dates, sections and
bullet order match. Include both files in the release, merging into the same
date if an entry already exists.
