# olua 长期记忆（索引）

> 只留「照做就对的判据 + 守点名字」。细节 → `topics/踩坑速查.md`（末尾有压缩前原文）、`topics/架构不变量.md`（全量）、`topics/客户端与UI细节.md`、`topics/登记清单.md`、`topics/进度年表.md`；做法 → `.workbuddy/skills/*`。

## 纪律
- **第一硬规则（用户口径 #2142）：TS 只允许写逻辑和数据，不允许参与 UI 样式更改绘制。** 常驻 UI 一律场景/prefab 静态节点（含 Loading，无例外）；TS 只写文本、切 `node.active`、播动画、绑事件，禁 `new Node`/`addComponent(UITransform|Graphics|Sprite|Label|Button|Layout|Mask)`/`setContentSize`/`setPosition`/`setAnchor`/`.color=`/`.fontSize=`/`fillColor`/`Graphics.*`/非 prefab `instantiate`。连续变化的绘制走 LIB_DRAWERS 组件载体，只调数据接口。守点 `audit-ui-prefab-only`。
- **UI 全是 prefab（#1810）**：静态件只在 prefab、生成器唯一来源；代码只传数据/事件。守点 `audit-ui-prefab-only`（豁免 `LIB_DRAWERS`/`DYNAMIC_CONTENT`）。
- issue → 分支 → PR（写「关联 #n」，不写 Closes）→ 门禁绿 → squash → 手动 `gh issue close`；gh 一律 `--body-file`。
- 门禁 = `ci-static` + `e2e-all` + `client-test`；用户没说「你自己测试」只到 `make client-check`（不代打包、不等 CI）。
- 主仓只停 master，改动在 `~/worktrees/olua-<issue>`；**Edit/Write 路径必须带该前缀**（先写主仓再 `cp` 会被沙箱拦）。worktree 必 `make deps-link` + 从主仓 `cp client/temp/declarations/*.d.ts`（只 `mkdir` 会让三套单测 TS2307）。
- 写完立刻 push；合并后主仓 `--ff-only` 快进 + 删分支/worktree（本地 + GitHub）+ 推双远端。多会话先 `git status`、只 `git add <明确路径>`。
- 仓库 PUBLIC：密钥/IP/邀请码/JWT/证书不进库；`website/` 不动；按行号实测；**待决定项实时问**；文档禁写「不做」→「暂时放置 + 重开条件」。
- 同步主仓 `reset --hard` → 写记忆 → 立刻 `memory: #nnnn` 提交；中途 reset 先 `stash -u`；日日志先 `tail` 再 `cat >>`。跑 `--write` 脚本后 `git add -A`；反证先 `cp` 备份、结束 `cp` 回来。

## 测试与门禁
- 只校验代码不校验数据（形状/字段/映射/状态机/存在性进断言，数值/次数/位移不进）；改守点必反证；别赌 wall-clock；改 src 先 `make server-build`；红时先读服务端日志。
- `make ci-static` 前置三次 `npm ci`；`make e2e-all` 不自建，先 `make server-build`；`:memory:` 塞不进 → 改文件库。
- 主仓 `audit-resource-refs` 读 dev 库误报（47 条 `fashions` 断链），worktree 才是 CI 形态；合并前/后各跑 `ci-static`。
- 工具链只信 Grep、`perl -pi -e`（BSD `sed -i ''` 异常）、`curl --noproxy '*'`。
- **node:sqlite `db.exec(sql, params)` 不绑定参数** → 带参 SQL 一律 `db.prepare(sql).run(...args)`。
- 只有 WS 入口的路别造 WS 夹具：抄 `e2e-soak` 进程内起 Nest + `app.get(Service)` 直调 + `dropAccount`。
- **加协议字段必须两端同批**（`e2e-protocol-slim` 逐字段比）。下线旧字段 = 建表 + `dropColumnIfExists` + DTO/仓储/缓存 + 客户端回落同批删，旧断言改反向守点。
- 管理端列表 `size` 上限 100、`PAGE_SIZE=100` 按 `total` 翻页（`audit-admin-list-size`）；DTO 只写 `@ApiProperty` → whitelist 剥字段，必须走真 HTTP 管道才复现。
- 键盘/本机偏好（#2038/#2041/#2043/#2045）：`KeyboardFocusGuard`/`TextInputState`/`DomInputOverlay`；`auto_bag_prefs.recycle` 写一侧必须 spread，`EditBox.string` 回显在绑 `TEXT_CHANGED` 前（`test-keyboard-shortcut-guard` 等三套）。
- **反证替换必须基于 `stripComments` 后的同一份文本**（拿去注释片段 replace 含注释原文 → 命中不到 → 「居然全绿」）。
- `audit-count-claims --write` 会改 `website/` 与 `.workbuddy/skills/`（扫描范围含它们）；count 类改动整批同步，分组行别写带反引号的拒绝码（会被当套件名）。

