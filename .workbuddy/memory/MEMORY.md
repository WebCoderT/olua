# olua 长期记忆（索引）

> 只留「照做就对的判据 + 守点名字」。细节 / 原因 / 代码行 → `topics/架构不变量.md`、`topics/踩坑速查.md`、`topics/登记清单.md`、`topics/进度年表.md`；做法 → `.workbuddy/skills/*`。

## 纪律
- **UI 全是 prefab（#1810 用户硬规则）**：静态件（节点 / 位置 / 尺寸 / 颜色 / 字号 / 底）只在 prefab，生成器是唯一来源；代码只给 prefab 传数据（`label.string` / `node.active` / `setRatio` 这类数据接口）与事件，禁止 `UiHelper.create*` / `new Node` / `addComponent(Graphics)` / `setContentSize` / `setPosition` / 颜色字号覆写。守点 `tools/audit-ui-prefab-only.cjs` + `client/tools/lib/ui-prefab-baseline.json`（ratchet，只降不升，新文件零容忍，`LIB_DRAWERS` 是绘制组件自身的豁免）。
- issue → 分支 → PR（写「关联 #n」不写 Closes）→ 门禁绿 → squash → 手动 `gh issue close`；gh 正文/评论一律 `--body-file`（`issue close` 不吃 → 先 `comment` 再 `close`）。
- 门禁 = `ci-static` + `e2e-all` + `client-test`；用户没说「你自己测试」就只到 `make client-check`。要跑 e2e：分支先 `merge --no-ff` 进本地 master，绿了才 PR。
- 主仓只停 master，改动在 `~/worktrees/olua-<issue>`；写完立刻 push，合并后同步 + 删分支/worktree。验证只在 worktree（并行会话会 reset 主仓）。多会话：动笔前 `git status` 认领，只 `git add <明确路径>`；worktree 补 `client/temp/declarations`。
- 仓库 PUBLIC：密钥 / IP / 邀请码 / JWT / 证书不进库；`website/` 默认不动。
- 现状 ≠ 正确：按行号实测 `server/src` + `admin/src`；待决定项实时问；文档禁写「不做」，写「暂时放置 + 重开条件」。
- 同步主仓：`reset --hard` → 写记忆 → 立刻 `memory: #nnnn` 提交；中途 reset 先 `stash -u`；日日志先 `tail` 再 `cat >>`。
- 跑 `--write` 脚本后 `git add -A`。反证先 `cp` 备份、结束 `cp` 回来（别 `checkout -- <file>`）；伪造「旧实例」连 `instance` 克隆；反证自带「改动真生效」断言。
- 本地 master 有未推 memory 提交 → 先 `git push <sha>:master` 再开 PR；补推后 `gh pr close/reopen`。

## 测试与门禁（→ `topics/登记清单.md`、`skills/olua-code-quality`）
- 只校验代码不校验数据：形状/字段名/映射/状态机/存在性进断言，数值/次数/位移不进；`waitFor` 验「确实发生」。
- 源码断言切方法体按大括号配对（顶格函数组件用 `topLevelFunction()`）；改守点必须反证。锁格式不锁数值 · 显示效果不写断言 · 别赌 wall-clock · 改 src 先 build · 红时先读服务端日志。
- `make ci-static` 前置是 `$(INSTALL)`（默认三次 `npm ci`）。`npm ci` 撞 symlink 的 `node_modules` 会清空链接指向的真目录 → worktree 共享依赖一律 `make deps-link`（主仓 `cp -al` 硬链接），`install`/`install-ci`/`server-install-ci` 已挂 `deps-guard`（#1785）。
- `make e2e-all` 不自建：先 `rm -rf server/dist && make server-build`；e2e 自带配置（`test/lib/config-fixtures.cjs`），`:memory:` 塞不进 → 改文件库。
- `configs-sandbox.check` 条件在前（写反 = 假绿）；主仓 `audit-resource-refs` 读 dev 库会误报，worktree 无库才是 CI 形态。
- 合并前 / 同步 master 后 / PR 合并后各跑 `make ci-static`；反证可打 `dist/`，完了重新 build。工具链：只信 Grep 工具、`perl -pi -e`、`curl --noproxy '*'`。
- 只有 WS 入口的路别造 WS 夹具：抄 `e2e-soak` 进程内起 Nest + `app.get(Service)` 直调 + `dropAccount` 隔离；验启动期迁移在同进程 `app.close()` + 重建。
- 下线旧字段 = 建表 + `dropColumnIfExists`（删前 Warn 行数）+ DTO/仓储/缓存 + 客户端回落 同批删；旧断言改反向守点；PATCH 未知字段是 200 → 断言「回执里没这个键」。
- 管理端列表 `size` 上限 100（写 200 = 整页 400 假红）；全量用 `PAGE_SIZE=100` + 按 `total` 翻页；守点 `audit-admin-list-size`。
- DTO 只写 `@ApiProperty` 不写 class-validator → whitelist 剥字段（#1783：`goodId` 变空串）；`validate()` 复现不出来，必须走真 HTTP 管道。

