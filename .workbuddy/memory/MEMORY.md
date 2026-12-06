# olua 长期记忆（索引）

> 只留「照做就对的判据 + 守点名字」。**逐条原文/细节 → `topics/踩坑速查.md` 末尾「MEMORY.md 判据全量备份」章节**（#2013 压缩时迁入，一条未丢）；域全量 → `topics/架构不变量.md`；登记 → `topics/登记清单.md`；年表 → `topics/进度年表.md`；做法 → `.workbuddy/skills/*`。

## 纪律
- **UI 全是 prefab（#1810 硬规则）**：静态件只在 prefab、生成器唯一来源；代码只传数据/事件，禁动态建节点/改样式。守点 `audit-ui-prefab-only` + `ui-prefab-baseline.json`（两级豁免 `LIB_DRAWERS`/`DYNAMIC_CONTENT`）。动态遮罩 Graphics：配色烘 prefab、指令运行时画。
- issue → 分支 → PR（写「关联 #n」不写 Closes）→ 门禁绿 → squash → 手动 `gh issue close`；gh 正文/评论一律 `--body-file`（`issue close` 不吃 → 先 `comment` 再 `close`）。
- 门禁 = `ci-static` + `e2e-all` + `client-test`；用户没说「你自己测试」就只到 `make client-check`。e2e 要跑：分支先 `merge --no-ff` 进本地 master，绿了才 PR。
- 主仓只停 master，改动在 `~/worktrees/olua-<issue>`；写完立刻 push，合并后同步 + 删分支/worktree。验证只在 worktree。多会话：动笔前 `git status` 认领，只 `git add <明确路径>`；worktree 补 `client/temp/declarations`。
- 仓库 PUBLIC：密钥/IP/邀请码/JWT/证书不进库；`website/` 默认不动。现状 ≠ 正确：按行号实测；待决定项实时问；文档禁写「不做」，写「暂时放置 + 重开条件」。
- 同步主仓：`reset --hard` → 写记忆 → 立刻 `memory: #nnnn` 提交；中途 reset 先 `stash -u`；日日志先 `tail` 再 `cat >>`。
- 跑 `--write` 脚本后 `git add -A`。反证先 `cp` 备份、结束 `cp` 回来（别 `checkout --`）；反证自带「改动真生效」断言。本地 master 有未推 memory 提交 → 先 `git push <sha>:master` 再开 PR，补推后 `gh pr close/reopen`。

## 测试与门禁
- 只校验代码不校验数据：形状/字段/映射/状态机/存在性进断言，数值/次数/位移不进；`waitFor` 验「确实发生」。改守点必反证。锁格式不锁数值 · 显示不写断言 · 别赌 wall-clock · 改 src 先 build · 红时先读服务端日志。
- `make ci-static` 前置三次 `npm ci`；`npm ci` 撞 symlink 的 `node_modules` 会清空链接指向的真目录 → worktree 一律 `make deps-link`（主仓 `cp -al`），已挂 `deps-guard`。
- `make e2e-all` 不自建：先 `rm -rf server/dist && make server-build`；`:memory:` 塞不进 → 改文件库。
- `configs-sandbox.check` 条件在前；主仓 `audit-resource-refs` 读 dev 库误报，worktree 才是 CI 形态。合并前/同步 master 后/PR 合并后各跑 `make ci-static`。工具链：只信 Grep、`perl -pi -e`、`curl --noproxy '*'`。
- **node:sqlite `db.exec(sql, params)` 不绑定参数**（占位符变 NULL，DELETE/INSERT 静默失效）→ 带参 SQL 一律 `db.prepare(sql).run(...args)`。
- 只有 WS 入口的路别造 WS 夹具：抄 `e2e-soak` 进程内起 Nest + `app.get(Service)` 直调 + `dropAccount` 隔离。
- 下线旧字段 = 建表 + `dropColumnIfExists`（删前 Warn 行数）+ DTO/仓储/缓存 + 客户端回落同批删；旧断言改反向守点；PATCH 未知字段 200 → 断言「回执无此键」。
- 管理端列表 `size` 上限 100（写 200 = 假红），全量 `PAGE_SIZE=100` 按 `total` 翻页，守点 `audit-admin-list-size`。
- DTO 只写 `@ApiProperty` 不写 class-validator → whitelist 剥字段；`validate()` 复现不出来，必须走真 HTTP 管道。
- 键盘快捷键偶发「全失效、刷新才好」先查键态（#2038）：引擎键盘绑 `#GameCanvas`（EditBox 抢焦点 = 断流），`Alt/Ctrl/WASD` 靠 `KEY_UP` 归位（丢一次就永久「按着」）。统一 `ui/utils/input/KeyboardFocusGuard`（失焦清态 + focusout 还焦点）+ Alt 超窗自愈（`configs/input.altStaleMs`）+ 底栏 Alt 让路只对 Z；解锁态随等级刷。守点 `test-keyboard-shortcut-guard`。
- 反向症状「输入框打字时快捷键全活、字打不进」（#2041）先查编辑态闸门：`ui/utils/input/TextInputState` 按 EditBox **实例**跟踪（BEGAN/ENDED + 销毁兜底 + activeElement 兜底），登记点只有 `UiHelper.createInputBox` 与 `InputField.onLoad`；六个全局 `KEY_DOWN` 消费方（技能槽/底栏/Game.onEscKeyDown/WASD/NPC 回车/修饰键）一律先 `isTextEditing()` 早退。焦点回收必须**延一拍 + 输入中绝不抢**（点输入框时 canvas 先失焦，同步 `canvas.focus()` = 抢掉 DOM input 焦点）。
- 输入框光标偏到框下方（#2043）：引擎 `_updateMatrix`（世界矩阵 × 相机 RT × 视口 / dpr）在「UILayer 跟主角搬 + 相机跟随」下算不准 → `ui/utils/input/DomInputOverlay` 自己算（`worldToScreen` 两角 + canvas 的 CSS/像素尺寸，不碰 dpr），几何样式一律行内 `!important`（压过引擎普通行内样式）、`position: fixed`、`line-height = 高度`，**`display` 不要覆盖**（结束编辑靠引擎隐藏）。纯换算在 `text-input-rect.ts`，守点 `test-editbox-overlay`。
- 客户端本机偏好同段共存（#2045 一键回收区间回显）：`auto_bag_prefs:<roleId>` 的 `recycle` 段同时存 `slots`（部位勾选）与 `range`（等级区间），**写一侧必须 spread 保留另一侧** —— 整块 `recycle: { slots }` 会抹掉对侧，只在「先写 A 再写 B」的时序下丢。回显写 `EditBox.string` 放在绑 `TEXT_CHANGED` 之前（setter 不派发事件，别依赖）；只存合法值。守点 `test-auto-recycle-range`（真编译偏好模块 + 整块替换真反证）。

