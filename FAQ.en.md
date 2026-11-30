# FAQ · Cross-side

> [简体中文](FAQ.md) | English

> This document collects questions that **span all three sides**: the single source of truth for addresses, the API contract pipeline, how the three sides interact, environment gotchas, and how to run regression.
>
> Side-specific questions live in their own directories (English editions land in follow-up issues and will be linked here once available):
> [client/FAQ.md](client/FAQ.en.md) (preview errors / engine pitfalls / gameplay config) ·
> [server/FAQ.md](server/FAQ.en.md) (startup / data model / permissions / throttling and audit) ·
> [admin/FAQ.md](admin/FAQ.en.md) (page usage / permission-driven visibility / build)
>
> Project overview and directory layout: [README.en.md](README.en.md).

## Contents

- [What does each side own? Where should a change land?](#what-does-each-side-own-where-should-a-change-land)
- [Switching the backend address (LAN / public domain): which files change?](#switching-the-backend-address-lan--public-domain-which-files-change)
- [Why are the API files (paths / types / methods) generated? What do I touch to add an endpoint?](#why-are-the-api-files-paths--types--methods-generated-what-do-i-touch-to-add-an-endpoint)
- [An admin edits a character — when does the player see it?](#an-admin-edits-a-character--when-does-the-player-see-it)
- [Local save vs server data: which one wins?](#local-save-vs-server-data-which-one-wins)
- [What are the generated artifacts on each side? What happens if I edit them by hand?](#what-are-the-generated-artifacts-on-each-side-what-happens-if-i-edit-them-by-hand)
- [How should regression be run? What must be green?](#how-should-regression-be-run-what-must-be-green)
- [Why doesn't CI cover the client?](#why-doesnt-ci-cover-the-client)
- [Why does the test hang on "waiting for server startup" with no logs?](#why-does-the-test-hang-on-waiting-for-server-startup-with-no-logs)
- [AI changed a feature — how do I know it didn't quietly break something else?](#ai-changed-a-feature--how-do-i-know-it-didnt-quietly-break-something-else)
- [Why SQLite (instead of Postgres)? How do multiple processes share it?](#why-sqlite-instead-of-postgres-how-do-multiple-processes-share-it)
- [Why is the player relation (friend / same-guild / enemy) resolved on the client, with the server only sending raw material?](#why-is-the-player-relation-friend--same-guild--enemy-resolved-on-the-client-with-the-server-only-sending-raw-material)

## What does each side own? Where should a change land?

One-line map:

| What you want to change | Directory | Key constraint |
| --- | --- | --- |
| Gameplay numbers / texts / UI layout / assets / gameplay logic | [`client/`](client/) | Every tunable belongs in `client/assets/configs`; no literal numbers in code |
| API behaviour / validation / permissions / table schema | [`server/`](server/) | **The only hand-written place for APIs**; always run `npm run gen:api` afterwards |
| Console pages / operator flows | [`admin/`](admin/) | API files are generated, never hand-written; UI visibility is UX only, the server is authoritative |
| Cross-side scripts (contract generation, project audits) | [`tools/`](tools/) | Run locally only; not part of any side's build |

Things that are easy to mix up:

- **The content of character data (what's in the bag, equipment numbers) is not the server's business.** The server validates structure, ownership and name collisions, and stores the content as-is — because the truth about that data lives in `client/assets/configs`. see [server/FAQ.md](server/FAQ.en.md), "Why doesn't the server validate the content of character data".
- **There is no character-count limit**: the server only validates structure and duplicate names at creation, and the character-select UI lays stands out on a grid (`roleSelectorLayout.roleGrid`, left to right, filling a row before moving to the next) — the two former limit numbers (`maxRoleCount` and `ROLE_MAX_PER_ACCOUNT`) have been removed, see [server/FAQ.md](server/FAQ.en.md#why-is-there-no-character-count-limit).
- **Each side has its own single place for the address** — see the next entry.

## Switching the backend address (LAN / public domain): which files change?

Each side has exactly one **source of truth**. Change it there and it takes effect; no address literal can be found anywhere in the code.

| Side | Where | Notes |
| --- | --- | --- |
| Client | `baseUrl` in `client/assets/configs/network.ts` | Use the LAN IP for on-device debugging; same for switching domains |
| Admin | `VITE_API_BASE_URL` in `admin/.env.development` / `.env.production` | Code reads nothing but this variable (see `admin/src/api/config.ts`); production may use the relative path `/api` behind a same-origin reverse proxy |
| Server | `server/.env` | Port / prefix / database path / secrets / limits / CORS origins all live here, each explained in the comments |

Self-check (run from the repository root):

```bash
node tools/audit-api-hardcode.cjs
```

It scans the source of all three sides line by line and fails on "http address / localhost / bare `fetch` / bare `XMLHttpRequest` / hand-built `Authorization` / hard-coded API path",
and also checks that every environment variable used by admin and server is registered in `.env.example` (so the template can't silently drift when someone adds a setting). Comments and log lines are exempt (an example address in a comment is documentation, not hard-coding).

## Why are the API files (paths / types / methods) generated? What do I touch to add an endpoint?

- **Why it has to be generated**: the most common accident across the three sides is "the server changed a field and the other two forgot to follow". Hand-written API files have no constraint tying them to the documentation — once written, they each tell their own story. After switching to generated files, a signature mismatch **fails to compile** (`tsc` / `vite build` reports it right away), instead of surfacing as an `undefined` in production.
- **One direction only** (it flows one way; do not attempt two-way sync):

```
server/src (controller + DTO + decorators)   ← the only hand-written place
      │ cd server && npm run swagger:emit
      ▼
server/openapi.json (the contract, committed to the repo)
      │ node tools/gen-api.cjs      ← or one command: cd server && npm run gen:api
      ▼
client/assets/ui/utils/net/{ApiRoutes,ApiModels,Api}.ts
admin/src/api/{routes,models,endpoints}.ts
```

- **Standard steps to add an endpoint**: (1) write the controller method and DTO on the server, and give the decorator an `operationId` (e.g. `role.save`) plus `@ApiDataResponse`; (2) `cd server && npm run gen:api`; (3) fix the call sites on the two consumers as the compiler reports them.
- **How the generator knows what to emit**: the module segment of `operationId` decides the target file (`role` → client `RoleApi` / admin `rolesApi`); whether the path is `/admin/...` decides which side it belongs to (a mismatch throws instead of silently generating into the wrong place); `x-olua-audience` decides whether a token is required; `x-olua-data-schema` decides the type of `data`; `@ApiQueryModel(XxxQueryDto)` decides which named type the query parameters become.
- **Generated artifacts must never be hand-edited**: the first line says `@generated by tools/gen-api.cjs`. Hand edits get rolled back by the next regeneration, and `node tools/audit-api-generated.cjs` fails outright (byte-for-byte comparison + header marker + all 170 endpoints landing on methods + no dangling `import` types + paths appearing only in the path table + Cocos `.meta` files complete).
- **The hand-written files**: client side `HttpClient` (request implementation and shared dispatch), `ApiCodes` (business codes and text keys — things OpenAPI cannot express), `ApiError`, `Session`, `RoleSync`, `NetworkSetup`; admin side `config.ts`, `http.ts`, `types.ts` (enum dictionaries and facade types), `index.ts` (single entry point).
- How documentation grouping and permission annotations come about on the server: [server/FAQ.md](server/FAQ.en.md), "How is the API documentation grouped".

## An admin edits a character — when does the player see it?

- **While offline**: it takes effect the next time they enter the game — the character selection screen calls `POST /roles/:id/select` to fetch the latest complete data from the server and writes it into the local cache (`StorageManager.cacheServerRole`); everything in-game reads from there.
- **While online (the interesting case)**: the player pushes their save back to the server every 1.5 seconds. If what they hold predates the admin's edit, pushing it would **wipe the admin's change entirely**. So each character carries a **revision** number (incremented +1 on every write):
  - Every server write increments it (+1); an admin edit also increments it (+1).
  - The client sends "which version my data is based on"; a mismatch is rejected (`409` / business code **20006**).
  - On 20006 the client **neither retries nor overwrites**: it re-fetches the character detail and takes the server data as the new baseline (the admin's change wins, the player's last 1.5 seconds yield), then shows a toast "character data was modified on the server; synced to the latest".
  - After a successful push the new `revision` must be written back locally (`RoleSync.onSaved` → `StorageManager.applyServerRevision`); otherwise the next push uses the old version and collides with itself (permanent deadlock).
- **The character was deleted from the console**: server replies **20002**, client shows "the character has been deleted, please select another" → clears its local cache → returns to character selection (without this the player gets stuck in a game that can never sync again).
- **The character was kicked offline from the console**: server replies **20007**, client shows "your character has been taken offline by an administrator" → **clears only the local online flag, does not delete the character** → picking it again from character selection is enough.
  - ⚠️ 20002 and 20007 differ by one code but have opposite consequences: the former means "the character is gone" and the local cache must be dropped; the latter means "the character still exists, you just can't play it right now" and **must never be deleted**. Dedicated guards exist for this: `client/tools/test-role-delete.cjs` asserts "only the flag is cleared, the character stays", and `client/tools/test-client-net.cjs` asserts on a source slice that `deleteRole` must not appear in this handler. Mechanism details: [admin/FAQ.md](admin/FAQ.en.md), "What does kicking a player offline actually do".
- **Old saves stay compatible**: when the local cache has no `revision`, the field is simply not sent (the server falls back to the old "last writer wins" behaviour), and the next successful push adds it automatically — no need to wipe saves.

## Local save vs server data: which one wins?

**The server is authoritative; local storage is only a cache.** The specifics:

- The only way into the game: character selection calls the server for the complete character → `StorageManager.cacheServerRole(detail)` → writes it locally → enters the scene. **If the data is incomplete, the game does not enter the scene.**
- The only write path is `StorageManager.updateOnlineRole`, which is also **the single trigger for syncing** (debounced push to the server), so no gameplay system needs its own save request.
- Deleting a character requires the server-side `RoleApi.remove` to succeed before the local cache is cleared.
- But *what goes inside* character data is decided by client configs — the server does not know the game configs, it only validates structure. The split of responsibilities: [What does each side own?](#what-does-each-side-own-where-should-a-change-land).

Sync timing, failure handling and debounce details: [client/FAQ.md](client/FAQ.en.md), "How is character progress synced to the server".

## What are the generated artifacts on each side? What happens if I edit them by hand?

| Side | Artifacts | Generated by | Consequence of hand-editing |
| --- | --- | --- | --- |
| Client | `client/assets/ui/utils/net/ApiRoutes.ts` · `ApiModels.ts` · `Api.ts` | `server/openapi.json` + `tools/gen-api.cjs` | Rolled back by the next regeneration; `audit-api-generated` fails |
| Admin | `src/api/routes.ts` · `models.ts` · `endpoints.ts` | same as above | same as above |
| Server | `openapi.json` | `npm run swagger:emit` (from controllers / DTOs / decorators) | Overwritten by the next `swagger:emit`; both consumers stay on the stale contract |

There are also a few **gameplay config tables produced by generators** (not API artifacts, but artifacts nonetheless):

- `configs/monsterDrops.ts` ← `client/tools/gen-monster-drops.cjs` (drop tables)
- Monster presentation geometry no longer has an artifact: since #655 `client/tools/gen-monster-config.cjs` only **measures
  the assets** and writes `outOffset` / `contentSize` / `aggressive` back into the geometry columns of the
  `monster_presentation` table (then export a snapshot from the admin if you need to hand it over)

Their rules are written in the header of each script — re-run the script instead of editing the output.

## How should regression be run? What must be green?

**The day-to-day regression gate is "run what you touched"**: whatever a change affects is what gets run — `make test-changed` picks the minimal verification set from the working tree (or `BASE=main` for a base ref): client changes run the typecheck plus the unit-test suites whose sources reference the touched files; server changes run the build, the affected module's e2e suites and the boundary/hardcode audits; config-table changes run the data-drift audits; doc changes run the bilingual-parity audit.

```bash
make test-changed        # day-to-day gate: run what you touched (stops on the first failure)
make verify              # pre-release full gate: typechecks + builds + all tests + all audits
```

Manual equivalent (no `make` needed):

```bash
# Client unit tests (run inside client/; the scripts locate Cocos' bundled tsc themselves)
cd client && for t in tools/test-*.cjs; do node "$t" || exit 1; done

# Server: compile + all e2e suites + generated-artifact consistency
cd server && npm run verify

# Admin: typecheck + build
cd admin && npm run build

# Project-level audits (run from the repository root)
node tools/audit-api-generated.cjs && node tools/audit-api-hardcode.cjs \
  && node tools/audit-shared-data.cjs \
  && node tools/audit-config-leak.cjs \
  && node tools/audit-ui-click-through.cjs && node tools/audit-deploy.cjs
```

These audits watch for "silent failure" problems that unit tests cannot catch (which ones run day to day is decided by `make test-changed` from the change scope; `make verify` runs all of them before a release):

- `audit-api-generated`: are generated artifacts byte-for-byte identical to the documentation (guards against "changed the server, forgot to regenerate")
- `audit-api-hardcode`: were addresses written into code, or environment variables forgotten in `.env.example`
- `audit-shared-data`: is the game data shared by all three sides byte-for-byte identical to the client's config tables, and is every table present and non-empty (guards against data drift and against a generator silently dropping a table)
- `audit-config-leak`: have tunables leaked into core code, or text keys been left unregistered
- `audit-ui-click-through`: do UI clicks fall through to the world, and is press ownership wired up completely
- `audit-deploy`: do Docker / compose / nginx files line up with each other (service names / ports / volumes / reverse-proxy prefixes / secret isolation)

## How many times does one change run the gates? Now exactly once

Before 2026-11-03 a single PR ran the full gate suite **three times**: `make ci` locally, CI on the PR, and CI on `master` after the merge (`push` trigger), roughly 3~4.5 minutes each. Since #631 there is only the PR run:

- **The post-merge run was pure repetition.** CI on a PR runs `refs/pull/N/merge` — the merge of "master + this change". The tree a squash merge produces on master is identical, so that run proved nothing new.
- **The local run became a targeted regression.** Run `make test-changed` (it only runs what your change affects) before committing; the full `make ci` is reserved for "before a release / when unsure". The local full run is both slow and unreliable: under load it goes red on e2e "waiting for server" assertions that pass on their own (the same code has been green in CI three times in a row), so treating it as a hard gate only manufactures false failures.
- **Docs-only changes don't run at all.** `**/*.md`, `.workbuddy/**`, `design/**` and `website/**` cannot break code, so `paths-ignore` skips the workflow — writing project memory no longer costs four minutes.
- **CI is split for parallelism.** `static` (type checks / audits / both builds) runs alongside 4 e2e shards, cutting a full run from ~4.5 minutes to under 2. The shard list is **derived** from the `test:e2e*` scripts in `server/package.json` and bin-packed by measured runtime (suite costs vary by an order of magnitude, so an even split is no parallelism at all); a new e2e script is picked up automatically — the hand-maintained list in the Makefile had been missing 3 suites (`admin-mail` / `mail-expiry` / `ui-effect`, 72 assertions) and nobody noticed.

To re-run the full suite manually: `gh workflow run ci.yml` (or the `workflow_dispatch` button on GitHub).

## Why doesn't CI cover the client?

CI has two jobs (see `.github/workflows/ci.yml`): `make ci-static` (client tsc + admin build + cross-side audits + server compile) and `make server-e2e-shard` (all server e2e suites, 4 shards in parallel); together they are the serial `make ci` you run locally. It **does not run the client unit tests**. This is "path B", decided in #24 on 2026-10-11:

- **The client type check (`make client-check`, full-project tsc) is now in CI.** The shims `client/temp/declarations/{cc,cc.custom-macro,jsb,cc.env}.d.ts` generated by the Cocos Creator editor contain `/// <reference path="..."/>` pointing at **absolute paths inside the local Cocos install**, while `client/temp/` is in `.gitignore` and CI has no Cocos installed. So those declarations are vendored into `client/types/engine/` (relative paths + the real engine `cc.d.ts`); CI type-checks with `client/node_modules/.bin/tsc` installed by `install-ci` (the same 5.8.2 version bundled with Cocos) — **no editor required**.
- **The client unit tests (`make client-test`) stay local-only.** 10 of them assert directly on real assets under `assets/resources/` (atlases / frame sequences / monster-frame `.meta`), and those assets are 2.8 GB / 168,000 files and **intentionally kept out of the repo**. Those assertions can never pass on a clean clone, and moving them to CI would mean hosting the whole asset set (path C) — high cost and maintenance, not worth it at this stage.

**Why B and not A / C:**

- **A (status quo, client fully local)**: zero cost, but client regressions get no CI safety net — type errors only surface when someone runs `make check` locally.
- **B (type check only, chosen)**: best cost/benefit. Type errors are the most common client regression, and a wrong `cc` API call is caught in CI immediately; the asset-dependent tests staying local is natural. As a portfolio piece shown outward, a complete CI badge also has value.
- **C (asset hosting + full CI)**: greatest benefit but highest cost, mixing asset governance with gate availability — defer until the bundle-size work (#9) actually needs it.

**Upgrading the Cocos version:** open `client/` with the new editor → run `make client-gen-declarations` to regenerate `client/types/engine/` (the script rewrites absolute paths to relative) → commit. CI will automatically type-check against the new declarations.

## Why does the test hang on "waiting for server startup" with no logs?

**Some terminals and IDEs inject `NODE_OPTIONS`** (usually adding a `--require` shim). The server is started as a child process, and after inheriting that variable it **prints nothing and listens on nothing** — it silently fails to start. The e2e run stops at "waiting for server startup", which looks like a port conflict or a code problem, but is neither.

Clear it and re-run:

```bash
env -u NODE_OPTIONS npm run dev
env -u NODE_OPTIONS npm run test:e2e
```

> Going through the repository-root Makefile needs no special handling: `NODE` / `NPM` there already carry `env -u NODE_OPTIONS`.
> To use the pristine environment instead: `make RUN_ENV= <target>`.

A related environment trap: `curl 127.0.0.1` on this machine can be hijacked by proxy environment variables and return 502 (a false failure) — add `--noproxy '*'`.

## AI changed a feature — how do I know it didn't quietly break something else?

This project's answer is **turning every pitfall into a script** rather than relying on memory:

1. **Invariants pushed down into pure functions + unit tests**: bag tidy / drag / recycle / discard rules are all pure functions (data in, data out, no UI or storage), so the real code can be asserted in node. The sandbox mechanism is described in [client/FAQ.md](client/FAQ.en.md), "How do unit tests run real Cocos code in node".
2. **Tunables pulled into configs**: changing a number should not touch code; `audit-config-leak` enforces this
3. **Generated artifacts + guards**: neither consumer writes API files by hand, so an incompatible signature explodes at compile time
4. **Negative assertions**: not only "the intended thing happened" but also "the forbidden thing did not". E.g. "`deleteRole` must not appear in the kick-offline handler", "the UI root must not register mouse events"
5. **One commit per problem solved**: a change lands in its own commit right after the feature is done, so "which change introduced this regression" can always be bisected — instead of piling everything up and committing it all at once

## Why SQLite (instead of Postgres)? How do multiple processes share it?

This is the storage decision locked in before #37 (process split): **SQLite WAL, one shared file — no Postgres**.

- **Why it is enough**: the deployment is a single server + Docker, and write frequency is naturally low — player saves are throttled, world state is flushed in 5-second batches. The file database runs `journal_mode = WAL` (reads don't block writes) + `busy_timeout = 5000` (a write that hits a lock waits a moment instead of throwing immediately), which comfortably covers multi-process "each writes its own tables" low-frequency concurrency;
- **Why not Postgres**: switching means one more database container to operate, rewriting the repository SQL dialect, and migrating existing data — for a single-machine deployment the payoff does not justify the cost. Postgres pays off with true multi-instance scaling, which matters only once "write QPS grows / more servers are needed";
- **When to re-evaluate**: when servers multiply into shards, write QPS rises noticeably, or real horizontal scaling is required — at that point the repository layer (all SQL lives under `repositories/`) is the only layer that changes; business modules never notice.

The process split (a standalone realtime process, path-based routing, cross-process kick-offline) is recorded in [server/README.en.md](server/README.en.md) under "Internal boundaries" and in issue #175.

## Why is the player relation (friend / same-guild / enemy) resolved on the client, with the server only sending raw material?

Because the **subject of the judgement is "me"**, and every player's "me" is different. A server would have to compute "how everyone I can see relates to me" once per viewer — O(n²) judgements as the map fills up — and then deliver a different frame to each viewer, at which point broadcasting degenerates into per-recipient sends.

So the split is: **the server ships raw material, the client decides**.

- The server ships two pieces: `GET /social/me` (my friends / enemies / guild snapshot) and the other player's `roleId` / `guildId` / `guildName` in the presence frame;
- Comparing the two is the relation, and **precedence plus palette live in exactly one file** (`resolveRelation` in `client/assets/configs/social.ts`: enemy > same-guild > friend > same-map > normal). It is a pure function, so the unit suite asserts against the real code;
- Those three presence fields share **the same 5-second lazy refresh as appearance** (joining or leaving a guild goes through HTTP saves, which the realtime process is never told about; querying per frame would mean 4Hz x player-count database reads);
- When the relation changes the name colour is updated **in place** (only `Label.color`, no node rebuild, no frame re-request), so adding someone as a friend while standing still turns their name green immediately.

The price is stated up front: the client is the only implementation of the judgement, so **never write another if/else for it on the server or inside a panel** — two implementations eventually disagree ("the name is blue but the panel says friend").