## 架构不变量（全量 → `topics/架构不变量.md`）
- 服务端权威：BizException 400 · 乐观锁 409+20006 · 校验 40000 · 失败 `data` 恒 null · 客户端零决策零兜底（移动是刻意例外）。
- 区 = 上下文不是参数：玩家侧零 `zoneId`、取别区对象 404、管理端 `X-Zone-Id` 必填。守点 `audit-zone-scope`/`audit-admin-zone`/`audit-server-boundaries`/`audit-admin-ui`。
- 启动一行都不写：空表不是 bug、不回落出厂值、写侧 upsert；刷怪区 `nextRefreshAt` epoch 网格 + `randomSpawnCount`，`min = max` 合法、启动期不许改 `min`。
- 配置快照（#1704）：`server/data/config-sync.sql` 跟 git 走；启动不读、导入只在管理端点；流程 `pull`→导入→改→导出→提交；`.db` 永不入库；守点 `audit-config-snapshot`。
- 老库增量列 `ensureColumn` 追加表尾、新库按建表顺序 → 比快照比内容；列序 `canonicalColumns` 固定。地图碰撞只认 tile 格子（索引可负）；跨进程指令落表 + 轮询。**新增索引列必须同时改建表语句**（只改建迁移 = 新库起一次服就 no such column）。
- 成长线新建 `max(upgrade_order)+1` 进链（#1643），删行只删配置。称号无等级号（#1727）：主键 `id` + `maxId()+1`、不复用，战魂/军衔仍手填 `level`；行身份 `growthChainKeys()`+`GrowthTarget.key`+`growthStepOf()`。
- 技能/状态数值：状态技能（分类 2）无系数无效果（#1680/#1691）→ 保存强制 0、校验跳过；状态 `levels` 是直接倍率、相乘、无百分比（#1713）；按等级表同口径（index+1、空表 0、越档取末档），「0 = 不限制」不许 coerce。守点 `tools/test-skill-editor.ts`。
- 冷却 = 配置秒数（#1769）：`skills.cooldowns` × 1000 即闸门，不乘 `speedRate`；`CAST_TOKENS_PER_SEC = 4`；`speedRate` 只表示动画每秒循环几次。守点 `tools/test-skill-cooldown.ts`。
- 配置行增删（#1696）：id 段位 = 归属（技能 1000–8999 / 怪物 9000–9999；状态 2000–8999 / 9000–9999），规则只在 `common/constants/config-id.ts`；删除拒删并点名引用方。动作锁只剩「跟随动画」（#1749）：怪物硬直只认 `attackActionTime`。
- 特效：`skills.effect_id` 贴施法者、`target_effect_id` 贴目标/落点、`0` = 不播，自身/怪物技能配非 0 → 400，基础攻击两列不清；状态靠 `statuses.effect_id` 关联 `skill_effects`（#1685），删前连状态一起查（409 点名）；`action` 空串 = 整包，唯一入口 `AnimationHelper.loadFramesForEffect`。
- 释放音效 `skills.cast_audio`（#1767）：角色 `SkillManager.tryCast`、怪物 `MonsterManager.playServerCast`（未配回落 `monster_attack`）；`normalizeBasicAttack` 不清这列；判据 `audioPathProblem`。
- 基础攻击（#1743/#1748/#1753/#1755）：`is_basic_attack=1` → `normalizeBasicAttack` 整份归一（`can_auto` 恒 1）；同 `occupation` 唯一、升级拒 20034；管理端 `lockBasicAttack()` 压平。
- 转生（#1781）：门槛判**当前等级**，**累计等级** = 当前 + 历次门槛和（只用于进图/穿戴/商城/卷轴区间/击杀经验差/等级榜）；`rebirths.attr_rate` 只乘等级曲线。`times` 由 `max+1` 分配、门槛严格递增、只能删最后一转、有人停着拒删 50158；真相在 `data.rebirths`（`roles.reborn` 只是索引）。纯口径 `utils/rebirth.util.ts`。守点 `test:e2e:rebirth`。
- 回城石（#1780）：独立表 `return_stones` + `GOOD_TYPE.return_stone`；目标必须安全图（改图类型反向 409 `MAP_IN_USE` 点名）、落点 = 复活点、战斗可用；服务端写 `mapAt`，客户端只调 `MapTransition.changeOnMap`；拒绝 20032/20033/20035 不扣。新增道具品类必须接进五个出口（`itemTypeOf`/`itemLabelOf`/`bindOnDropOf`/`sellPriceOf`/`resolveMaxStack`）。

