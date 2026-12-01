# olua 长期记忆（索引）

> 只留「每条 PR 都要照着做的规则」，一句一条。细节 → `topics/`（架构不变量 / 踩坑速查 / 进度年表 / 登记清单）；做法 → `.workbuddy/skills/`。

## 纪律
- issue → 分支 → PR（写「关联 #n」，不写 Closes）→ 门禁绿 → squash → 手动 `gh issue close`；gh 正文/评论一律 `--body-file`。
- 门禁 = `make ci-static` + `make e2e-all` + `make client-test`；用户没说「你自己测试」就只到 `make client-check`。
- 要跑 e2e：分支先 `merge --no-ff` 进本地 master 再跑，绿了才 PR。
- 主仓只停 master，改动在 `~/worktrees/olua-<issue>`；写完立刻 push；合并后同步 + 删分支/worktree。验证只在 worktree（并行会话会 reset 主仓）。
- 多会话：动笔前 `git status` 认领，只 `git add <明确路径>`；worktree 补 `client/temp/declarations`（拷到该目录本身，别拷进 `client/temp`）。`client/assets/resources` 已全量入库，别用 `cp -al`。
- 仓库 PUBLIC：密钥 / IP / 邀请码 / JWT / 证书不进库；`website/` 默认不动。
- 现状 ≠ 正确：先按行号实测 `server/src` + `admin/src`；待决定项实时问；文档禁写「不做」，写「暂时放置 + 重开条件」。
- 同步主仓只能「先 `reset --hard` → 再写记忆 → 立刻 `memory: #nnnn` 提交」；中途 reset 先 `git stash -u`。日日志先 `tail` 再 `cat >>`。
- 跑 `--write` 脚本后必须 `git add -A`。
- 反证先 `cp` 备份、结束 `cp` 回来；别用 `git checkout -- <file>` 还原。伪造「旧实例」要连 `instance` 一起克隆；反证脚本必须自带「改动真生效」断言。
- 本地 master 有未推的 memory 提交时先 `git push <sha>:master` 再开 PR；补推后 `gh pr close/reopen`。

## 测试与门禁
- 只校验代码不校验数据：形状 / 字段名 / 映射 / 状态机 / 存在性进断言，数值 / 次数 / 位移不进；`waitFor` 验「确实发生」。
- 源码断言切方法体按大括号配对（**顶格函数组件不行**：解构参数 + `}` 顶格 + 返回类型带 `{}` 都会把配对骗到，用 `topLevelFunction()` 切到下一个顶格 `function`）；改守点必须反证。锁格式不锁数值 · 显示效果不写断言 · 别赌 wall-clock · 改日志格式全仓搜文案 · 改 src 先 build · 红时先读服务端日志。
- `make e2e-all` 不自己构建：e2e 前 `rm -rf server/dist && make server-build`。e2e 自己塞配置（`server/test/lib/config-fixtures.cjs`）；`:memory:` 库塞不进 → 改文件库。
- `configs-sandbox.check` 条件在前（写反 = 假绿）；主仓 `audit-resource-refs` 读本地 dev 库会误报，worktree 无库才是 CI 形态。
- 合并前 / 同步 master 后 / PR 合并后各跑一次 `make ci-static`；工具链：只信 Grep 工具、`perl -pi -e`、`curl --noproxy '*'`。
- 只有 WS 入口的路不要造 WS 夹具：抄 `e2e-soak` 进程内起 Nest + `app.get(Service)` 直调、`dropAccount` 隔离。验启动期迁移就在同进程 `app.close()` + 重建（文件库）。
- 反证也可打在 `dist/` 上（改一行编译产物，完了 `cp` 回），之后必须重新 build 再跑正式门禁。
- 下线旧字段 = 建表 + `dropColumnIfExists`（删前 Warn 行数）+ DTO/仓储/缓存 + 客户端回落分支 同批删；e2e 旧断言改写成反向守点；守点用**方法体切片 + 行首列定义匹配**（注释提旧列名会假红）；`whitelist` 没开 `forbidNonWhitelisted` 时 PATCH 未知字段是 200，断言写「回执里没这个键」。
- 管理端列表接口 `size` 上限 100：写 200 = 整页 400、`data` 为 null → 断言假红。要全量就 `PAGE_SIZE=100` + 按 `total` 翻页；守点 `audit-admin-list-size`。