## 架构不变量（全量 → `topics/架构不变量.md`）
- 服务端权威：BizException 400 · 乐观锁 409+20006 · 校验 40000 · 失败 `data` 恒 null · 客户端零决策零兜底（移动是刻意例外）。
- 区 = 上下文不是参数：玩家侧零 `zoneId`、取别区 404、管理端 `X-Zone-Id` 必填。守点 `audit-zone-scope`/`audit-admin-zone`/`audit-server-boundaries`/`audit-admin-ui`。
- 启动一行都不写：空表不是 bug、不回落出厂值、写侧 upsert；刷怪区 `nextRefreshAt` epoch 网格 + `randomSpawnCount`，`min = max` 合法、启动期不许改 `min`；min/max 是刷怪数量不是等级。
- 配置快照（#1704）：`server/data/config-sync.sql` 跟 git 走；启动不读、导入只在管理端点；`.db` 永不入库；守点 `audit-config-snapshot`。改快照用 `sync-config-sql-sections.cjs`（从 `1c10dc73^` 恢复，全量 export 会带 WIP）。
- 老库增量列 `ensureColumn` 追加表尾、新库按建表顺序；列序 `canonicalColumns` 固定。地图碰撞只认 tile 格子（索引可负）；跨进程指令落表 + 轮询。**新增索引列必须同时改建表语句**。
- 成长线新建 `max(upgrade_order)+1` 进链，删行只删配置。称号无等级号：主键 `id` + `maxId()+1`、不复用，战魂/军衔手填 `level`。
- 技能/状态：状态技能（分类 2）无系数无效果 → 保存强制 0、校验跳过；状态 `levels` 是直接倍率、相乘、无百分比；按等级表 index+1、空表 0、越档取末档，「0 = 不限制」不许 coerce。守点 `test-skill-editor`。
- 冷却 = 配置秒数：`skills.cooldowns` × 1000 即闸门，不乘 `speedRate`；`CAST_TOKENS_PER_SEC = 4`；`speedRate` 只表动画每秒循环数。守点 `test-skill-cooldown`。
- 挂机出手 = **每帧现算轮转**，不是「认死第一个」（#2049）：候选 = 本职业视图 + 已学 + `can_auto`；`ui/core/skill-rotation.ts` 排序（主动技能在前、**基础攻击最后**当填充）+ 挑第一个「不在冷却且蓝够」的；全不可用挂机原地等（保留目标）。`findAutoSkill` 只剩 `setHangEnabled` 的存在性校验。普攻**不能**绑快捷栏（#1743），参与挂机只靠 `can_auto`。守点 `test-auto-battle-skill`。
- 配置行增删：id 段位 = 归属（技能 1000–8999 / 怪物 9000–9999；状态 2000–8999 / 9000–9999），规则只在 `common/constants/config-id.ts`；删除拒删并点名引用方。动作锁只剩「跟随动画」：怪物硬直只认 `attackActionTime`。
- 特效：`effect_id` 贴施法者、`target_effect_id` 贴目标/落点、`0` = 不播；状态靠 `statuses.effect_id` 关联 `skill_effects`，删前连状态查（409 点名）；`action` 空串 = 整包，唯一入口 `AnimationHelper.loadFramesForEffect`。释放音效 `cast_audio`：角色 `SkillManager.tryCast`、怪物 `playServerCast`（未配回落 `monster_attack`），判据 `audioPathProblem`。
- 基础攻击：`is_basic_attack=1` → `normalizeBasicAttack` 整份归一（`can_auto` 恒 1）、同 `occupation` 唯一、升级拒 20034；管理端 `lockBasicAttack()` 压平。
- 贵族授予（#1993）：称号 = `nobleTitles` 清单（达过每档永久拥有、升档不回收、去重升序），佩戴/激活放行清单内任意；特效/折扣只认最高档；授予读时现算不落库。两把尺 `nobleTierOf`（最高档）/ `nobleTiersAtOrBelow`（全部达标档），客户端 `nobleTitlesAt` 同口径。
- 转生（#1781）：门槛判当前等级，累计等级 = 当前 + 历次门槛和（只用于进图/穿戴/商城/卷轴/经验差/等级榜）；`attr_rate` 只乘等级曲线；`times` = max+1、严格递增、只删最后一转、有人停着拒删 50158；真相在 `data.rebirths`。**客户端所有等级门槛必须走 `ui/core/level-gate.ts` 的 `judgeLevelOf`（= max(当前, 累计)），比 `role.level` 就是「转生后一卷都用不了 / 穿不上 / 进不去 / N 级解锁」**（#2047）；`role.totalLevel` 随 `roleUpdate` 帧与卷轴回执回填（否则击杀升级后停在上次读档）。守点 `test:e2e:rebirth` + `test-level-gate`。
- 回城石（#1780）：独立表 `return_stones` + `GOOD_TYPE.return_stone`；目标必须安全图（改类型 409 `MAP_IN_USE` 点名）、落点=复活点、战斗可用；服务端写 `mapAt`，客户端只调 `MapTransition.changeOnMap`。新增道具品类接进五个出口（`itemTypeOf`/`itemLabelOf`/`bindOnDropOf`/`sellPriceOf`/`resolveMaxStack`）。
- 仓库（#1410/#1830）：服务端固定 28×11 = 308 格，**不采信客户端上报形状**（背包相反）；老档空数组读写铺满、界外物品搬空格不丢；归一口 `normalizeWarehouseGrid`，收权 `role-authority.reconcileWarehouse`。守点 `test:e2e:warehouse`。

