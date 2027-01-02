> **Update 12/31: Molong Treasure activity entry and lottery dialog, four achievement categories with claim-all, item-gain broadcasts with announcement templates and marquee priority, top-three appearance view on the leaderboards, mall lifetime purchase limits and level scrolls, server-authoritative minimap right-click teleport; mail slimmed to three channels; plus a one-click Windows single-player package (game + admin + server in one launcher). Join the group to download!**

# 墨龙诀・初章

> [简体中文](README.md) | English

**A 2D role-playing game you can run locally or host yourself.** Create a character, explore maps, fight monsters,
loot equipment, level up, join a guild — the whole loop works end to end; this is not a tech demo.
The project is **free and open source**. **The website only offers a browser trial — there is no official live game.**
For a stable, full-speed experience, run it locally or deploy your own server and connect with the client.

| What you want | Where to go |
| --- | --- |
| Gameplay, screenshots and the full illustrated tutorial | <https://yimw.cn> (official site) |
| **Browser trial (demo only, no official game)** | <https://game.yimw.cn/> (Chrome recommended; allow 30–60 seconds for the first map load) |
| **21-step beginner guide** | [Official guide](https://yimw.cn/guide.html), kept in sync with `游戏攻略.txt` at the repo root |
| Run your own copy | "Run your own copy" below — Docker two commands; client assets are not in git (only the global font is), sync them with `deploy.sh --resources` per the deploy doc |
| Get the client installer, chat & feedback | QQ group **1124215785** (client installers and the one-click Windows package distributed here — you're welcome to join!) |

> **The browser build is a trial only — there is no official live game.** Open <https://game.yimw.cn/> (Chrome
> recommended; allow 30–60 seconds for the first map load); the 21-step guide is on the [guide page](https://yimw.cn/guide.html).
> **To really enjoy it**: [deploy your own copy](https://yimw.cn/deploy.html) and connect with the client.
> **QQ group 1124215785** distributes the client installer (including the one-click Windows package) — you're welcome to join! Chat, feedback and
> finding people to play with are welcome too. The browser build is a trial only — there is no official live
> game; the client installer and asset pack are available in the group.
>
> <img src="website/assets/img/QQ群.jpg" alt="QQ group QR code (client installer distribution, welcome to join)" width="300" />

> Code is hosted on both [GitHub](https://github.com/WebCoderT/olua) and [Gitee](https://gitee.com/putiwan/olua), kept in sync.
> If you find it interesting, a **Star ⭐** is appreciated.

## What kind of game is this

A top-down 2D world in the style of classic oriental MMORPGs: keyboard to move, mouse to fight.
The tedious parts of the genre are deliberately gone — no crafting trees, no pay walls, no forced grouping.

You create a character, spawn in the starter map, and a 6-step tutorial teaches you to walk, fight, loot, open
your bag, check skills and chat. Two main quest chains (60-step "Trial Road" + 25-step "Boss Hunt") then push
forward automatically, ring by ring — or go wherever you like:

- **Get stronger**: kill monsters for experience; leveling refills your bars and unlocks harder maps. Every main
  quest pays experience and bound currency. Equipment drops from monsters, or is sold in the mall (operators
  list equipment, drugs, skill books, level scrolls and fashion items, with price sorting and lifetime purchase
  limits). A new character only knows basic attacks — other skills must be learned from a skill book before they
  can be upgraded. Books can drop or be bought, and carry an occupation restriction (warrior / mage / taoist /
  all classes); a mismatch never consumes the book.
- **Look better**: every piece of equipment rolls a prefix and a suffix; the tiers set its stat multiplier and
  name color, with a glowing frame on its bag slot and an animated background in its detail panel. Soul, title
  and fashion looks are shown above your character; fashion changes appearance only, not stats (11 outfits
  configured, all swappable).
- **Collect**: three growth tracks — Soul (35 ranks), Title (34 ranks), Military Rank (100 ranks) — each adds stats
  and shows above your character. There are also 106 monster cards: each has its own stat that grows per star,
  and collected cards contribute their stats to your character. 43 achievements in four categories (level /
  rebirth / combat power / kills) can be claimed one by one or all at once, and some grant exclusive titles.
- **Be social**: you see other players on the same map; add friends, block trolls, report abuse, found a guild,
  recruit members, post announcements, team up and split experience. Leaderboards cover level, combat power and
  kills, with the top three showing their character appearance; in-game mail has three channels (system / reward /
  social).
- **Take it easy**: auto-battle with pathfinding — click a monster and your character walks over and fights.
  Quests chain automatically with no NPC turn-in; the bag has one-click sorting and one-click recycling;
  right-clicking the minimap teleports there directly (the server validates the landing spot).
- **Announcements and broadcasts**: a marquee broadcasts item gains server-wide across eight paths (monster
  drop / gift pack / mall / quest / achievement / lottery / mail / staff grant), each with a configurable
  template. High-priority announcements interrupt the marquee, while broadcasts never cover announcements.
  Activity entry buttons (such as "Molong Treasure") open the lottery dialog directly.

Death is cheap: revive where you fell, or teleport back to town at full health.

## What it looks like

All screenshots are from a real local deployment. The full illustrated tutorial (including every admin page)
lives on the website: <https://yimw.cn/tutorial.html>.

<p align="center">
  <img src="website/assets/img/登录.jpg" width="32%" alt="Login: account, password, server select" />
  <img src="website/assets/img/选择区服.jpg" width="32%" alt="Server select" />
  <img src="website/assets/img/创建角色.jpg" width="32%" alt="Create character: warrior, mage, taoist" />
</p>
<p align="center">
  <img src="website/assets/img/角色选择.jpg" width="32%" alt="Character select" />
  <img src="website/assets/img/新手村.jpg" width="32%" alt="Starter village: NPCs, monsters and HUD" />
  <img src="website/assets/img/背包.jpg" width="32%" alt="Bag: item grid, sort and recycle" />
</p>
<p align="center">
  <img src="website/assets/img/物品掉落.jpg" width="32%" alt="Loot beams on the ground" />
  <img src="website/assets/img/战魂.jpg" width="32%" alt="War soul: 35 tiers" />
  <img src="website/assets/img/商城.jpg" width="32%" alt="Mall: equipment and items" />
</p>

The admin console (browser-based, for operators editing game data):

<p align="center">
  <img src="website/assets/img/admin/01-overview.jpg" width="32%" alt="Admin overview: accounts, characters, online trend" />
  <img src="website/assets/img/admin/16-equip-align.jpg" width="32%" alt="Admin equipment alignment: positioning sprites" />
  <img src="website/assets/img/admin/26-maps.jpg" width="32%" alt="Admin map editor: NPCs, spawn areas and collision boxes" />
</p>

## What you can play

### Accounts and characters

- Register, log in, pick a server; up to 6 characters per account (configurable via `ROLE_MAX_PER_ACCOUNT`) across warrior / mage / taoist, all data stored server-side — switch computers
  and continue where you left off.
- Progress auto-saves as you play, with an extra save on map change and logout.
- Deleting a character takes two confirmations, so no accidental losses.

### Maps and exploration

- 65 maps, each with its own level requirement (0 = none). Combat-power and soul-rank gates are retired — level is
  the only gate; the teleporter tells you exactly what you're short of.
- Every map has a revive point; entering and teleporting always start there.
- The minimap follows you with red dots for real monster positions; click to enlarge, left-click for auto-pathing,
  right-click to teleport there directly (the server validates the landing spot against collisions and map bounds
  and reports a reason when it refuses).
- Walking routes around trees and walls — you never get stuck on obstacles.
- Dungeons (solo / party) are configured per map with one-click entry from NPCs; rebirth boss maps have 10 floors,
  each requiring one rebirth.

### Quests

- Two main quest chains, 85 steps in total — "Trial Road" (60) and "Boss Hunt" (25): auto-accepted, one after
  another with no NPC turn-in; every step is a kill objective that pays experience and bound currency on completion.
- Steps have level gates — following the chains walks you through the early maps and systems. The quest list shows
  type badges (main / daily / weekly), and the HUD quest badge teleports you to the target map.

### Combat

- 89 monster species spread across the 65 maps, roaming in packs by species; drops differ between them. Rebirth
  boss maps have their own drops and card bosses.
- WASD to move, left-click to walk, right-click to run, click a monster to attack; an on-screen joystick works in
  mobile browsers too.
- Skills have cooldowns and mana costs, with effects and floating numbers; monsters have skills of their own.
- Damage is computed by the server, so everyone sees the same health bars — no "died on my screen, alive on yours".
- On death the screen freezes; revive in place or return to town at full health.

### Growth

- Experience from kills; higher level means stronger stats. Monsters too far below you give nothing. Level cap is
  60 with up to 10 rebirths; each rebirth doubles your stats.
- Soul (35), Title (34), Rank (100): three tracks upgraded with in-game currency, all counted into combat power.
  Nobility (6 tiers) rises through red-packet cumulative recharge and grants discounts plus exclusive titles and
  effects.
- Other skills must be learned before upgrading: a new character only knows basic attacks; skill books teach skills
  and carry occupation restrictions. 106 monster cards can be collected and upgraded — each grants a stat that
  grows per star, applied to your character just by holding it.
- 43 achievements in four categories (level / rebirth / combat power / kills) can be claimed individually or with
  one claim-all action; some reward exclusive titles, and full-bag rewards go to in-game mail.
- Combat power is one number for measuring strength — map entry gates use level only.

### Equipment and items

- 568 base equipment items across 23 slots (13 character-panel slots + 10 jewelry-box slots); equipping recalculates
  stats instantly, and your appearance changes (all 8 directions).
- Each item rolls a prefix (five tiers: 普通的 / 强化的 / 精良的 / 极品的 / 超神的) that sets its stat multiplier and
  name color, plus a suffix (人级 / 天级 / 神级) that adds another multiplier; bag frames and detail-panel
  backgrounds play different animations by quality.
- Monsters drop equipment: glowing beams appear on the ground — the higher the quality, the brighter — walk over
  to pick up.
- The bag sorts, drags, recycles into currency with one click, or destroys unwanted stacks; toggles for auto-recycle
  (a full bag frees space then re-picks), auto-use and auto-equip make idle play easier.
- The mall is stocked by operators, browsable by category and page, sorted by price, with daily and lifetime
  purchase limits (mutually exclusive; lifetime counts never reset daily); it sells equipment, drugs, skill books,
  level scrolls and fashion items. 11 fashion outfits change looks but not stats, and are owned once bought.

### Social

- Player names are colored by relationship: friends green, teammates gold, guildmates blue, enemies red, blocked gray.
- Friendship requires mutual consent; enmity is one-way and the other side is never notified.
- Guilds: create, apply, approve, kick, transfer, disband; the leader edits the guild announcement.
- Teams form on invite, the leader is the only writer, and quitting hands leadership over automatically;
  teammates on the same map share experience.
- Leaderboards for level, combat power and kills — full-window view, top three shown with appearance and name,
  ranked even while offline.
- Achievements as above; in-game mail has three channels (system / reward / social) with attachment claiming.

### Interface

- Health orb, mana orb, experience bar, hotkey bar and minimap all fit on one screen; the character panel gathers
  seven growth entries (soul, title, cards, fashion, rank, rebirth, nobility) plus the jewelry box entry.
- The stats panel lists physical / magic / taoist attack and defense, HP, MP, crit and combat power.
- Overlapping dialogs: click one and it floats to the top.
- Hover a skill or status icon for its description and remaining time.
- A 6-step beginner tutorial highlights without blocking input; load failures show a confirm dialog with retry or
  back-to-login.
- Activity entry buttons (e.g. "Molong Treasure") stay on the HUD and open the lottery dialog; pools, costs and
  limits are configured in the admin console.

## Run your own copy

### Easiest: any server with Docker

```bash
git clone https://github.com/WebCoderT/olua.git && cd olua
cp server/.env.example server/.env      # at minimum set JWT_SECRET and ADMIN_REGISTER_CODE
docker compose up -d --build
```

This starts four containers — site, admin, API and realtime — exposing only port 80.
The web game client is **not started by default** (`profiles: ["game"]`, #1314); to deploy it, run
`bash .workbuddy/skills/olua-deploy/scripts/deploy.sh --game` (see [`docs/deploy.md`](docs/deploy.md) §9).
Domains, HTTPS, backups, upgrades and rollbacks are covered in [`docs/deploy.md`](docs/deploy.md).

### No Docker: local all-in-one / one-click Windows package

```bash
node scripts/local-all-in-one.cjs          # game page :3100, admin :18081, realtime :3101, API :3200
node scripts/local-all-in-one.cjs --smoke  # start, self-check, exit
```

The repo also ships an Electron one-click package (`electron/`): game + admin + server + realtime in one launcher,
with data kept in its own local directory so the dev database stays clean. `make client-installer` builds the
Windows installer, `make repack-all` rebuilds every artifact using the root `release.json`; the release package is
also available in the QQ group.

### Local development: three commands

```bash
cd server && npm install && cp .env.example .env && npm run dev   # API on :3100
cd admin  && npm install && cp .env.example .env.development && npm run dev   # console on :5173
# open the client/ directory with Cocos Creator 3.8.7 and hit preview
```

Once the server is up, <http://localhost:3100/api-docs> lists every API; the first admin account registered
becomes the super admin.

> Client assets are large and **not in git** (only the global static font under `resources/font/` is tracked).
> For local development put them under `client/assets/resources/`; on servers `deploy.sh --resources` syncs them
> from the manifest (the full asset pack is available in the QQ group).

## How this project was written

**Every line of code was written by AI.** The human only does three things: request features, look at the result,
and say "not good enough".

So besides the game itself, this repository is a field record of "can AI write a complete project on its own":
how requirements were broken down, how AI mistakes were corrected, and where a human had to make the call —
all preserved in the commit history and `docs/`.

Technically it looks like any open-source game project: Cocos Creator client, NestJS server, React admin,
SQLite database. The difference is that **none of it was typed by a human**.

## For developers

The repository splits into three peer directories, each with its own README and FAQ:

| Side | What it is | Built with | Directory |
| --- | --- | --- | --- |
| Client | the game players play | Cocos Creator 3.8.7 + TypeScript | [`client/`](client/) · [README](client/README.en.md) |
| Server | saves, combat resolution, all APIs | NestJS + SQLite | [`server/`](server/) · [README](server/README.en.md) |
| Admin | operator console for editing data | React + Vite + Tailwind | [`admin/`](admin/) · [README](admin/README.en.md) |

Two rules worth knowing first:

1. **The server decides.** Health, damage, drops and bags on the client are display only; the data of record lives
   on the server, and the client never invents its own numbers when disconnected.
2. **APIs are written once.** Endpoint definitions live on the server; the client and admin API files are generated
   from them, so a missed field change fails the build instead of shipping an `undefined`.

Common commands (from the repository root, `make help` lists all):

```bash
make install        # install dependencies
make dev            # start server and admin console together
make check          # type checks + cross-cutting audits
make test           # client unit tests + server end-to-end tests
make verify         # run this before committing: all of the above + builds
```

Further reading:

| Document | Content |
| --- | --- |
| [`docs/`](docs/README.md) | Numbered code documents plus deploy and topic designs: every chain traced from database to screen |
| [`FAQ.md`](FAQ.md) | Why things are designed this way, and the pitfalls already stepped in |
| [`website/`](website/index.html) | Site: gameplay details, architecture, engineering, design trade-offs |

## License

[MIT](LICENSE): fork it, modify it, distribute it, use it commercially — just keep the copyright notice.
Everything commercial deployment requires (ops, scaling, compliance, support) is on you; the author provides
no free technical support. Issues are welcome, with no response-time guarantee.