## 架构不变量（全量 → `topics/架构不变量.md`）
- 服务端权威：BizException 400 · 乐观锁 409+20006 · 校验 40000 · 失败 `data` 恒 null · 客户端零决策零兜底；移动是刻意例外（客户端演算 + 4Hz 上报）。
- 区 = 服务端上下文不是参数：玩家侧零 `zoneId`；取别区对象 404；管理端 `X-Zone-Id` 必填。守点 `audit-zone-scope`/`audit-admin-zone`/`audit-server-boundaries`/`audit-admin-ui`。
- 启动一行都不写（配置唯一来源是运营录入/导入）：空表不是 bug，运行时不回落出厂值；写侧一律 upsert。刷怪区按 `nextRefreshAt` epoch 网格 + `randomSpawnCount`；`min = max` 合法，启动期不许改 `min`。
- **配置快照入库**（#1704）：`server/data/config-sync.sql` 跟 git 走、是多端协作的版本基线；启动不读、导入只在管理端点。流程固定 `git pull` → 导入 → 改 → 导出 → 提交；**跳过导入直接改 = 导出时覆盖别人的改动**。守点 `audit-config-snapshot`。`.db` 永远不能提交。
- 老库增量列由 `ensureColumn` 追加在表尾、新库按建表顺序 → 快照字节因机器而异；跨机比对比内容。快照列序由 `canonicalColumns` 固定（pk 在前 + 字母序）。
- 地图碰撞只认 tile 格子（索引可为负）；跨进程指令落表 + 轮询；管理端不直接改内存。
- 成长线新建一律 `max(upgrade_order)+1` 进链（#1643）；删行只删配置不碰存档，确认框写明善后。
- **称号没有等级号**（#1727）：`titles` 主键 `id`、新建 `maxId()+1`、删号不复用；战魂/军衔仍手填 `level`。行身份归一走 `growthChainKeys()` + `GrowthTarget.key` + `growthStepOf(chain, cur, keyOf?)`，客户端 `GrowthWardrobeConfig.keyOf` 必填。列改名是**原地 RENAME**。
- 状态技能（分类 2）没有伤害系数、也没有战斗效果（#1680/#1691）：管理端不渲染、保存强制 0（残留会让 `skillMaxLevelOf` 按系数封顶 → 升级判 20036）、校验跳过。**释放限制只有施法距离 / 等级需求 / 动作锁**；击退 / 拉人 / 暴击 / 破防 / 连击走「特殊效果」勾选。守点 `tools/test-skill-editor.ts`。
- **状态数值只剩一条线**（#1713）：`statuses.levels` 是**直接倍率**（`1.1` = ×1.1），多条**相乘**，UI / 库 / 接口 / 快照同一个数、**全系统没有百分比口径**；`combat`、层数 / 周期已下线，只剩 `control_flags` + `effect_id`。启动迁移判据是**「库里还有 `combat` 列」**。
- 技能数值四条：**四张**按等级的表同一口径（index+1、空表 = 0、越档取末档）；`skillMaxLevelOf` 有系数就按系数档数封顶；「0 = 不限制」**不许 coerce**；成本类单值已全部下线（#1684）。
- 配置行增删（#1696）：技能 / 状态都能建删，**id 段位 = 归属**（技能 1000–8999 / 怪物 9000–9999；状态 2000–8999 / 9000–9999），规则只在 `common/constants/config-id.ts`。删除一律**拒删并点名引用方**。
- **状态身上特效 = `statuses.effect_id` 关联 `skill_effects` 一行**（#1685，不限类别）：资源 / 8 方向偏移 / 缩放 / 播放形态全读记录；迁移按四元组**复用**同一条；删特效前连状态引用一起查（409 点名）。
- **动作锁只剩「跟随动画」**（#1749）：`skills.cast_lock_ms` 已删列（启动迁移 Warn 非 0 行）；管理端 / 客户端 / 详情弹窗全无此字段；怪物硬直只认 `attackActionTime`。
- **技能特效是两条，分工只有「贴谁」**：`skills.effect_id`（#1742 动作伴随）只贴施法者、与动作同时开始；`skills.target_effect_id`（#1752 目标伴随）只贴目标 —— 单体贴被打的怪、区域/群体/突进贴落点（`SkillContext.groundPoint`）。各自独立可单配，`0` = 不播。**自身技能与怪物技能配非 0 一律 400**（怪物施法帧只有 `i`/`s`/`st`，拿不到目标位置）；**基础攻击归一两列都不清**（#1755 起两条都可配，勾一次标记不该丢配置）。四槽位已合并，启动迁移**一律清空不搬运**后删四列；`EffectManager.playAt` 与 `HOST_SLOTS` 已删。记录侧没有类别，任意记录能被任意技能 / 状态引用。
- **基础攻击技能**（#1743 / #1748 / #1753）：`skills.is_basic_attack=1` 后服务端 `normalizeBasicAttack` **整份归一**（主动 / 单体 / attack / 等级 1 / 动作锁 0 / 冷却 1 秒 / 蓝耗 0 / 系数只 1 档 / 不挂状态 / 无特效 / 七项特殊效果 0 / **`can_auto` 恒 1**），只有「系数档数 > 1」「系数为空」会 400（静默截断 = 丢配置）；**归属不设限**（#1753：归属是谁就是谁，`assertBasicAttackOwner` / 启动清怪物标记已撤；客户端 `rebuildBasicAttacks` 仍跳过 `owner=monster`，勾在怪物行上就是「管理端有徽章、游戏里没有」—— **这是数据怎么配的问题**）；同 `occupation` 只能一条（全职业(4) 不算冲突，具体职业优先）；升级拒 **20034** 而不是 20036；客户端 `basicAttackSkillOf(职业)` 按「该职业 → 全职业(4) → 1000」解析、无升级按钮、不能绑快捷键；管理端 `lockBasicAttack()` 压平整份表单（**不能只 disabled** —— 残留旧值照样提交）、`canAuto` 勾死。新建职业号自带：`buildInitialRoleData` 现读 `playerSkillIds()`，不用读档补发。
- **特效「动作分组」是可选过滤**（#1726）：`skill_effects.action` 空串 = 整包，填了就只播帧名含 `/<action>/` 的帧；客户端唯一入口 `AnimationHelper.loadFramesForEffect`，EffectManager / StatusManager / MonsterManager 三处都要传。

