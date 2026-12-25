<div align="center">

<img src="public/apple-touch-icon.png" width="84" alt="">

# GGArtifact

English · [简体中文](README.zh-CN.md)

**Before you spend more Resin, see what’s already in your bag.**

[Open GGArtifact](https://ggartifact.com) · [Plan a build](https://ggartifact.com/artifact-filter/configure) · [Compare a team](https://ggartifact.com/team-comp/analysis)

</div>

An off-set goblet, a spare circlet, a flower you almost fed away. GGArtifact helps you decide which artifacts to keep and how to share them across your **Genshin Impact** roster.

## Try one swap

1. Open [Characters](https://ggartifact.com/account-data/characters) and import a public Enka showcase by UID. To search unequipped pieces too, bring a GOOD JSON export from [GGScanner](https://ggartifact.com/download-scanner).
2. Pick a favorite in [Character Priority](https://ggartifact.com/tier-list/characters). Set their preferred artifact sets, main stats and substats in [Builds](https://ggartifact.com/artifact-filter/configure).
3. Take the team into [Team DMG](https://ggartifact.com/team-comp/analysis). Compare the current gear with an optimized assignment. Check the enemy, buffs and reactions before deciding whether the swap is worth it.

## What are you working on today?

| Your next decision | Try this |
| --- | --- |
| Which pieces can I safely let go of? | [Artifact Triage](https://ggartifact.com/account-data/triage) suggests what to keep, lock or unlock. Check the list before applying changes with the scanner. |
| Should I craft a sands or reroll this circlet? | [Build Evaluation](https://ggartifact.com/account-data/evaluation) highlights weak slots. [Resources](https://ggartifact.com/account-data/resources) helps you weigh Sanctifying Elixir and Dust of Enlightenment options. |
| What should I look for in a domain? | Turn your builds into [set and slot filters](https://ggartifact.com/artifact-filter/filters), or use [AutoTune](https://ggartifact.com/artifact-filter/weights) to estimate which substats help your team. |
| Would a different weapon help more than a constellation? | Compare weapons, refinements and constellations in [Team DMG](https://ggartifact.com/team-comp/analysis). Save promising [loadouts](https://ggartifact.com/team-comp/loadouts) for later. |

**Just browsing?** Look up [talents](https://ggartifact.com/archive/characters), [set bonuses](https://ggartifact.com/archive/artifacts) or [achievements](https://ggartifact.com/archive/achievements) without importing your account.

**Your account data** · Enka only sees public showcase gear. HoYoLAB and Miyoushe imports require a cookie. Never share it in a report. The site stores your work in your browser. Optional Cloud Backup covers supported data when signed in.

## Helping out

[Found something odd?](https://github.com/Anyrainel/GenshinTools/issues) Tell us what you tried, what you expected and what happened. Include your platform and version if you know them. Crop UIDs and names out of screenshots. Keep account files, cookies, keys and raw logs private.

**Working on a fix?** You can paste this into a coding agent. Please read the changes yourself before submitting.

> Read [AGENTS.md](AGENTS.md) first. Check current main, local changes, related issues and open PRs. Preserve work in progress. A PR can fix several problems. For each one, show who is affected, how you verified it and what changes for them. Keep unrelated cleanup separate.
>
> Add a small regression test or synthetic example. If you can’t reproduce the original report, explain the evidence and compare startup, the affected task and a nearby everyday task before and after on your system. Record your environment, results and anything you couldn’t check.
>
> Test existing saves and imports with synthetic data. Check changed screens in English and Simplified Chinese. Run `npm run check`. Summarize evidence, overlap and remaining risks in a PR draft for human review. Leave releases to the maintainer.

<details>
<summary>Run locally · Node.js 24</summary>

~~~sh
npm ci
npm run dev
~~~

Use `npm run dev:worker` for the local Worker. Full checks also use uv and Python 3.13. See [game data updates](docs/game-data-refresh.md).

</details>

---

Made by fans. Unaffiliated with HoYoverse.
