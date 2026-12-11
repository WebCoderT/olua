# olua 长期记忆（索引）

> 只留「照做就对的判据 + 守点名字」。细节 → `topics/踩坑速查.md`（末尾有压缩前原文）、`topics/架构不变量.md`、`topics/客户端与UI细节.md`、`topics/登记清单.md`、`topics/进度年表.md`；做法 → `.workbuddy/skills/*`。

## 纪律
- **UI 全是 prefab（#1810）**：静态件只在 prefab、生成器唯一来源；代码只传数据/事件。守点 `audit-ui-prefab-only`（豁免 `LIB_DRAWERS`/`DYNAMIC_CONTENT`）。
- issue → 分支 → PR（写「关联 #n」，不写 Closes）→ 门禁绿 → squash → 手动 `gh issue close`；gh 一律 `--body-file`。
- 门禁 = `ci-static` + `e2e-all` + `client-test`；用户没说「你自己测试」只到 `make client-check`（不代打包、不等 CI）。
- 主仓只停 master，改动在 `~/worktrees/olua-<issue>`；写完立刻 push，合并后主仓快进 + 删分支/worktree + 推双远端。多会话先 `git status`、只 `git add <明确路径>`；worktree 必补 `client/temp/declarations` + `make deps-link`。
- **Edit/Write 路径必须带 `~/worktrees/olua-<issue>`**（先写主仓再 `cp` 会被沙箱拦）。
- 仓库 PUBLIC：密钥/IP/邀请码/JWT/证书不进库；`website/` 不动；按行号实测；待决定项实时问；文档禁写「不做」→「暂时放置 + 重开条件」。
- 同步主仓 `reset --hard` → 写记忆 → 立刻 `memory: #nnnn` 提交；中途 reset 先 `stash -u`；日日志先 `tail` 再 `cat >>`。
- 跑 `--write` 脚本后 `git add -A`；反证先 `cp` 备份、结束 `cp` 回来。

## 测试与门禁
- 只校验代码不校验数据（形状/字段/映射/状态机/存在性进断言，数值/次数/位移不进）；改守点必反证；别赌 wall-clock；改 src 先 build；红时先读服务端日志。
- `make ci-static` 前置三次 `npm ci`；worktree 一律 `make deps-link`（`deps-guard` 已挂），否则 symlink 被清空。
- `make e2e-all` 不自建：先 `rm -rf server/dist && make server-build`；`:memory:` 塞不进 → 改文件库。
- 主仓 `audit-resource-refs` 读 dev 库误报，worktree 才是 CI 形态；合并前/同步后/合并后各跑 `ci-static`。工具链只信 Grep、`perl -pi -e`、`curl --noproxy '*'`。
- **node:sqlite `db.exec(sql, params)` 不绑定参数** → 带参 SQL 一律 `db.prepare(sql).run(...args)`。
- 只有 WS 入口的路别造 WS 夹具：抄 `e2e-soak` 进程内起 Nest + `app.get(Service)` 直调 + `dropAccount`。
- **加协议字段必须两端同批**：`e2e-protocol-slim` 逐字段比 `realtime.protocol.ts` ↔ `CombatChannel.ts`。
- 下线旧字段 = 建表 + `dropColumnIfExists` + DTO/仓储/缓存 + 客户端回落同批删；旧断言改反向守点。
- 管理端列表 `size` 上限 100（写 200 = 假红）；全量 `PAGE_SIZE=100` 按 `total` 翻页，守点 `audit-admin-list-size`。
- DTO 只写 `@ApiProperty` 不写 class-validator → whitelist 剥字段；必须走真 HTTP 管道才复现。
- 键盘三坑（#2038/#2041/#2043）：快捷键全失效查 `KeyboardFocusGuard`；打字时乱放查 `TextInputState`（`KEY_DOWN` 先 `isTextEditing()`）；光标偏下是 `DomInputOverlay`。守点 `test-keyboard-shortcut-guard`/`test-editbox-overlay`。
- 本机偏好共存（#2045）：`auto_bag_prefs:<roleId>` 的 `recycle` 段同存 `slots` 与 `range`，**写一侧必须 spread**；`EditBox.string` 回显在绑 `TEXT_CHANGED` 之前；守点 `test-auto-recycle-range`。