## 架构不变量（全量 → `topics/架构不变量.md`）
- 服务端权威：400 BizException · 乐观锁 409+20006 · 校验 40000 · 失败 `data` 恒 null · 客户端零决策。区 = 上下文：玩家侧零 `zoneId`、取别区 404、管理端 `X-Zone-Id` 必填（`audit-zone-scope`/`audit-admin-zone`/`audit-server-boundaries`）。
- 启动一行都不写：空表不是 bug、不回落出厂值、写侧 upsert；刷怪区 `nextRefreshAt` epoch 网格 + `randomSpawnCount`，`min = max` 合法、min/max 是数量不是等级。
- 配置快照（#1704）：`config-sync.sql` 跟 git 走；启动不读、导入只在管理端点；`.db` 永不入库（`audit-config-snapshot`）。老库增量列 `ensureColumn` 追加表尾；**新增索引列必须同时改建表语句**。地图碰撞只认 tile 格子；跨进程指令落表 + 轮询。
- 技能/状态：状态技能（分类 2）无系数无效果 → 保存强制 0；状态 `levels` 是直接倍率、相乘；越档取末档，「0 = 不限制」不许 coerce（`test-skill-editor`）。冷却 = 配置秒数 × 1000、不乘 `speedRate`；`CAST_TOKENS_PER_SEC = 4`（`test-skill-cooldown`）。
- 挂机出手 = **每帧现算轮转**（#2049）：`skill-rotation.ts` 主动在前、基础攻击最后，挑第一个「不在冷却且蓝够」。**基础攻击可绑快捷栏**（#2125 放开 #1743）：三处拦截（`SkillRow` 拖拽 / `changeShortcutKey` 早退 / `role-cache` 读档清 null）必须同批撤；轮转里的 `isBasicAttack` 是标注不是拒绝（`test-auto-battle-skill`/`test-basic-attack-shortcut`）。
- **死亡 = 暂停不是关闭（#2127）**：`AutoBattle.tick` 与 `SkillManager.tryCast` 都要 `isDead()` 闸（`dead` 拒绝不带 `remainMs` → 冷却恒就绪 → 每帧一发）；只 return、不替玩家关挂机。守点 `test-dead-no-cast`。
- **设键即时可用（#2129）**：注入式回调的注册必须在 `setContextProvider`（进图），只靠 `release()` 惰性注册时新号首设键是 `undefined?.()`；**图标不管交互**（`if (!icon) return` 不许挡事件注册）；设键后同批刷列表。守点 `test-shortcut-live-bind`。
- 配置行增删：id 段位 = 归属（技能 1000–8999 / 怪物 9000–9999；状态 2000–8999 / 9000–9999），规则只在 `common/constants/config-id.ts`；删除拒删并点名引用方；怪物硬直只认 `attackActionTime`。
- **特效两条（#2117）**：`effect_id` 贴施法者、`target_effect_id` 贴目标/落点，本地与远端**两条都播**；落点走动作帧 `x/y`（单体优先本地节点、区域只能用 `x/y`）；状态型也要 `recordAction`（`test-other-player-target-effect`）。`action` 空串 = 整包。
- 基础攻击：`is_basic_attack=1` → `normalizeBasicAttack` 整份归一、同 `occupation` 唯一、升级拒 20034；管理端 `lockBasicAttack()` 压平。
- **玩家互殴（#2119）**：`allow_pk` 才生效（安全图永不可打）；`cast.pk` → `settleOnPlayer` 六道闸（非单体/自己/不同房/已死/allow_pk/队友），共用 `rollCastDamage`，落账 `applyMonsterHit`+`markHp`。受击走 `monster-ai` 帧 `ph[]`，**`broadcast()` 遍历源必须并上 `pendingPlayerHits`**（空图才发得出帧）。远端玩家挂 `CircleCollider2D`（只做命中），`getClickedPlayer` 与点怪同套；光圈与 `RolePointerInput` 按住判据都认玩家（`test-player-pvp`）。
- **PVP 特效与 AOE（#2121）**：`action.t` = 「目标标识」，反查唯一出口 `OtherPlayerManager.targetNodeOf`（先怪后玩家），朝向与目标特效共用；单体打人时 `recordAction` **必须带目标 `x/y`**。AOE 候选池 = 同房怪+玩家，**合并排序后只切一次 `AOE_MAX_TARGETS`**；`hits` 只装怪、玩家走 `ph`。
- **选中 / 存活唯一出口（#2131）**：`ui/core/target-validity.ts` 的 `isSelectableTargetAlive`（怪 hp / 玩家 `isAliveNode`），`isTargetGone`/`AutoBattle`/光圈/信息面板四处同批走它 —— 只认 `getMonsterData` 会让点人选中一帧被清。人物面板等级走 `roleLevelText`、头像按性别（职业 `oc` 暂时放置）；互见帧带 `rb/lv/tl`；等级标签必须 `SHRINK`（CLAMP 裁 `[累计]`）。
- **两端外观键必须同口径（#2133）**：服务端增量判据是全字段（`ti/rk/ne/st`），客户端比较键漏字段 → 条目被判「没变」静默丢掉（别人放的金刚护体永远不出现，后进图的人反而看得到）。状态挂 / 清走 `RoleStatusService.onChanged` → `presence.invalidateAppearanceOfRole` → **广播那一拍**重读（`refreshAppearance`），别等 5s 懒刷新。守点 `test-remote-status-sync`。
- **等级压制只看累计等级（#2123）**：四处 `suppressionOf` 攻击者侧一律 `role.totalLevel`（玩家目标 `targetRole.totalLevel` / 怪 `stats.level`），打低级 `gap<=0` 短路为 1。守点 `test-combat-suppression`（`calls.length !== 4` 会报「新路径要同步守点」）。
- 转生（#1781）：门槛判当前等级；累计 = 当前+历次门槛和；`attr_rate` 只乘等级曲线；`times`=max+1、只删最后一转。客户端门槛走 `level-gate.ts:judgeLevelOf`（#2047），文案写「累计」（#2103）；等级显示 `N转M级[累计T级]` 出口 `role-level-text.ts`（`test-role-level-display`）。
- 回城石（#1780）：表 `return_stones` + `GOOD_TYPE.return_stone`；目标必须安全图（409 `MAP_IN_USE`）、落点 = 复活点、服务端写 `mapAt`。新道具品类接五个出口（`itemTypeOf`/`itemLabelOf`/`bindOnDropOf`/`sellPriceOf`/`resolveMaxStack`）。
- 仓库（#1410/#1830）：固定 28×11、不采信客户端形状（`normalizeWarehouseGrid`，`test:e2e:warehouse`）；空帧（#2095）唯一判据 `isBlankFrame`，装备/角色 144px²、其余 4px²（`test-equip-blank-frame`）。
- 全局输入（#2093）：`input.on` 第三参是 this 绑定、全局监听只认箭头属性；全局 `TOUCH_START` 的 `event.target` 恒空 → 用 `notePointerWindowId` + `hitTest`（`test-context-menu`）。
- 客户端配置落库顺序 = **快照 → 几何**（#2091，几何先写会被 `rebuildItemIndex()` 旧对象丢掉，`test-config-apply-order`）。
- 冷门项（贵族/试炼塔/登月阁/称号主键）→ topics。