## 客户端 / 引擎（全量 → `skills/olua-client` + `topics/踩坑速查.md`）
- 玩家碰撞体 = 圆 r=18；取碰撞范围走基类 `Collider2D`（只认 `BoxCollider2D` → 穿怪）。
- prefab：HUD 固定件留空槽位 + `onLoad` 现画（#1632）；脚本生成的节点**渲染组件必须自带 `cc.UITransform`**（#1729，缺了每写一次 `spriteFrame` 一条空指针）守点 `test-prefab-uitransform`；弹窗只留静态件、外壳运行时 `createDialog`（#1689）；prefab 引用 prefab 用字段级 `@property({type: Prefab})`（#1655）。
- 按钮只用 `lib/ToneButton.prefab` 实例（#1689）：文案/字号走组件 props，底板只画一次 `paintTonePlate()`（#1697），点击音与拦穿透在 `start()`；守点 `audit-ui-library`。UI 文字只有 `lib/TextLabel.prefab`（#1676）；组件库只有 `ui/prefabs/lib/` 一份，页签生成器只调 `lib/tab-bar-part.cjs`。
- 嵌套实例：`appendPrefabInstance`；占位节点无 `_name/_children/_components`、override 走 `localID`、生成器不写 `.meta`、**override 要查值不只查存在**；`nestedPrefabInstanceRoots` 只能写在根节点 `_prefab` 指向的 PrefabInfo 上（#1686），守点 `audit-prefab-nesting`。
- 契约 `nodes` 表的键是**逻辑名**（`closeButton`），`@property` 侧才带 `Node` 后缀。
- 编辑器「保存全部」会**静默删节点 + 置空引用**（#1659）：prefab 单测红先 `git checkout <重存提交>~1 -- <prefab>`；Graphics 现画的烘进 prefab 会消失 → 用 `FillRect`/`RoundRect`/`VectorPlate`/`ToneButton`。
- **全局字体** `font/global`（#1641）：换字体只覆盖 `resources/font/global.ttf`；`Login`/`RoleSelector`/`Loading` 与 `createLabel` 仍要 `defaultFont`；换字体必查缺字。
- **怪物锚点在脚底**（#1758，与角色 / NPC / 传送点同口径）：服务端落点是地面点 → 外观节点抬 `monsterBodyLift`(半高)、血条按**整高**+14、名称抬半高、碰撞盒 `offset.y = 半高`、光圈偏移 0；飘字 / 技能/状态特效**只认锚点**（工作台原点就是脚底），别再按体型写死补偿。守点 `test-monster-anchor`。
- 状态身上特效按**记录**演（#1685）：`playMode` 只有 `loop` 循环、其余按停尾帧，`lifeSeconds` 传 0 由 duration 管销毁；偏移 = 全局基准 + 当前朝向那一组。
- **自绘浮层锚点恒 0.5/0.5**（#1746）：`VectorPlate` 按节点原点为中心画，纵向 `Layout` 排版框按锚点算（`_doLayoutVertically` 的 `u = (verticalDirection - anchorY) * height`）→ 改锚点会让底板不动、文字偏半个面板高。要上下长就补 `±高度/2`，撑开后按 `SIZE_CHANGED` 复摆（首帧用估算高度）；守点 `test-hover-tip-placement`。
- **一份 prefab 只值一层容器**（#1760）：内容全运行时生成的件（状态图标）别再单出 prefab + 门面节点两层空壳，直接挂宿主 prefab 已有的锚点节点（`RoleInfoBar/StatusIcons` 自己带 `cc.Layout`：网格 / 起始轴水平 / 约束 NONE / 间距 4 / 锚点 x=0 / 高 3 行 86 / 节点 y -93 保首行原位）。GRID + `FIXED_ROW` **不是**「最多 N 行」（按 `ceil(条数/行数)` 算列，2 个图标会竖排）→ 满了换行必须 `constraint = NONE` + 固定宽度；守点 `test-role-info-bar`。