## 架构不变量（全量 → `topics/架构不变量.md`）
- 服务端权威：400 BizException · 乐观锁 409+20006 · 校验 40000 · 失败 `data` 恒 null · 客户端零决策。
- 区 = 上下文：玩家侧零 `zoneId`、取别区 404、管理端 `X-Zone-Id` 必填。守点 `audit-zone-scope`/`audit-admin-zone`/`audit-server-boundaries`/`audit-admin-ui`。
- 启动一行都不写：空表不是 bug、不回落出厂值、写侧 upsert；刷怪区 `nextRefreshAt` epoch 网格 + `randomSpawnCount`，`min = max` 合法、min/max 是数量不是等级。
- 配置快照（#1704）：`config-sync.sql` 跟 git 走；启动不读、导入只在管理端点；`.db` 永不入库；守点 `audit-config-snapshot`。
- 老库增量列 `ensureColumn` 追加表尾、新库按建表顺序（`canonicalColumns`）；**新增索引列必须同时改建表语句**。地图碰撞只认 tile 格子；跨进程指令落表 + 轮询。
- 成长线新建 `max(upgrade_order)+1` 进链，删行只删配置。称号主键 `id` + `maxId()+1` 不复用；战魂/军衔手填 `level`。
- 技能/状态：状态技能（分类 2）无系数无效果 → 保存强制 0；状态 `levels` 是直接倍率、相乘；越档取末档，「0 = 不限制」不许 coerce。守点 `test-skill-editor`。
- 冷却 = 配置秒数 × 1000，不乘 `speedRate`；`CAST_TOKENS_PER_SEC = 4`；`speedRate` 只表动画循环。守点 `test-skill-cooldown`。
- 挂机出手 = **每帧现算轮转**（#2049）：`ui/core/skill-rotation.ts`（主动在前、基础攻击最后）挑第一个「不在冷却且蓝够」；普攻不能绑快捷栏（#1743）。守点 `test-auto-battle-skill`。
- 配置行增删：id 段位 = 归属（技能 1000–8999 / 怪物 9000–9999；状态 2000–8999 / 9000–9999），规则只在 `common/constants/config-id.ts`；删除拒删并点名引用方；怪物硬直只认 `attackActionTime`。
- **特效两条 + 多端（#2117）**：`effect_id` 贴施法者、`target_effect_id` 贴目标/落点；本地与远端**都两条都播**（`play` + `playTargetAt`，共用 `spawn`）；落点走动作帧 `x/y`，单体优先本地目标节点、区域只能用 `x/y`（帧里 `t` 只是最近那只怪）；状态型技能也要 `recordAction`。守点 `test-other-player-target-effect`/`test-target-effect`。`action` 空串 = 整包，唯一入口 `AnimationHelper.loadFramesForEffect`。
- 基础攻击：`is_basic_attack=1` → `normalizeBasicAttack` 整份归一、同 `occupation` 唯一、升级拒 20034；管理端 `lockBasicAttack()` 压平。
- **玩家互殴（#2119）**：`allow_pk` 才生效（安全图永不可打）；`cast.pk` → `settleOnPlayer` 六道闸（非单体/打自己/不同房/已死/allow_pk/队友），伤害共用 `rollCastDamage`，落账 `applyMonsterHit` + `presence.markHp`。受击走 `monster-ai` 帧 `ph[]`，**`broadcast()` 遍历源必须并上 `pendingPlayerHits`**（空图才发得出帧）；`ph` 不按格裁。客户端：远端玩家挂 `CircleCollider2D`（读 `roleBody`，只做命中）、`getClickedPlayer` 与 `getClickedMonster` 同一套；**光圈判据与 `RolePointerInput` 按住判据都要认玩家**（否则点人无光圈 / 先迈一步）。守点 `test-player-pvp`、e2e `player-pvp`。
- **PVP 特效与 AOE（#2121）**：`action.t` 的语义是「目标标识」，反查必须走**唯一出口** `OtherPlayerManager.targetNodeOf`（先怪实例、再玩家账号），**朝向与目标特效共用**；单体打人时服务端 `recordAction` **必须带目标 `x/y`**（本地没对方节点时的唯一落点）。AOE 候选池 = 同房怪 + 同房玩家，**合并排序后只切一次 `AOE_MAX_TARGETS`**（各切各的 = 怪占满名额）；玩家侧门槛与单体同（allow_pk / 排除自己 / 队友 / `vitalsOf` 存活），`hits` 只装怪、玩家走 `ph`。
- **等级压制只看累计等级（#2123）**：四处 `suppressionOf` 攻击者侧一律 `role.totalLevel`（玩家目标 `targetRole.totalLevel` / 怪 `stats.level`），打低级 `gap<=0` 短路为 1。守点 `test-combat-suppression`（`calls.length !== 4` 会报「新路径要同步守点」）。
- 贵族（#1993）：`nobleTitles` 清单（达过即永久、不回收、去重升序）；特效/折扣只认最高档；授予读时现算。尺子 `nobleTierOf`/`nobleTiersAtOrBelow`，客户端 `nobleTitlesAt`。
- 转生（#1781）：门槛判当前等级；累计 = 当前 + 历次门槛和（进图/穿戴/商城/卷轴/经验差/等级榜用）；`attr_rate` 只乘等级曲线；`times` = max+1、只删最后一转。**客户端门槛一律走 `level-gate.ts` 的 `judgeLevelOf`**（#2047），文案也写「累计」（#2103）。
- 回城石（#1780）：表 `return_stones` + `GOOD_TYPE.return_stone`；目标必须安全图（409 `MAP_IN_USE`）、落点 = 复活点；服务端写 `mapAt`。新道具品类接五个出口（`itemTypeOf`/`itemLabelOf`/`bindOnDropOf`/`sellPriceOf`/`resolveMaxStack`）。
- 试炼塔（#2099）：31 层 `00101`–`00131` 全 `type='1'`、复活点 = 1 层；「按 1 层」相对口径 → `oneoff-set-tower-revive-wild.cjs` 现读 1 层再写其余 30 层。
- 登月阁（#2101）：10 层 `00201`–`00210` 全 `type='2'`，复活点/碰撞/刷怪框现读 1 层；怪 = 第 N 转守关首领每图 3 只；`MAP_ENTER_LIMITS.level.max = 700`。脚本 `oneoff-rebuild-moon-pavilion-10.cjs`。
- 仓库（#1410/#1830）：固定 28×11 = 308 格，不采信客户端形状；老档空数组铺满、界外物品搬空格；归一口 `normalizeWarehouseGrid`。守点 `test:e2e:warehouse`。
- 空帧两档阈值（#2095）：`isBlankFrame(w,h,maxArea)` 唯一判据，装备/角色 144px²、特效/称号/战魂 4px²；内观 / `item-parts.spriteContentBox` / 管理端 `FrameAnimation` 同口径。守点 `test-equip-blank-frame`。
- 全局输入监听的 `this` 只认箭头属性（#2093）：`input.on(type,cb,target)` 第三参是 this 绑定；全局 `TOUCH_START` 的 `event.target` 恒空 → 判命中用 `notePointerWindowId` + `hitTest`。守点 `test-context-menu`。
- 客户端配置落库顺序 = **快照 → 几何**（#2091）：几何先覆写会随 `rebuildItemIndex()` 旧对象被丢 → 「工作台调好、游戏里纹丝不动」；apply 在 `await Promise.all` 之后。守点 `test-config-apply-order`。
- 角色等级显示（#2097）：统一 `N转M级[累计T级]`，唯一格式串 `configs/texts.role_level_display` + 唯一出口 `ui/core/role-level-text.ts`；服务端社交/排行/帮会/队伍都带 `reborn` + 累计等级。守点 `test-role-level-display`。