## UI prefab 拼装（做法 → 技能 `olua-scene-ui`；细节 → `topics/客户端与UI细节.md`）
- **同步装载帧动画必须在入场景之后**（#2115）：`addToGameLayer` 之后再 `play`，否则 `spriteFrame` 恒 null（`test-other-player-scene-order`）。
- 静态件只在 prefab、生成器唯一来源；新 prefab 登记 `prefab-catalog.cjs`，引用只走 `lib-parts.cjs`（`audit-ui-prefab-only`/`audit-prefab-composition`/`audit-ui-library`）。
- 挂进实例内部的 `TargetInfo.localID` 只有一段；编辑器回写易物化孤儿副本 → `audit-prefab-nesting`；改守点必反证序列化字段 ↔ TS `@property` 一一对应。
- HUD 样板 = BottomBar：子件烘 prefab、根 `@property(Node)` 集中引用、控制器只调 View 数据接口；文案断言读 `propertyOverrides`。
- **prefab 旧键名 = 绑定等于没绑**（#2113）：迁移残留键 TS 不认识 → 静默丢弃 → 该列停在占位。判据：每个 `@property({type:Node})` 在 prefab 有同名键且指向不同节点（`test-leaderboard-row-prefab`）。

## 仓库与远端
- `git fetch origin` 卡 → `git fetch <URL> master` → `--ff-only`（URL fetch 不更新 `refs/remotes/*`）。
- 推 GitHub 用 https（SSH 22 不通）；Gitee 用 `GIT_SSH_COMMAND="ssh -o BatchMode=yes -o ConnectTimeout=15" git push gitee`；`gh pr create --head WebCoderT:<branch>`。
- `origin` push URL 曾误配 Gitee（2026-12-11 已修）；filter-repo 会删 origin，重写完必须重建。死分支判据 = PR `mergeCommit` 在不在 master 历史。
- 一次性历史事件 → `topics/进度年表.md`。