## UI prefab 拼装（→ `docs/11-客户端.md` §十四）
- 分层与域登记 `client/tools/lib/prefab-catalog.cjs`（base / part / feature + 9 个域）；新 prefab 不登记 `audit-prefab-composition` 直接红。
- 判据：除根与纯布局容器（只 `UITransform`/`Layout`/`Mask`/`ScrollView`——视口只裁剪/搬 `_content` 不画像素），每个节点必须是实例或 `mountedChildren` 挂载；运行期自绘进 `DRAWN` 白名单写理由（外壳 Title/Eyebrow/CloseButton 也在内：`shellOverrides` 按 `Title|cc.Label` 三段 localID 打 override，改实例会断链）。基线 `prefab-composition-baseline.json` **只降不升**，`--write` 拒绝调高；#1795 收尾批已把 82 份全清零（0 内联）。
- 引用只走 `client/tools/lib/lib-parts.cjs`（`addScrim`/`addPanel`/`addDivider`/`addGlassPanel`/`addScrollArea`/`addRoundPlate`/`addCircle`/`addSpriteSlot`/`addSpriteButton`/`mountInScrollArea`），不拼路径字符串；19 枚 lib 件（含 `RoundPlate`/`Circle`/`SpriteSlot`/`SpriteButton`）全被 `audit-ui-library` 守引用。
- 跨 prefab 组件引用：宿主 `@property(组件类)` 指不到实例内部组件 → 统一 `@property({type:Node}) xxxNode` + `get xxx()` 返回 `xxxNode.getComponent(组件)`，调用点全不动（getter 返回原类型，门面 `view.xxx!.node` 仍兼容）；生成器 `b.custom` 键必须同步改 `xxxNode`。改守点必反证：prefab 序列化字段 ↔ TS `@property` 一一对应 + getter 能取到正确组件类型。
- 单测读实例：`expandInstances(flattenText(...))`（`lib/prefab-instance-assert.cjs`）展开成运行时视图，按名读组件/尺寸照旧；展开组件带 `__instanceOf` 标记，`CompPrefabInfo 数==组件数` 类结构断言据此排除虚拟组件。改判据时先探测 `isInstanceOf`/`geometry`/`overrideValue`。
- 实例名写**占位节点**（`b.instance({name})`），不写 `_name` propertyOverride（编辑器保存会丢并清节点名）；挂载节点**也要**登记根 `nestedPrefabInstanceRoots`（编辑器形态，生成器必须同构）。
- `cc.TargetInfo.localID` **可多段**（宿主→实例→内部节点），跨层 override 可行（3.8.7 实测）；挂到实例内部写两段，`mountChildren(host, build, {rel, into})`。
- 跨 prefab 的节点引用只能经组件交出（`ScrollArea.content`）；Body 持组件、节点 getter 现取。
- `gen-role-info-prefab.cjs` 跑不通（34 处「未被宿主节点引用」：直接用 `appendPrefabInstance` 拼 ToneButton 与 `finish()` 校验冲突，既有问题）——要往 RoleInfoDialog 加静态件别硬修公共生成器，改运行时挂载（`NobleInfoPanel` #1803 同款，几何从 layout 读）。
- `Node` 子类自己 `on(TOUCH_*)` 必须先 `addComponent(UITransform)` 再 `blockClickThrough`，否则 `audit-ui-click-through` 红（#1803）。
- **HUD 复合件样板 = BottomBar（#1813）**：生成器把全部子件烘进 prefab（嵌套实例），根组件 `BottomBarView` 用 `@property(Node)`/`@property([Node])` 集中引用（不 getChildByPath，编辑器清实例名不断链）；控制器是普通 class 收实例节点，只调 View 数据接口 + 绑事件。`expandInstances` 只展开 lib 目录实例 → hud 实例文案断言读原始数组 `propertyOverrides`（`propertyPath[0]==="_string"`）。
- `audit-ui-prefab-only` 手拼正则已去 `\b`（`GameUiHelper.create*` 计入，#1813 盲区修复），基线 143 文件只降不升。编辑器回写清 `_name` 的修复：按旧版本 **DFS 树形对位**（结构指纹 [children, components, 有 _prefab] 全等才拷名）+ mounted 子树 orphan 单独补；回写形态可能**没有 `_name` 键**（判据写 `!n._name`）。
- **常驻界面场景化全量做法 → 技能 `.workbuddy/skills/olua-scene-ui`**（登录页 #1815-#1828 + 选角页 bca98bbd 两轮沉淀）。选角页关键点：网格 Layout 枚举 `GRID=3`（不是 2，以引擎源码 layout.ts 为准）走 `addScrollArea opt.layout` 烘实例；`b.text` 是 TextLabel 实例（占位无组件，断言文字落点认 PrefabInfo.asset）；换按钮文案走 `ToneButton.setText`；动态件多的 ts（RoleSelector）纯逻辑断言 = 拼**方法名已删** + 滚动几何不回流，不能像 Login.ts 那样全禁 new Node。