## UI prefab 拼装（做法 → 技能 `olua-scene-ui`；细节 → `topics/客户端与UI细节.md`）
- **同步装载帧动画必须在入场景之后**（#2115，同 #588 的 Cocos 3.8.7 坑）：`addToGameLayer` 之后再 `play`，否则 `spriteFrame` 恒 null（站桩远端玩家整具身体空白）；异步装载天然安全。守点 `test-other-player-scene-order`。
- 静态件只在 prefab、生成器唯一来源（#1810）；新 prefab 登记 `prefab-catalog.cjs`，引用只走 `lib-parts.cjs`；守点 `audit-ui-prefab-only`/`audit-prefab-composition`/`audit-ui-library`。
- 挂进实例内部的 `TargetInfo.localID` 只有一段；编辑器回写易物化孤儿副本 → 判据 `audit-prefab-nesting`；改守点必反证序列化字段 ↔ TS `@property` 一一对应。
- HUD 样板 = BottomBar：子件烘 prefab、根 `@property(Node)` 集中引用、控制器只调 View 数据接口；文案断言读 `propertyOverrides`。
- **prefab 旧键名 = 绑定等于没绑**（#2113）：迁移残留键 TS 不认识 → 静默丢弃 → 该列停在设计态占位（排行榜名字恒「玩家名」）。判据：每个 `@property({type:Node})` 在 prefab 有同名键且指向不同节点；守点 `test-leaderboard-row-prefab`。