## 素材 / 部署 / admin
- 素材缺图看 DB icon 表 + `images.ts` + `audit-resource-refs`；`resources` 全量入库（`.meta` 保 UUID）；改名三处同批。**`test1`/`test3` 不是垃圾**（`TEST3` =「攻击2」段）。
- 图集压缩（#2109）：`make optimize-resources APPLY=1`（收益 <5% 保留）→ 256 色 -74%，**量化不减显存**；改 PNG 会重算 trim（#2111）→ alpha 一致；manifest/.meta gitignore。
- compose：admin:80 唯一入口 / game:8080 / server:3100 / realtime:3101；本机无 docker。`deploy.sh`：**`--game` 必须显式传 `client/build/web-desktop`**、**`--resources` 前置 `make image-manifest`**。
- 发版后不必硬刷新：`/assets/`+`index.html` no-store、`/src/` no-cache；没开 md5Cache → 入口包 max-age =「页面新、代码旧」（#2105，`audit-deploy` §12）。
- 网页外壳只由 `client/build-templates/web-desktop/` 控（#2135）：`index.ejs` 标题写 `<%= projectName %>`、启动遮罩 `#oluaBoot`（logo-256.png + olua，2.2s 淡出盖过引擎 2s splash）。引擎 splash 设置会被编辑器回写覆盖，别改 settings 文件。守点 `test-web-shell`。
- **设计稿 `design/olua-ui/` 全站 38 页**（01–39、22 空号，39 = 装备强化 #2137）：做法见技能 `olua-ui-design`。组件只在 ui.css、页面 style 仅定位；新增页同步 index SCREENS + §19 计数 + 技能页数。验证 `PW_DIR=/tmp/pw node <skill>/scripts/verify.mjs screens/x.html --state=... --wait 3000`（本机只缓存 chromium，需 `npm i playwright-core` 到 /tmp/pw）；溢出假报看入场动画、英文扫描抓 `NPC`。
- **`nginx-game.conf` 单文件 bind-mount（挂 inode）**：`scp` 覆盖换 inode → 容器读旧文件且 `-t`/`reload` 都「成功」；用 `ssh host "cat > 文件" < 本地` 或 `--force-recreate game`（#2107）。**`--game` rsync 后必须 `docker exec olua-game-1 nginx -s reload`**：`open_file_cache` 会缓存旧 fd，`up -d` 不动进程 → 线上仍旧内容（只 curl 200 不算，要验内容）。
- 缩略图尺寸只由组件 `size` 给：`GameIcon` img `max-w-none`、`GameFrame`/`FrameAnimation` 画布 = `size`（`test-thumbnail-size`）。
- admin：token 唯一来源 `index.css @theme`（禁内置色族/裸色值）；`Field` 是 `<label>`（按钮 `preventDefault`）；`Input` 自带 `w-full`；异步清单 `Layout` 预拉+缓存+版本订阅；`gameData` 写完 `refreshGameData()`。
- admin 预览：参考物读库当前值（`useRoleAlign()`，`audit-shared-data`）；动画唯一入口 `FrameAnimation`（atlas + `atlasKeys` + `tileSize=72`）；格子覆盖层先合并矩形；共用算法放 `common/constants/<域>.ts`。

## 口径与登记
- 数字以现算为准（e2e 按脚本、client 按 `make client-test`、表数按 `config-tables.cjs`）；守点 `audit-docs-toc`/`audit-count-claims`（新增单测要 `--write` 同步套数）。
- 新 PR 登记、补装备等级档（#2025）、抽奖（#2027/#2051）逐字原文与关键词见 `topics/踩坑速查.md` 末尾（`.env.example`、`config-leak-allowlist.json`、`run-e2e.cjs` 的 `WEIGHT`、`sort_order` 按下标落库等）。
