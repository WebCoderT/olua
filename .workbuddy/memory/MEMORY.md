# olua 长期记忆（索引）

> 只留「照做就对的判据 + 守点名字」。原文/细节 → `topics/踩坑速查.md`（末尾有压缩前原文备份）；域全量 → `topics/架构不变量.md`；登记 → `topics/登记清单.md`；年表 → `topics/进度年表.md`；做法 → `.workbuddy/skills/*`。

## 纪律
- **UI 全是 prefab（#1810）**：静态件只在 prefab、生成器唯一来源；代码只传数据/事件，禁动态建节点/改样式。守点 `audit-ui-prefab-only` + `ui-prefab-baseline.json`（豁免 `LIB_DRAWERS`/`DYNAMIC_CONTENT`）。动态遮罩 Graphics：配色烘 prefab、指令运行时画。
- issue → 分支 → PR（写「关联 #n」，不写 Closes）→ 门禁绿 → squash → 手动 `gh issue close`；gh 正文/评论一律 `--body-file`（`close` 不吃 → 先 `comment` 再 `close`）。
- 门禁 = `ci-static` + `e2e-all` + `client-test`；用户没说「你自己测试」只到 `make client-check`。e2e 前分支先 `merge --no-ff` 进本地 master，绿了才 PR。
- 主仓只停 master，改动在 `~/worktrees/olua-<issue>`；写完立刻 push，合并后同步 + 删分支/worktree；验证只在 worktree。多会话先 `git status` 认领、只 `git add <明确路径>`；worktree 补 `client/temp/declarations`。
- 仓库 PUBLIC：密钥/IP/邀请码/JWT/证书不进库；`website/` 默认不动。按行号实测；待决定项实时问；文档禁写「不做」→「暂时放置 + 重开条件」。
- 同步主仓 `reset --hard` → 写记忆 → 立刻 `memory: #nnnn` 提交；中途 reset 先 `stash -u`；日日志先 `tail` 再 `cat >>`。
- 跑 `--write` 脚本后 `git add -A`；反证先 `cp` 备份、结束 `cp` 回来（别 `checkout --`）；反证自带「改动真生效」断言；本地有未推 memory 提交 → 先 `git push <sha>:master` 再开 PR。

## 测试与门禁
- 只校验代码不校验数据（形状/字段/映射/状态机/存在性进断言，数值/次数/位移不进）；`waitFor` 验「确实发生」；改守点必反证；锁格式不锁数值 · 显示不写断言 · 别赌 wall-clock · 改 src 先 build · 红时先读服务端日志。
- `make ci-static` 前置三次 `npm ci`；`npm ci` 撞 symlink 会清空真目录 → worktree 一律 `make deps-link`，已挂 `deps-guard`。
- `make e2e-all` 不自建：先 `rm -rf server/dist && make server-build`；`:memory:` 塞不进 → 改文件库。
- `configs-sandbox.check` 条件在前；主仓 `audit-resource-refs` 读 dev 库误报，worktree 才是 CI 形态；合并前/同步后/合并后各跑 `ci-static`。工具链只信 Grep、`perl -pi -e`、`curl --noproxy '*'`。
- **node:sqlite `db.exec(sql, params)` 不绑定参数** → 带参 SQL 一律 `db.prepare(sql).run(...args)`。
- 只有 WS 入口的路别造 WS 夹具：抄 `e2e-soak` 进程内起 Nest + `app.get(Service)` 直调 + `dropAccount`。
- 下线旧字段 = 建表 + `dropColumnIfExists`（删前 Warn 行数）+ DTO/仓储/缓存 + 客户端回落同批删；旧断言改反向守点；PATCH 未知字段 200 → 断言「回执无此键」。
- 管理端列表 `size` 上限 100（写 200 = 假红），全量 `PAGE_SIZE=100` 按 `total` 翻页，守点 `audit-admin-list-size`。
- DTO 只写 `@ApiProperty` 不写 class-validator → whitelist 剥字段；必须走真 HTTP 管道才复现。
- 键盘/输入框三坑（#2038/#2041/#2043）：快捷键偶发全失效查 `KeyboardFocusGuard`；打字时快捷键乱放查 `TextInputState`（全局 `KEY_DOWN` 先 `isTextEditing()` 早退、焦点回收延一拍）；光标偏下是 `DomInputOverlay` 自算位置（样式行内 `!important`）。守点 `test-keyboard-shortcut-guard`/`test-editbox-overlay`。详见 `topics/客户端与UI细节.md`。
- 本机偏好同段共存（#2045）：`auto_bag_prefs:<roleId>` 的 `recycle` 段同存 `slots` 与 `range`，**写一侧必须 spread**；回显 `EditBox.string` 在绑 `TEXT_CHANGED` 之前；守点 `test-auto-recycle-range`。

