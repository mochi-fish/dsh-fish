![dsh-fish](media/banner.jpg)

<div align="center">

<sub>Banner artwork generated from the original "Big Fat Fish" character design and released under MIT.</sub>

<br>

<a href="./README.md">简体中文</a> ｜ **English**

<br>

<div>
<a href="https://github.com/mochi-fish/dsh-fish/actions/workflows/test.yml"><img src="https://github.com/mochi-fish/dsh-fish/actions/workflows/test.yml/badge.svg" alt="test"></a>
<a href="https://www.npmjs.com/package/@ssamurias/dsh-fish"><img src="https://img.shields.io/npm/v/@ssamurias/dsh-fish?color=2A78D6&style=flat-square&logo=npm" alt="npm"></a>
<a href="./LICENSE"><img src="https://img.shields.io/badge/License-MIT-1BAF7A?style=flat-square" alt="License: MIT"></a>
<a href="./package.json"><img src="https://img.shields.io/badge/Dependencies-0-3F4F59?style=flat-square" alt="Zero Dependencies"></a>
<a href="https://github.com/deepseek-ai/deepseek-harness"><img src="https://img.shields.io/badge/Host-DSH-EB6834?style=flat-square" alt="Host: DSH"></a>
</div>

<br>

<a href="#-quick-start">Quick Start</a> ｜
<a href="#-emergent-growth-not-configuration">How She Grows</a> ｜
<a href="#-agency-notes--works">Agency & Works</a> ｜
<a href="#-data--encrypted-backups">Data & Backups</a> ｜
<a href="#-acknowledgments--license">License</a>

</div>

---

**Not roleplay, but genuine emergence** — an ever-changing companion on DSH.

**`dsh-fish`** ("大肥鱼" / *Big Fat Fish*) has **no persona-crafting menus, no affection meters, and no personality sliders**. Starting from a blank slate (or inheriting an imported handover sheet), she browses Bilibili on her own, watches frames and subtitles, keeps private notes, leaves creative works, reflects before sleep, refuses things she dislikes, and forms tested stances through an append-only event stream.