## 仓库与远端
- `git fetch origin` 会卡 → `git fetch https://github.com/WebCoderT/olua.git master` → `--ff-only`；URL fetch 不更新 `refs/remotes/*`。
- 推 GitHub 用 https（SSH 22 不通）；Gitee 用 `GIT_SSH_COMMAND="ssh -o BatchMode=yes -o ConnectTimeout=15" git push gitee`；`gh pr create --head WebCoderT:<branch>`。
- **`origin` push URL 曾被配成 Gitee → 2026-12-11 已修为 https GitHub**；filter-repo 会删 origin，重写完必须重建。
- 死分支判据 = PR `mergeCommit` 在不在 master 历史；清理本地 `-D` + GitHub `push --delete` + Gitee 三处。
- **历史重写（2026-12-11）**：pack 1.28GiB → 382MiB（clone 402MB/39s），HEAD tree 前后一致；备份 `~/olua-backup-20261211.bundle`。
- **filter-repo 三坑**：①不能删 `D` 事件（已删文件会复活，多出 127 个）；②`fc.type = b"A"` 崩；③lastmap 不能用 `git log --all --name-only`（漏 15 个），必须 `rev-list` + `diff-tree --diff-filter=AM`。
- **GitHub `--mirror` clone 大 3 倍**（`refs/pull/*`）；`size` 字段同因，只有官方 GC 能清，不影响 clone 下载量。
- **Gitee 超限 → 「清空仓库」破，不必删库**：钩子算库内对象总量；只清代码+关 Pages，star/fork/watch 全保留。

## 素材 / 部署 / admin
- 素材缺图看 DB icon 表 + `images.ts` + `audit-resource-refs`；`resources` 全量入库（`.meta` 保 UUID）；改名三处同批。**`test1`/`test3` 不是垃圾**（`TEST3` =「攻击2」段）。
- **图集压缩（#2109）**：`resources/**/*.png` 存 256 色调色板 PNG（`tRNS` 逐条目 alpha），唯一入口 `make optimize-resources`（`APPLY=1` 落盘、收益 <5% 保留原图）；尺寸 / plist 零改动，-74%。**量化不减显存**，降显存要降采样 + 重算 plist。
- **压缩触发 meta 重算（#2111）**：PNG 字节一变 Cocos 重算 `trim`（555 个 `.png.meta` + 2 个 prefab `ver`）；压缩前后 alpha 一致。
- `image-manifest.json` / `audio-manifest.json` 及 `.meta` 是生成物 → 已进 `.gitignore`。
- compose：admin:80 唯一入口 / game:8080 / server:3100 / realtime:3101；本机无 docker。`deploy.sh`：**`--game` 必须显式传 `client/build/web-desktop`**、**`--resources` 前置 `make image-manifest`**。
- **发版后不必硬刷新**：`/assets/` + `index.html` 全 `no-store`、`/src/` `no-cache`、`/resources/` 启发式缓存；构建没开 md5Cache → 入口包带 max-age 就是「页面新、代码旧」（#2105），`make audit-deploy` 第 12 段钉死。归档含全部 resources（只给 `--resources` 用）待优化。
- **`nginx-game.conf` 是单文件 bind-mount（挂 inode）**：`scp` 覆盖换 inode → 容器读旧文件且 `-t`/`reload` 都「成功」；只用 `ssh host "cat > 文件" < 本地` 或 `--force-recreate game`（#2107）。
- 缩略图尺寸只由组件 `size` 给：`GameIcon` img `max-w-none`、`GameFrame`/`FrameAnimation` 画布 = `size`；守点 `test-thumbnail-size`。
- admin token 唯一来源 `index.css @theme`，禁内置色族与裸色值；`Field` 是 `<label>`（放按钮 `preventDefault`）；`Input` 自带 `w-full`；状态弹窗 `xl`。
- 异步清单 `Layout` 预拉 + 模块缓存 + 版本号订阅；`gameData` 写完 `refreshGameData()`；档位按 `growthLevels`。
- 预览参考物读库当前值（`useRoleAlign()`，`audit-shared-data`）；动画 = `IconField` atlas + `atlasKeys` + `tileSize=72`；格子覆盖层先合并矩形；两端共用算法放 `common/constants/<域>.ts`。动画预览唯一入口 `FrameAnimation`；工作台参考物 = 技能 `action` 同名动作段。

## 口径与登记
- 数字以现算为准（e2e 按脚本、client 按 `make client-test`、表数按 `config-tables.cjs`）；守点 `audit-docs-toc` + `audit-count-claims`（新增客户端单测要 `--write` 同步套数）。
- 新 PR 登记、补装备等级档（#2025）、抽奖（#2027/#2051）逐字原文在 `topics/踩坑速查.md` 末尾；关键词：`.env.example` + `config-leak-allowlist.json` 的 `entries` + `EXPECTED_CONFIG_KEYS`、`run-e2e.cjs` 的 `WEIGHT`、`oneoff-seed-weapon-cloth-tiers.cjs`、`LOTTERY_ITEMS_PER_POOL_MAX`、物品清单整份替换 + `sort_order` 按下标落库 + `is_grand` 每池一条（多标 409 50166）。