## 架构不变量（全量 → `topics/架构不变量.md`）
- 服务端权威：BizException 400 · 乐观锁 409+20006 · 校验 40000 · 失败 `data` 恒 null · 客户端零决策零兜底。
- 区 = 上下文不是参数：玩家侧零 `zoneId`、取别区 404、管理端 `X-Zone-Id` 必填。守点 `audit-zone-scope`/`audit-admin-zone`/`audit-server-boundaries`/`audit-admin-ui`。
- 启动一行都不写：空表不是 bug、不回落出厂值、写侧 upsert；刷怪区 `nextRefreshAt` epoch 网格 + `randomSpawnCount`，`min = max` 合法、启动期不许改 `min`；min/max 是数量不是等级。
- 配置快照（#1704）：`server/data/config-sync.sql` 跟 git 走；启动不读、导入只在管理端点；`.db` 永不入库；守点 `audit-config-snapshot`；改快照用 `sync-config-sql-sections.cjs`（全量 export 会带 WIP）。
- 老库增量列 `ensureColumn` 追加表尾、新库按建表顺序；列序 `canonicalColumns` 固定。地图碰撞只认 tile 格子（索引可负）；跨进程指令落表 + 轮询。**新增索引列必须同时改建表语句**。
- 成长线新建 `max(upgrade_order)+1` 进链，删行只删配置。称号主键 `id` + `maxId()+1` 不复用；战魂/军衔手填 `level`。
- 技能/状态：状态技能（分类 2）无系数无效果 → 保存强制 0、校验跳过；状态 `levels` 是直接倍率、相乘；按等级表 index+1、空表 0、越档取末档，「0 = 不限制」不许 coerce。守点 `test-skill-editor`。
- 冷却 = 配置秒数：`skills.cooldowns` × 1000，不乘 `speedRate`；`CAST_TOKENS_PER_SEC = 4`；`speedRate` 只表动画循环。守点 `test-skill-cooldown`。
- 挂机出手 = **每帧现算轮转**（#2049）：候选 = 本职业视图 + 已学 + `can_auto`；`ui/core/skill-rotation.ts`（主动在前、**基础攻击最后**）+ 挑第一个「不在冷却且蓝够」；全不可用原地等。`findAutoSkill` 只剩 `setHangEnabled` 存在性校验。普攻**不能**绑快捷栏（#1743），靠 `can_auto` 参与挂机。守点 `test-auto-battle-skill`。
- 配置行增删：id 段位 = 归属（技能 1000–8999 / 怪物 9000–9999；状态 2000–8999 / 9000–9999），规则只在 `common/constants/config-id.ts`；删除拒删并点名引用方。动作锁只剩「跟随动画」：怪物硬直只认 `attackActionTime`。
- 特效：`effect_id` 贴施法者、`target_effect_id` 贴目标/落点、`0` = 不播；状态靠 `statuses.effect_id` 关联 `skill_effects`，删前连状态查（409 点名）；`action` 空串 = 整包，唯一入口 `AnimationHelper.loadFramesForEffect`。`cast_audio`：角色 `SkillManager.tryCast`、怪物 `playServerCast`（未配回落 `monster_attack`），判据 `audioPathProblem`。
- 基础攻击：`is_basic_attack=1` → `normalizeBasicAttack` 整份归一（`can_auto` 恒 1）、同 `occupation` 唯一、升级拒 20034；管理端 `lockBasicAttack()` 压平。
- 贵族（#1993）：`nobleTitles` 清单（达过每档永久拥有、升档不回收、去重升序），佩戴/激活放行清单内任意；特效/折扣只认最高档；授予读时现算不落库。两把尺 `nobleTierOf` / `nobleTiersAtOrBelow`，客户端 `nobleTitlesAt` 同口径。
- 转生（#1781）：门槛判当前等级；累计 = 当前 + 历次门槛和（只用于进图/穿戴/商城/卷轴/经验差/等级榜）；`attr_rate` 只乘等级曲线；`times` = max+1、严格递增、只删最后一转、有人停着拒删 50158。**客户端所有等级门槛走 `ui/core/level-gate.ts` 的 `judgeLevelOf`（= max(当前,累计)），比 `role.level` 就是转生后全锁**（#2047）；`role.totalLevel` 随 `roleUpdate` 帧与卷轴回执回填。守点 `test:e2e:rebirth` + `test-level-gate`。新增「比等级」界面先问累计还是当前，锁定文案也要写「累计」（#2103 抓到弹窗/世界地图两处漏网）。
- 回城石（#1780）：独立表 `return_stones` + `GOOD_TYPE.return_stone`；目标必须安全图（改类型 409 `MAP_IN_USE` 点名）、落点 = 复活点、战斗可用；服务端写 `mapAt`，客户端只调 `MapTransition.changeOnMap`。新道具品类接进五个出口（`itemTypeOf`/`itemLabelOf`/`bindOnDropOf`/`sellPriceOf`/`resolveMaxStack`）。
- 试炼塔（#2099）：31 层 `00101`–`00131` 全 `type='1'`、复活点统一 = 1 层 `(458.67,-739.38)`；「按 1 层」是相对口径 → `oneoff-set-tower-revive-wild.cjs` 现读 1 层再写其余 30 层，快照只换这 31 行走 `oneoff-sync-tower-revive-wild-snapshot.cjs`。
- 登月阁（#2101）：只 10 层 `00201`–`00210`，全 `type='2'`、复活点/碰撞(40 块)/刷怪框**现读 1 层**；怪 = 第 N 转守关首领（127/133/134/135/142/146/149/151/152/153）每图 3 只；进等级 = boss 等级 61…601，故 `MAP_ENTER_LIMITS.level.max` = 700；传送照试炼塔两扇，1 层上门与 10 层下门回 `00003`。脚本 `oneoff-rebuild-moon-pavilion-10.cjs`。
- 仓库（#1410/#1830）：服务端固定 28×11 = 308 格，**不采信客户端上报形状**；老档空数组读写铺满、界外物品搬空格不丢；归一口 `normalizeWarehouseGrid`，收权 `role-authority.reconcileWarehouse`。守点 `test:e2e:warehouse`。
- 装备外观空帧两档阈值（#2095）：`isBlankFrame(w,h,maxArea)` 唯一判据，装备/角色 144px²（含 8×8 占位块）、特效/称号/战魂 4px²；内观 / `item-parts.spriteContentBox` / 管理端 `FrameAnimation` 必须同口径。守点 `test-equip-blank-frame`。
- 全局输入监听的 `this` 只认箭头属性（#2093）：`input.on(type,cb,target)` 第三参是 **this 绑定**（哨兵 `{}` 只为 `off`）；全局 `TOUCH_START` 的 `event.target` 恒空 → 判命中只能 `notePointerWindowId` + `getLocation()` + `hitTest(point,getHitWindowId())`。守点 `test-context-menu`。
- 客户端配置落库顺序 = **快照 → 几何**（#2091）：`rebuildItemIndex()` 整表重建装备对象，几何（`equip_aligns`/`equip_in_aligns`/`equipmentAppearance`）先覆写会随旧对象被丢 → 「工作台调好、游戏里纹丝不动」；四路并行取数、apply 统一在 `await Promise.all` 之后。守点 `test-config-apply-order`。
- 角色等级显示（#2097）：全客户端统一 `N转M级[累计T级]`（0 转也写「0转」），唯一格式串 `configs/texts.role_level_display` + 唯一出口 `ui/core/role-level-text.ts` 的 `roleLevelText`；服务端社交/排行榜/帮会/队伍响应都带 `reborn` + 累计等级（排行榜 `level` 是累计、另给 `currentLevel`）。守点 `test-role-level-display`。经验条因 prefab 宽度暂未换。