## UI prefab 拼装（做法 → 技能 `olua-scene-ui`）
- 分层/域登记 `prefab-catalog.cjs`（base/part/feature + 9 域）；新 prefab 不登记 `audit-prefab-composition` 红。判据：除根与纯布局容器每个节点必须是实例或 `mountedChildren`；运行期自绘进 `DRAWN` 白名单。基线只降不升。
- 引用只走 `lib-parts.cjs`（`addScrim`/`addPanel`/`addDivider`/`addGlassPanel`/`addScrollArea`/`addRoundPlate`/`addCircle`/`addSpriteSlot`/`addSpriteButton`/`addInputField`/`mountInScrollArea`），19 枚被 `audit-ui-library` 守引用。
- **挂进实例内部（`into`）的 `TargetInfo.localID` 一段**（内部节点 fileId），不是「根+内部」两段 → 两段挂载静默跳过。守点 `test-social-guild-prefabs`。只有「实例套实例」才多段。
- `b.layout({type:"horizontal"})` 的 `_horizontalDirection` 必须 0；网格 `GRID=3`。实例 `_name` 由 `appendPrefabInstance` 自动补 override。
- 跨 prefab 组件引用：统一 `@property({type:Node}) xxxNode` + `get xxx()`，不能用组件类型直接指实例内部；嵌套 override 两段 localID = `[实例 fileId, 嵌套 compPrefab fileId]`，文字在 TextLabel 的 cc.Label 组件上；改守点必反证序列化字段 ↔ TS `@property` 一一对应。
- 单测读实例 `expandInstances(flattenText(...))`；`b.text` 是 TextLabel 实例，文字断言认 `PrefabInfo.asset`。`gen-role-info-prefab.cjs` 跑不通 → 改运行时挂载别硬修生成器。`Node` 子类 `on(TOUCH_*)` 先 `addComponent(UITransform)` 再 `blockClickThrough`。
- HUD 样板 = BottomBar：子件烘进 prefab，根 `@property(Node)` 集中引用，控制器只调 View 数据接口；hud 文案断言读 `propertyOverrides`。编辑器回写清 `_name`：DFS 树形对位（结构指纹全等才拷名）+ orphan 补。换按钮文案 `ToneButton.setText`。编辑器改嵌套实例内部节点还会**物化一份同 fileId 的孤儿副本**（不在任何 `_children` 里）+ 把挂载节点 `_parent` 改指副本 → 删副本、`_parent` 指回宿主实例、按旧版 DFS 补 `_name`；判据 `audit-prefab-nesting` + `test-lottery-dialog-prefabs`（#2047 口径）。