## 仓库与远端
- `git fetch origin` 会卡 → `git fetch https://github.com/WebCoderT/olua.git master`。**别信本地 `origin/master` 的 ahead/behind** → 先 fetch 再判 `merge-base --is-ancestor HEAD FETCH_HEAD`，能快进就 `--ff-only`；URL fetch 不更新 `refs/remotes/*`，要 `update-ref` 对齐。
- 推 GitHub 用 https（SSH 22 不通）；推 Gitee 用 `GIT_SSH_COMMAND="ssh -o BatchMode=yes -o ConnectTimeout=15" git push gitee <branch>`。
- `gh pr create` 要带 `--head WebCoderT:<branch>`；合并后补推两侧，一致性用 `ls-remote` 核对。
- **死分支判定不看 `--is-ancestor`**（squash 后永远判未合并）：判据 = PR 的 `mergeCommit` 是否在 master 历史里。清理三处同步：本地 `git branch -D` + GitHub `push --delete` + Gitee 同一条。

## 素材 / 部署 / admin（全量 → `skills/olua-deploy`、`skills/olua-admin-ui`）
- 素材缺图看 DB 带 icon 表 + `images.ts` + `audit-resource-refs`；目录存在 ≠ 素材在位（#1658）。
- `client/assets/resources` 全量入库（`.meta` 必随素材提交保 UUID）；Gitee 单仓 1GB 硬限，近上限先 `git count-objects -vH`；ignored 文件 `git status` 看不见 → 一致性靠 `git ls-files` 计数。`image-manifest.json` / `audio-manifest.json` 是生成产物、不入库。
- 素材目录改名 = 三处同批（#1702）：管理端 `rootDir` + 库里存量完整路径（启动迁移按前缀收平）+ 文档/夹具；`audit-resource-refs` 第 5 层核 `rootDir` 与磁盘。
- compose：admin:80 唯一入口 / game:8080 / server:3100 / realtime:3101；本机无 docker，模板在服务器渲染。
- **管理端缩略图尺寸只由组件的 `size` 给**（#1720）：`GameIcon` 的 img 必须 `max-w-none`、`GameFrame`/`FrameAnimation` 画布必须 `maxWidth/maxHeight = size`；守点 `tools/test-thumbnail-size.ts`。显示效果可离线验：`vite build` 的 CSS + `/tmp` HTML + `Chrome --headless=new --screenshot`。
- admin token 唯一来源 `index.css @theme`，禁 Tailwind 内置色族与裸色值；异步字典只能订阅着读；画布 SVG 拖动容器 `select-none`；`Field` 是 `<label>`，放按钮要 `preventDefault`；状态编辑弹窗用 `xl`（#1706）；`Input` 自带 `w-full`，写 `className="w-16"` 不生效。
- **异步清单要 `Layout` 预拉 + 模块缓存 + 版本号订阅**（#1646）；`ensure…()` 判据写「数据到手」；`gameData` 写完必须 `refreshGameData()`；档位选项按 `growthLevels`。
- **预览参考物必须读库里的当前值**（#1661）：裸模几何与缩放取 `useRoleAlign()`；与 `role.ts` 逐值一致由 `audit-shared-data` 守。
- 动画资源字段（称号 / 战魂）= `IconField` atlas + `atlasKeys`（服务端现扫、`.plist`+同名 `.png` 成对）+ `tileSize=72`；打开弹窗即重扫；守点 `audit-shared-data`（#1700）。
- 格子级覆盖层先合并矩形再画（`cellsToRects`），禁「超过 N 个就不画」的静默兜底（#1645）。
- 两端共用算法放 `server/src/common/constants/<域>.ts` 且**必须自包含**（ESM 不容忍无扩展名相对 import），admin 直引不复制（#1649）。
- 动画预览唯一入口 `FrameAnimation`（#1664）；跨页共用下拉清单抽 `components/<域>-library.ts`（模块缓存 + `invalidate`）。
- **按记录字段过滤的预览要一路传到底**（#1731）：`action` 必须卡片 / 灯箱 / 工作台三处同传，判据唯一一份 `effectAction.framesOfAction`；`FrameAnimation` 帧缓存键要带该键。
- **工作台参考物 = 技能表 `action` 的同名角色动作段**（#1740）：施法播 `attack_far`；四段 `stand`/`attack_near`/`attack_skill_1`/`attack_far`，表在 `admin/src/components/roleReferences.ts`，`cycle = 1 / defaultRoleSpeedRate[动作]`；守点 `tools/test-role-reference.ts`。

## 口径与登记
- 数字以现算为准（e2e 按脚本、client 按 `make client-test`、表数按 `config-tables.cjs`）；守点 `audit-docs-toc` + `audit-count-claims`。
- 新 PR 预判三处登记：`.env.example` + `config-leak-allowlist.json` 顶层 `entries` + `EXPECTED_CONFIG_KEYS`；新 `test-*.ts` 会被 `make admin-test` 自动收编；新 e2e 补 `run-e2e.cjs` 的 `WEIGHT`；新审计脚本会被 `tools/audit-*.cjs` 自动收编（跑 `audit-count-claims --write`）。
- `audit-count-claims --write` 只改它认的写法 → 审绿 ≠ 全仓数字对，改完自己 grep 旧数字；它把 §九 e2e 表里反引号包着的词都当套件名 → 表格单元里别给字段名加反引号。
- 收口类 issue 关了就回去划文档缺口表（`~~原文~~` + 已修 #nnnn）。