## UI prefab 拼装（做法 → 技能 `olua-scene-ui`；全量 → `topics/客户端与UI细节.md`）
- 静态件只在 prefab、生成器唯一来源，代码只传数据/事件（#1810）；新 prefab 必须登记 `prefab-catalog.cjs`，引用只走 `lib-parts.cjs`，守点 `audit-ui-prefab-only`/`audit-prefab-composition`/`audit-ui-library`。
- 挂进实例内部的 `TargetInfo.localID` 只有一段；「实例套实例」才两段。编辑器回写易物化同 fileId 孤儿副本 → 判据 `audit-prefab-nesting`；改守点必反证序列化字段 ↔ TS `@property` 一一对应。
- HUD 样板 = BottomBar：子件烘 prefab、根 `@property(Node)` 集中引用、控制器只调 View 数据接口；文案断言读 `propertyOverrides`。

## 仓库与远端
- `git fetch origin` 会卡 → `git fetch https://github.com/WebCoderT/olua.git master`；判 `merge-base --is-ancestor HEAD FETCH_HEAD` → `--ff-only`；URL fetch 不更新 `refs/remotes/*`。
- 推 GitHub 用 https（SSH 22 不通）；Gitee 用 `GIT_SSH_COMMAND="ssh -o BatchMode=yes -o ConnectTimeout=15" git push gitee`；`gh pr create` 带 `--head WebCoderT:<branch>`。
- **`origin` 的 push URL 曾被配成 Gitee（fetch 是 GitHub）→ 2026-12-11 已修为 https GitHub**。filter-repo 会删掉 origin，重写完必须重建。
- 死分支判据 = PR `mergeCommit` 在不在 master 历史（不看 `--is-ancestor`）；清理本地 `-D` + GitHub `push --delete` + Gitee 三处。
- **历史重写（2026-12-11）**：pack **1.28GiB → 382MiB**（普通 clone 402MB/39s），HEAD tree **前后完全一致**。规则：`assets/resources/` 旧死路径全删；`config-sync.sql`/`openapi.json` 每文件只留最后修改版；`client/assets/resources/**` 每文件只留最后修改版。备份 `~/olua-backup-20261211.bundle`（1.2GB）。三个坑见下条。
- **filter-repo 三坑**：①`--commit-callback` **不能删 `D` 事件**（只删非最后 A/M 会让已删文件「复活」，本次多出 127 个文件）→ 判据 `fc.type != b"D"`；②`fc.type = b"A"` 直接崩（fast-import 只认 M/D）；③lastmap **不能**用 `git log --all --name-only`（漏 15 个文件），必须 `rev-list --reverse --no-merges --all` + `diff-tree -r --diff-filter=AM` 逐 commit（1980 个约 32s）。
- **GitHub `--mirror` clone 比普通 clone 大 3 倍**：`refs/pull/*` 拽着所有 PR 旧 head（62899 vs 48175 对象）。GitHub `size` 字段（1114MB）同因，只有官方 GC 能清，**不影响 clone 下载量**。
- **Gitee 1GB 硬限必拒**：重写后强推仍 `Repo size: 1510.789MB, exceeds quota 1024MB`（旧 master 仍可达 → 自带 GC 也降不下来）→ 只能删库重建或放弃。