## 仓库与远端
- `git fetch origin` 会卡 → `git fetch https://github.com/WebCoderT/olua.git master`；判 `merge-base --is-ancestor HEAD FETCH_HEAD`，能快进 `--ff-only`；URL fetch 不更新 `refs/remotes/*`。
- 推 GitHub 用 https（SSH 22 不通）；Gitee 用 `GIT_SSH_COMMAND="ssh -o BatchMode=yes -o ConnectTimeout=15" git push gitee`；`gh pr create` 带 `--head WebCoderT:<branch>`。
- 死分支判据 = PR `mergeCommit` 在不在 master 历史（不看 `--is-ancestor`）；清理本地 `-D` + GitHub `push --delete` + Gitee 三处。

## 素材 / 部署 / admin
- 素材缺图看 DB icon 表 + `images.ts` + `audit-resource-refs`；目录存在 ≠ 素材在位。`resources` 全量入库（`.meta` 保 UUID）；Gitee 单仓 1GB 限；一致性靠 `git ls-files`；目录改名三处同批。
- compose：admin:80 唯一入口 / game:8080 / server:3100 / realtime:3101；本机无 docker。
- 缩略图尺寸只由组件 `size` 给：`GameIcon` img `max-w-none`、`GameFrame`/`FrameAnimation` 画布 `maxWidth/maxHeight = size`；守点 `test-thumbnail-size`。
- admin token 唯一来源 `index.css @theme`，禁 Tailwind 内置色族与裸色值；异步字典订阅着读；`Field` 是 `<label>`（放按钮 `preventDefault`）；状态弹窗 `xl`；`Input` 自带 `w-full`。
- 异步清单 `Layout` 预拉 + 模块缓存 + 版本号订阅；`gameData` 写完 `refreshGameData()`；档位按 `growthLevels`。
- 预览参考物读库当前值：`useRoleAlign()`（`audit-shared-data` 守）；动画 = `IconField` atlas + `atlasKeys`（`.plist`+`.png`）+ `tileSize=72`；格子覆盖层先合并矩形（`cellsToRects`）；两端共用算法放 `common/constants/<域>.ts` 自包含，admin 直引。
- 动画预览唯一入口 `FrameAnimation`；跨页清单抽 `components/<域>-library.ts`；工作台参考物 = 技能 `action` 同名动作段（`stand`/`attack_near`/`attack_skill_1`/`attack_far`，表 `roleReferences.ts`）。

## 口径与登记
- 数字以现算为准（e2e 按脚本、client 按 `make client-test`、表数按 `config-tables.cjs`）；守点 `audit-docs-toc` + `audit-count-claims`；`--write` 只改认的写法 → 审绿 ≠ 全仓数字对。
- 新 PR 预判登记：`.env.example` + `config-leak-allowlist.json` 顶层 `entries` + `EXPECTED_CONFIG_KEYS`；新 `test-*.ts` 被 `make admin-test` 收编；新 e2e 补 `run-e2e.cjs` 的 `WEIGHT`；新审计脚本被 `tools/audit-*.cjs` 收编。
- 批量补装备等级档（#2025）：读**现有 1 级行真实值 × 等级写死**，不按 `equipment_meta` 倍率二次 round（变体已 round 过，再乘会差 1）；基础件 + 15 变体同批补，id 5 位补零把等级写进 id；只加配置不接掉落表。worktree 没有 `olua.db` → 脚本 `--db` 指主仓库、`--out` 指回 worktree 导快照；写完 config_version +1 + `config-export.cjs --check` 验一致。脚本 `oneoff-seed-weapon-cloth-tiers.cjs`。
- 抽奖接入（#2027）：抽奖是独立系统 `lottery_pools`/`lottery_items`（与 `drop_tables` 无关），条目配**基础件 id**、结算时按 `equipment_meta` 前后缀权重展开变体（不写 `_pNsM`）；单池上限 100（`LOTTERY_ITEMS_PER_POOL_MAX`），池满后要加新东西必须先删旧；写池用幂等脚本只插不存在 `(pool_id,good_id)` + 写前断言池名/物品存在/条数上限。改完重导快照（此前快照只有池 1，落后过）。