## 仓库与远端
- `git fetch origin` 会卡 → `git fetch https://github.com/WebCoderT/olua.git master`；别信本地 `origin/master` → 判 `merge-base --is-ancestor HEAD FETCH_HEAD`，能快进就 `--ff-only`；URL fetch 不更新 `refs/remotes/*`，要 `update-ref`。
- 推 GitHub 用 https（SSH 22 不通）；推 Gitee 用 `GIT_SSH_COMMAND="ssh -o BatchMode=yes -o ConnectTimeout=15" git push gitee <branch>`；`gh pr create` 带 `--head WebCoderT:<branch>`；合并后补推两侧，`ls-remote` 核对。
- 死分支不看 `--is-ancestor`（squash 后永远判未合并）：判据 = PR `mergeCommit` 在不在 master 历史；清理三处同步（本地 `-D` + GitHub `push --delete` + Gitee）。
- 主仓有未提交编辑器产物时，`cp` 进「基于 `FETCH_HEAD` 新建的 worktree」提交；合并后主仓 `reset --hard` 再补 memory 提交。

## 素材 / 部署 / admin（全量 → `skills/olua-deploy`、`skills/olua-admin-ui`）
- 素材缺图看 DB 带 icon 表 + `images.ts` + `audit-resource-refs`；目录存在 ≠ 素材在位（#1658）。
- `resources` 全量入库（`.meta` 必随素材保 UUID）；Gitee 单仓 1GB 硬限；一致性靠 `git ls-files`；`image/audio-manifest.json` 是生成产物。素材目录改名 = 三处同批（#1702）：`rootDir` + 库里存量完整路径（启动迁移按前缀收平）+ 文档/夹具。
- compose：admin:80 唯一入口 / game:8080 / server:3100 / realtime:3101；本机无 docker。
- 缩略图尺寸只由组件 `size` 给（#1720）：`GameIcon` img 必须 `max-w-none`、`GameFrame`/`FrameAnimation` 画布 `maxWidth/maxHeight = size`；守点 `test-thumbnail-size.ts`。
- admin token 唯一来源 `index.css @theme`，禁 Tailwind 内置色族与裸色值；异步字典订阅着读；`Field` 是 `<label>`（放按钮要 `preventDefault`）；状态弹窗 `xl`（#1706）；`Input` 自带 `w-full`。
- 异步清单要 `Layout` 预拉 + 模块缓存 + 版本号订阅（#1646）；`gameData` 写完必须 `refreshGameData()`；档位按 `growthLevels`。
- 预览参考物必须读库里当前值（#1661）：裸模/缩放取 `useRoleAlign()`（`audit-shared-data` 守）；动画字段 = `IconField` atlas + `atlasKeys`（服务端现扫、`.plist`+`.png` 成对）+ `tileSize=72`，开弹窗即重扫（#1700）。
- 格子级覆盖层先合并矩形（`cellsToRects`），禁静默兜底（#1645）。两端共用算法放 `server/src/common/constants/<域>.ts` 且自包含（ESM 不容忍无扩展名相对 import），admin 直引不复制（#1649）。
- 动画预览唯一入口 `FrameAnimation`（#1664）；跨页共用清单抽 `components/<域>-library.ts`；按记录字段过滤的预览一路传到底（#1731），帧缓存键带该键。
- 工作台参考物 = 技能表 `action` 同名角色动作段（#1740）：`stand`/`attack_near`/`attack_skill_1`/`attack_far`，表在 `roleReferences.ts`，`cycle = 1 / defaultRoleSpeedRate[动作]`；守点 `test-role-reference.ts`。

## 口径与登记
- 数字以现算为准（e2e 按脚本、client 按 `make client-test`、表数按 `config-tables.cjs`）；守点 `audit-docs-toc` + `audit-count-claims`。
- 新 PR 预判三处登记：`.env.example` + `config-leak-allowlist.json` 顶层 `entries` + `EXPECTED_CONFIG_KEYS`；新 `test-*.ts` 被 `make admin-test` 收编；新 e2e 补 `run-e2e.cjs` 的 `WEIGHT`；新审计脚本被 `tools/audit-*.cjs` 收编。
- `audit-count-claims --write` 只改它认的写法 → 审绿 ≠ 全仓数字对，改完自己 grep 旧数字；§九 e2e 表里别给字段名加反引号。
- 收口类 issue 关了就回去划文档缺口表（`~~原文~~` + 已修 #nnnn）。