## 素材 / 部署 / admin
- 素材缺图看 DB icon 表 + `images.ts` + `audit-resource-refs`；目录存在 ≠ 素材在位。`resources` 全量入库（`.meta` 保 UUID）；一致性靠 `git ls-files`；目录改名三处同批。**`test1`/`test3` 不是垃圾**：`TEST3` =「攻击2」段（36MB），别当调试帧剔掉。
- **图集压缩（#2109）**：`resources/**/*.png` 存 **256 色调色板 PNG**（`tRNS` 逐条目 alpha，渐变透明保留），唯一入口 `tools/optimize-resource-png.py` / `make optimize-resources`（默认演练、`APPLY=1` 落盘、收益不足 5% 保留原图、**内存 `BytesIO` 编码量体积 —— 工作区批量删临时文件会被安全策略杀进程**）；像素尺寸 / plist 零改动。实测 -74%（754→193MB），resources 895→334MB。**量化不减显存**：8192² RGBA 仍 256MB/张，降显存必须降采样 + 重算 plist；`map/` 是 77 张 JPG 不受益。新素材入库后再跑一次。
- **Cocos 吃得下调色板 PNG**（2026-12-11 实证：1168 张里 1038 张改，线上字节 sha 一致）。
- **压缩触发 meta 重算（#2111）**：PNG 字节一变 Cocos 就重新 import 并重算 `trim`（本次 555 个 `.png.meta`，另 2 个 prefab `ver` 4.0.24→1.1.50）。对照：`kept` 19 + `already-palette` 111 → meta 零改动，只有重编码的图变。旧值多是过期「不裁切」（`icon/37` 124×75→88×74，内容本就在 x36..123）；**压缩前后 alpha 通道完全一致**，只改节点包围盒不改内容。图集走 plist 不进显示；单图 55 张中位 2% / p95 11% / 最坏 29%。
- `image-manifest.json` / `audio-manifest.json` 及两者 `.meta` 是 `tools/gen-image-manifest.cjs` 生成物 → 已进 `.gitignore`（deploy 防呆要求先 `make`）。
- compose：admin:80 唯一入口 / game:8080 / server:3100 / realtime:3101；本机无 docker。发布 `deploy.sh`（archive→scp→解压→compose build）；**`--game` 必须显式传 `client/build/web-desktop`**（默认 `web-desktop-001` 不存在）、**`--resources` 前置 `make image-manifest`**。换库三步：停 server+realtime → 删 `olua.db-wal/-shm` → `compose run --rm --no-deps -v /tmp:/tmp --user root` 里 cp + `chown node:node`（ssh 是 ubuntu 非 root）。本地服务在跑时**不能 copyFile**，用 `sqlite3 "VACUUM INTO"` 取一致快照。
- 归档含全部 resources（只给 `--resources` 用）→ 每次全量白传，待优化。**发版后玩家不必硬刷新**：`/assets/` + `index.html` 全 `no-store`、`/src/` `no-cache`、`/resources/` 保持启发式缓存；构建没开 md5Cache → 入口包一旦带 max-age 就是「页面新、代码旧」（#2105），`make audit-deploy` 第 12 段钉死。
- **`deploy/nginx-game.conf` 是单文件 bind-mount（挂 inode 不挂路径）**：`scp` 覆盖会换 inode，容器仍读旧文件且 `nginx -t`/`reload` 都「成功」 → 只用 `ssh host "cat > 该文件" < 本地`（原地写）或 `docker compose up -d --no-deps --force-recreate game`（#2107）。
- 缩略图尺寸只由组件 `size` 给：`GameIcon` img `max-w-none`、`GameFrame`/`FrameAnimation` 画布 `maxWidth/maxHeight = size`；守点 `test-thumbnail-size`。
- admin token 唯一来源 `index.css @theme`，禁 Tailwind 内置色族与裸色值；异步字典订阅着读；`Field` 是 `<label>`（放按钮 `preventDefault`）；状态弹窗 `xl`；`Input` 自带 `w-full`。
- 异步清单 `Layout` 预拉 + 模块缓存 + 版本号订阅；`gameData` 写完 `refreshGameData()`；档位按 `growthLevels`。
- 预览参考物读库当前值：`useRoleAlign()`（`audit-shared-data` 守）；动画 = `IconField` atlas + `atlasKeys`（`.plist`+`.png`）+ `tileSize=72`；格子覆盖层先合并矩形（`cellsToRects`）；两端共用算法放 `common/constants/<域>.ts` 自包含，admin 直引。
- 动画预览唯一入口 `FrameAnimation`；跨页清单抽 `components/<域>-library.ts`；工作台参考物 = 技能 `action` 同名动作段（`stand`/`attack_near`/`attack_skill_1`/`attack_far`，表 `roleReferences.ts`）。