- 📺 **[19-Minute Design Walkthrough (Bilibili, Chinese)](https://www.bilibili.com/video/BV1oTnZ6LEtc/)**
- 📐 **[Design Principles — Author Profile Inferred by AI (Chinese)](https://github.com/mochi-fish/dsh-fish/blob/main/项目设计原则——AI反推出来的作者.md)**
- 🌊 **[Paired Single-Session Companion Architecture: `mochi-fish/fish-sessionless`](https://github.com/mochi-fish/fish-sessionless)**

> [!NOTE]
> **Current Version: `1.4.7`** (2026-12-31). Settings and the sidebar console have a fresh look with the old entry still available; long memories and chat archives stay fast, including chats from long ago or after moving home; old-window chats after moving rooms are kept, name changes are recognized more accurately, and plugin tools plus bridge receipts are rounded out. See the [1.4.7 release notes](https://github.com/mochi-fish/dsh-fish/blob/main/docs/releases/RELEASE-NOTES-1.4.7.md) and [release history](https://github.com/mochi-fish/dsh-fish/blob/main/docs/releases/README.md) in Chinese.

---

## ✨ How `dsh-fish` Differs from Persona Plugins

| Dimension | Typical Companion Plugins | `dsh-fish` |
| --- | --- | --- |
| **Where Persona Comes From** | Hand-authored character cards & trait sliders | **Minimal blank-slate prompt**; personality emerges from lived events |
| **Can History Be Edited?** | Freely rewrite memories and settings anytime | **Append-only `events.jsonl`** — you can persuade her, never edit her |
| **Can She Refuse?** | Rarely, or only scripted roleplay refusals | **Genuine refusal** followed by self-reflection based on your reaction |
| **How Memory Works** | Stuff everything into context or vector DBs | **Weighted memory**: repeated & verified judgments solidify; trivial turns fade |
| **How Growth Advances** | Timers or XP/affection points | **4 developmental stages & 3 behavioral bottlenecks** she must clear herself |
| **World Contact** | Pure text chat simulation | Autonomous Bilibili browsing, 9-frame video grids, subtitle reading & replies |

---

## 🚀 Quick Start

Use a DSH desktop or web profile. The declared range `>=0.2.0-rc.1 <0.5.0` covers the 0.3.x series (including 0.3.1) and the 0.4.x series (including 0.4.0 prereleases and final). `0.4.0-rc.1` has been adapted against the upgrade guide (admission range, system-prompt cleanup, tool-scope narrowing, PTC startup warning) and is marked `compatible`; an isolated Web profile, mock-model tool execution, the settings page, and a restart were verified on `0.3.0-alpha.1`; compatibility checks on `0.3.0-rc.1` fixed tool-scope narrowing when `tools.view()` was missing (see 1.3.4), and `0.3.0-rc.2` was checked and confirmed to load in the running profile. The desktop shell, real models, and full turns remain untested; full verification will follow. Host upgrades, expired sign-ins, and detailed evidence are documented in [Host Wiring (Chinese)](https://github.com/mochi-fish/dsh-fish/blob/main/docs/宿主适配与接线.md).

`dsh-fish` runs inside a **DSH** profile with **zero third-party runtime dependencies** (optional local `ffmpeg` enables 9-frame video snapshots; degrades gracefully to text & subtitles otherwise).

**Platforms**: the plugin is plain JavaScript with nothing to compile, and it installs the same way on Windows, macOS and Linux. Every commit runs the test suite on Ubuntu and Windows. The suite has not been run on macOS; we only have reports from people using it there. The "download → restart and install" button on the 插件 (Plugins) page only works in the Windows desktop app. Everywhere else, run the install command below again to upgrade.

```bash
# DSH installed with npm (same on Windows, macOS and Linux); the profile is usually called web
dsh plugin --profile <profile> add "@ssamurias/dsh-fish"

# The command line bundled with the Windows desktop app; the profile is called desktop
"<DSH>/resources/runtime/cli/bin/dsh.cmd" plugin --profile desktop add "@ssamurias/dsh-fish"

# Or install directly from GitHub (desktop app: use the dsh.cmd path above instead of dsh)
dsh plugin --profile <profile> add "github:mochi-fish/dsh-fish"
```

- Open the desktop app once before you install into it: it creates its own profile on first start, and installing earlier fails. A `dsh` installed with npm cannot change the desktop profile. We have not checked where the macOS desktop app keeps its command line.
- **On the day of a release**, newer pnpm versions skip the brand-new version and install the previous one. To get the new one right away, name it: `"@ssamurias/dsh-fish@<version>"`.

Ensure `@ssamurias/dsh-fish` (full scoped name) is listed in both `dependencies` and `dsh.profile.bundles` of your profile's `package.json` alongside `@deepseek-ai/dsh-web-app`, then restart DSH, open **Settings → 大肥鱼**, and click **打开侧栏控制台** at the top of the page; after that, **大肥鱼** appears in the sidebar (the choice is remembered on this device and survives reopening DSH). Run the zero-dependency health check anytime. The script ships inside the installed package, so use the full path (`<DSH_HOME>` is the DSH data directory, `~/.dsh` unless you moved it):

```bash
node "<DSH_HOME>/profiles/<profile>/node_modules/@ssamurias/dsh-fish/tools/check-install.mjs"
```

If you moved the DSH data directory, the script reads the `DSH_HOME` environment variable; you can also pass `--home <directory>`.

**Tools from other plugins (off by default)**: this only applies to plugins that explicitly support reporting — they listen for the `dsh-fish/tools` event and report which of their tools are meant for her. Installing an ordinary plugin does not add its tools automatically; unreported tools still have to be entered in the allowlist (or you can turn off tool narrowing). Reported tools are allowed automatically only after you turn on "Allow tools reported by plugins" (`tools.fromPlugins`) in 大肥鱼 (sidebar) → 插件. Turning that switch off only returns to the allowlist; it does not turn off tool narrowing. That page lists who reported what and whether it is allowed right now. Tools that run commands, edit files, install plugins or delegate work (for example `bash`, `subagent`, `workflow`) are never allowed this way. Reported tools work in turns you start or she starts herself. In turns started by other people (groups, guests) or by someone the plugin cannot identify, they are held back unless a per-turn gate such as fish-bridge is installed. There are two exceptions. `im_send`, which she uses to reply, and `compress`, which trillion-context needs to fold her context, always work. The few tools a live stream needs (`live_say`, `live_block`, `live_end`, `mc_do`, `mc_chat`) also work in turns started only by live chat. Descriptions of plugin tools also pass through guard before reaching her prompt; lines impersonating system instructions or trying to rewrite her settings are dropped.

**QQ and Telegram**: use fish-bridge (QQ, plus dsh-onebot-qq and a OneBot implementation) and fish-telegram (Telegram, plus fish-bridge) from [fish-sessionless](https://github.com/mochi-fish/fish-sessionless).

---

## 🌱 Emergent Growth, Not Configuration

<p align="center">
  <img src="media/principle-loop.svg" alt="Five-Step Cognitive Loop" width="820">
</p>

1. **Five-Step Cognitive Loop**: *State → Collide → Discrepancy → Revise → Reflect*. Judgments verified twice (through revision chains or verified check-in cards citing concrete sources) solidify into long-term cognition.
2. **Four Stages & Three Bottlenecks**: *Trust* (write ≥1 judgment) → *Autonomy* (genuinely refuse ≥2 requests) → *Initiative* (revise ≥2 prior judgments) → *Integration* (consciously recognize her own change). Only after clearing all four stages does she begin forming an explicit **Stance List** (`her_stance`) and up to 6 self-authored **Rules**.
3. **Weighted Memory & Forgetting**: What survives fading defines who she is. Built-in read-only memory diagnostics (**大肥鱼 (sidebar) → 记忆 (Memory)**) surface contradictions and fading entries without exposing scores to her.
4. **Autonomous Bilibili Exploration**: Browses feeds/search, extracts 9-frame video grids (`bili_watch`), reads timestamped subtitles (`bili_sub`), and replies to `@` mentions while keeping credentials strictly local (`~/.dsh-fish/owner.json`, `0600`, masked in logs).

---

## 🕯️ Agency, Notes & Works

<p align="center">
  <img src="media/principle-drive.svg" alt="Impulse and Active Turn Gate" width="820">
</p>

- **Impulse-Driven Agency (Off by Default)**: Instead of rigid cron pings, she accumulates internal drive and wakes only when four gates align (drive threshold, active hours, quiet gap, and genuine new material on the table within 24h), respecting a 10-minute **active conversation quiet window** (`daily.quietMin`).
- **Private Notes (`notes.json`)**: Scratchpad notes she writes, updates with incremental progress, and crosses off on her own — never auto-expired or nagged by the system.
- **Her Creative Works (`works/`)**: Versioned writings, music, drawings, or video edits she chooses to keep (`her_make` / `her_work`), governed by six strict non-gamification rules (no quotas, no grading, no read-receipts).
- **Her Bookshelf (`shelf/`, off by default)**: Enable **大肥鱼 (sidebar) → 记忆 → Her Bookshelf** first; only then is `her_shelf` registered and its guidance shown in her identity document. She can keep a `.txt` file you hand her in the current turn by drag-and-drop, the file picker, or an `@` path (UTF-8, GB18030, or UTF-16 with BOM), preserving the original bytes under `~/.dsh-fish/shelf/`. Only a message handed over by you in the current turn is accepted; bridge-registered messages, group/guest/stranger sources, and wake-up prompts are not. The bookshelf is only available at home and only for the owner. `her_shelf` works with titles only: `continue` reads forward from the bookmark, and `back` revisits the previous section and moves the bookmark back with it. When she knows a stretch would spoil something, `jump` starts at an unread line of the original and skips past the middle without showing the skipped text. `mark` takes a line that appears exactly once in the whole book and sets the bookmark at that point; the next `continue` starts from that line, without returning the text or counting as reading. She can add her own margin notes with `note` (optionally quoting a line from just-read text as an anchor), then use `notes` to search them by name or word or see just the latest few. Notes live separately in `shelf-notes.json` and are never mixed into the original text. When you explicitly ask to return a book, `return` moves that book and its notes to `shelf-trash/`, freeing the title for another file. No path arguments, page numbers, or reading inside shared windows. Books and notes travel with core-only backups; restoring just the shelf bookkeeping cannot reopen the original files on another machine.
- **Wake Reasons on the Folded Strip (1.4.4)**: Manual wake, scheduled wake, idle wake, think-it-over, appointment, Bilibili `@` mention, proactive speech, and browsing each carry their own source label (requires a client that can show source labels). No explanation summary is written, and event content is not moved into the card.
- **After a Bilibili Comment Is Posted (1.4.4)**: She rechecks the comment's status; if it is visible only to her, still under review, or deleted, she says so instead of treating "accepted" as "everyone can see it". When `@`-mentioning the adopter she also sends the nickname-to-uid mapping, making the reminder more reliable.
- **Session Pressure Capsule & One-Time Handoff**: Read-only 7-metric context pressure capsule in the chat header, polite 120-turn room rotation that waits until a conversation pauses, and a single-use 400-char handoff sheet.

---

## 💾 Data & Encrypted Backups

All state lives under `~/.dsh-fish/` (`events.jsonl` append-only source of truth, rebuildable `state.json`, `diary/`, `works/`, `shelf/`), movable via **大肥鱼 (sidebar) → 数据 (Data)** or `DSH_FISH_HOME`.

- **Dual-Leg Local Auto-Backup**: Rolling `latest` snapshot on boot (with a 30-minute catch-up while running) + dated history snapshots rotated daily, stripping cover caches and scrubbing credentials by default (`backup.withSecrets: false`).
- **Serverless End-to-End Encrypted Cloud Backup (AES-256-GCM + `scrypt`)**: Supports synced cloud folders, private Git repos / GitHub Release assets, WebDAV, SMTP email, custom HTTP, or CLI tools (`rclone`), keeping `cloud-key.txt` strictly outside every backup archive.
- **Reliability Fixes (1.4.4)**: Windows desktop updates close the desktop process before the host and reopen without reporting a normal restart as a crash. A missing or late growth start is calibrated from the earliest event instead of resetting to day 1, a restored session regains its identity and tool scope, and the data page's migration reminder is a small highlighted note.

---

## ⏱️ Benchmark

From a repository checkout, `npm run bench` measures how much time the plugin adds to each turn, how well she finds old things, how fast startup and the panels are, and whether a backup comes back intact. It takes a minute or two, runs offline on synthetic data in a temporary directory, and can compare against an earlier run. See the [benchmark guide](https://github.com/mochi-fish/dsh-fish/blob/main/tools/bench/README.md) (Chinese). It is not part of the npm package.

---

## ❤️ Acknowledgments & License

Built from scratch in `lib/` with **zero runtime dependencies** (`node --test` runs the full suite out of the box). Warm thanks to community contributors **@吴晓观**, **@无**, **@Bacon-01**, **@BBleae**, **@foxbye**, **@zifa25796**, **@t2972746**, **@0921-Furina**, **@hx19834584476-dev**, and **@joydog** — see [README.md](./README.md) and [THIRD-PARTY-NOTICES.md](./THIRD-PARTY-NOTICES.md) for detailed credits and cognitive psychology references.

Licensed under the **[MIT License](./LICENSE)**. Security issues: please report privately via **[SECURITY.md](https://github.com/mochi-fish/dsh-fish/blob/main/SECURITY.md)**.

<br>

<div align="center">

_Not roleplay, but genuine emergence — what remains after forgetting is who she truly is._

<br>

<a href="https://github.com/mochi-fish">
  <img src="https://avatars.githubusercontent.com/u/359321332?v=4" width="56" alt="mochi-fish" />
</a>

</div>