## 口径与登记
- 数字以现算为准（e2e 按脚本、client 按 `make client-test`、表数按 `config-tables.cjs`）；守点 `audit-docs-toc` + `audit-count-claims`；`--write` 只改认的写法 → 审绿 ≠ 全仓数字对。
- 新 PR 预判登记、批量补装备等级档（#2025）两条的逐字原文在 `topics/踩坑速查.md` 末尾备份里，关键词：`.env.example` + `config-leak-allowlist.json` 顶层 `entries` + `EXPECTED_CONFIG_KEYS` / `run-e2e.cjs` 的 `WEIGHT` / `oneoff-seed-weapon-cloth-tiers.cjs`（读现有 1 级行真实值 × 等级写死）。
- 抽奖（#2027/#2051）：独立表 `lottery_pools`/`lottery_items`，条目配**基础件 id**、结算按 `equipment_meta` 前后缀权重展开变体（不写 `_pNsM`）；单池上限 100（`LOTTERY_ITEMS_PER_POOL_MAX`）；**物品清单 = 整份替换，数组顺序即展示顺序**（`sort_order` 按下标落库）、`is_grand` 每池最多一条（多标 409 50166）、读取 `ORDER BY sort_order, weight DESC, good_id`，存量全 0 回落旧顺序。改完重导快照。
