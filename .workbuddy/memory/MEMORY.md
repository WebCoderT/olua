# olua 长期记忆（索引）

> 只留「每条 PR 都要照着做的规则」。细节 → `topics/`；做法 → `.workbuddy/skills/`。

## 纪律
- issue → 分支 → PR（写「关联 #n」，不写 Closes）→ 门禁绿 → squash → 手动 `gh issue close`；gh 正文/评论一律 `--body-file`（`issue close` 不吃该参数 → 先 `comment` 再 `close`）。
- 门禁 = `make ci-static` + `make e2e-all` + `make client-test`；用户没说「你自己测试」就只到 `make client-check`。
- 要跑 e2e：分支先 `merge --no-ff` 进本地 master，绿了才 PR。
- 主仓只停 master，改动在 `~/worktrees/olua-<issue>`；写完立刻 push，合并后同步 + 删分支/worktree。验证只在 worktree（并行会话会 reset 主仓）。
- 多会话：动笔前 `git status` 认领，只 `git add <明确路径>`；worktree 补 `client/temp/declarations`；`client/assets/resources` 已全量入库，别 `cp -al`。
- 仓库 PUBLIC：密钥 / IP / 邀请码 / JWT / 证书不进库；`website/` 默认不动。
- 现状 ≠ 正确：按行号实测 `server/src` + `admin/src`；待决定项实时问；文档禁写「不做」，写「暂时放置 + 重开条件」。
- 同步主仓：先 `reset --hard` → 再写记忆 → 立刻 `memory: #nnnn` 提交；中途 reset 先 `git stash -u`；日日志先 `tail` 再 `cat >>`。
- 跑 `--write` 脚本后 `git add -A`。
- 反证先 `cp` 备份、结束 `cp` 回来，别用 `git checkout -- <file>`；伪造「旧实例」连 `instance` 一起克隆；反证脚本自带「改动真生效」断言。
- 本地 master 有未推的 memory 提交 → 先 `git push <sha>:master` 再开 PR；补推后 `gh pr close/reopen`。

## 测试与门禁
- 只校验代码不校验数据：形状 / 字段名 / 映射 / 状态机 / 存在性进断言，数值 / 次数 / 位移不进；`waitFor` 验「确实发生」。
- 源码断言切方法体按大括号配对（顶格函数组件用 `topLevelFunction()` 切到下一个顶格 `function`）；改守点必须反证。锁格式不锁数值 · 显示效果不写断言 · 别赌 wall-clock · 改日志格式全仓搜文案 · 改 src 先 build · 红时先读服务端日志。
- `make e2e-all` 不自己构建：e2e 前 `rm -rf server/dist && make server-build`；e2e 自带配置（`server/test/lib/config-fixtures.cjs`），`:memory:` 塞不进 → 改文件库。
- `configs-sandbox.check` 条件在前（写反 = 假绿）；主仓 `audit-resource-refs` 读本地 dev 库会误报，worktree 无库才是 CI 形态。
- 合并前 / 同步 master 后 / PR 合并后各跑一次 `make ci-static`；反证也可打在 `dist/`（改一行编译产物，完了 `cp` 回），之后必须重新 build 再跑正式门禁。工具链：只信 Grep 工具、`perl -pi -e`、`curl --noproxy '*'`。
- 只有 WS 入口的路别造 WS 夹具：抄 `e2e-soak` 进程内起 Nest + `app.get(Service)` 直调、`dropAccount` 隔离；验启动期迁移在同进程 `app.close()` + 重建（文件库）。
- 下线旧字段 = 建表 + `dropColumnIfExists`（删前 Warn 行数）+ DTO/仓储/缓存 + 客户端回落分支 同批删；旧断言改反向守点；守点用方法体切片 + 行首列定义匹配；`whitelist` 没开 `forbidNonWhitelisted` 时 PATCH 未知字段是 200 → 断言写「回执里没这个键」。
- 管理端列表 `size` 上限 100（写 200 = 整页 400 → 假红）；全量用 `PAGE_SIZE=100` + 按 `total` 翻页；守点 `audit-admin-list-size`。

## 架构不变量（全量 → `topics/架构不变量.md`）
- 服务端权威：BizException 400 · 乐观锁 409+20006 · 校验 40000 · 失败 `data` 恒 null · 客户端零决策零兜底；移动是刻意例外（客户端演算 + 4Hz 上报）。
- 区 = 服务端上下文不是参数：玩家侧零 `zoneId`；取别区对象 404；管理端 `X-Zone-Id` 必填。守点 `audit-zone-scope`/`audit-admin-zone`/`audit-server-boundaries`/`audit-admin-ui`。
- 启动一行都不写（配置唯一来源是运营录入/导入）：空表不是 bug、不回落出厂值；写侧一律 upsert。刷怪区按 `nextRefreshAt` epoch 网格 + `randomSpawnCount`；`min = max` 合法，启动期不许改 `min`。
- 配置快照入库（#1704）：`server/data/config-sync.sql` 跟 git 走、是多端协作基线；启动不读、导入只在管理端点。流程固定 `git pull` → 导入 → 改 → 导出 → 提交，跳过导入直接改 = 导出覆盖别人的改动。守点 `audit-config-snapshot`；`.db` 永不能提交。
- 老库增量列由 `ensureColumn` 追加在表尾、新库按建表顺序 → 跨机比快照要比内容；列序由 `canonicalColumns` 固定（pk 在前 + 字母序）。
- 地图碰撞只认 tile 格子（索引可为负）；跨进程指令落表 + 轮询；管理端不直接改内存。
- 成长线新建一律 `max(upgrade_order)+1` 进链（#1643）；删行只删配置不碰存档，确认框写明善后。
- 称号没有等级号（#1727）：`titles` 主键 `id`、新建 `maxId()+1`、删号不复用；战魂/军衔仍手填 `level`。行身份归一走 `growthChainKeys()` + `GrowthTarget.key` + `growthStepOf(chain, cur, keyOf?)`，客户端 `GrowthWardrobeConfig.keyOf` 必填；列改名是原地 RENAME。
- 状态技能（分类 2）没有伤害系数、也没有战斗效果（#1680/#1691）：管理端不渲染、保存强制 0（残留会让 `skillMaxLevelOf` 按系数封顶 → 升级判 20036）、校验跳过；释放限制只有施法距离 / 等级需求 / 动作锁，击退 / 拉人 / 暴击 / 破防 / 连击走「特殊效果」勾选。守点 `tools/test-skill-editor.ts`。
- 状态数值只剩一条线（#1713）：`statuses.levels` 是直接倍率（`1.1` = ×1.1）、多条相乘，UI / 库 / 接口 / 快照同一个数、全系统没有百分比口径；只剩 `control_flags` + `effect_id`，启动迁移判据 =「库里还有 `combat` 列」。
- 技能数值四条：四张按等级的表同一口径（index+1、空表 = 0、越档取末档）；`skillMaxLevelOf` 有系数就按系数档数封顶；「0 = 不限制」不许 coerce；成本类单值已全部下线（#1684）。
- 冷却 = 配置秒数本身（#1769）：`skills.cooldowns` 按等级取档秒数 × 1000 即闸门判据，不乘不除 `speedRate`；令牌桶补充固定 `CAST_TOKENS_PER_SEC = 4`、不跟技能冷却走；`speedRate` 唯一语义 = 动画每秒循环几次（总时长 `1 / rate`）。守点 `tools/test-skill-cooldown.ts`。
- 配置行增删（#1696）：技能 / 状态都能建删，id 段位 = 归属（技能 1000–8999 / 怪物 9000–9999；状态 2000–8999 / 9000–9999），规则只在 `common/constants/config-id.ts`；删除一律拒删并点名引用方。
- 状态身上特效 = `statuses.effect_id` 关联 `skill_effects` 一行（#1685，不限类别）：资源 / 8 方向偏移 / 缩放 / 播放形态全读记录；迁移按四元组复用；删特效前连状态引用一起查（409 点名）。
- 动作锁只剩「跟随动画」（#1749）：`skills.cast_lock_ms` 已删列（启动迁移 Warn 非 0 行）；管理端 / 客户端 / 详情弹窗全无此字段；怪物硬直只认 `attackActionTime`。
- 技能特效两条：`skills.effect_id` 动作伴随只贴施法者、`skills.target_effect_id` 目标伴随贴目标 / 落点，`0` = 不播；自身与怪物技能配非 0 一律 400；基础攻击两列都不清。
- 技能释放音效 = `skills.cast_audio`（#1767）：角色在 `SkillManager.tryCast`、怪物在 `MonsterManager.playServerCast`（未配回落 `monster_attack`）；`warrior_attack` 已下线（普攻音配在基础攻击行，启动 Warn 点名）；`normalizeBasicAttack` 不清这列；判据 `audioPathProblem`，管理端 `AudioField` 与音效页共用 `audioFileProblem`。
- 基础攻击（#1743/#1748/#1753/#1755）：`is_basic_attack=1` → `normalizeBasicAttack` 整份归一（含 `can_auto` 恒 1）；归属不设限（勾在怪物行 = 游戏里没效果），同 `occupation` 唯一，升级拒 20034；管理端 `lockBasicAttack()` 压平整份表单。
- 特效「动作分组」是可选过滤（#1726）：`skill_effects.action` 空串 = 整包，填了只播帧名含 `/<action>/` 的帧；客户端唯一入口 `AnimationHelper.loadFramesForEffect`，EffectManager / StatusManager / MonsterManager 三处都要传。

## 客户端 / 引擎（全量 → `skills/olua-client`、`topics/踩坑速查.md`）
- **挂机默认出手技能 = 本职业第一个「已学 + canAuto」**（#1774）：候选只能取 `oeccupationSkills.get(role.occupation)`，**不许扫整张 `skills` 表**（建号把全部 owner=role 技能发 1 级，id 最小的 1000 基础剑术会压过本职基础攻击 → 法师/道士砍怪）；技能面板 / 左键普攻 / 挂机三处同口径。守点 `client/tools/test-auto-battle-skill.cjs`。
- 玩家碰撞体 = 圆 r=18；取碰撞范围走基类 `Collider2D`（只认 `BoxCollider2D` → 穿怪）。
- prefab：HUD 固定件留空槽位 + `onLoad` 现画（#1632）；脚本生成的节点渲染组件必须自带 `cc.UITransform`（#1729，守点 `test-prefab-uitransform`）；弹窗只留静态件、外壳运行时 `createDialog`（#1689）；prefab 引用 prefab 用字段级 `@property({type: Prefab})`（#1655）。
- 按钮只用 `lib/ToneButton.prefab` 实例（#1689）：文案/字号走组件 props，底板只画一次 `paintTonePlate()`（#1697），点击音与拦穿透在 `start()`；UI 文字只有 `lib/TextLabel.prefab`（#1676）；组件库只有 `ui/prefabs/lib/` 一份；守点 `audit-ui-library`。
- 嵌套实例：`appendPrefabInstance`；占位节点无 `_name/_children/_components`、override 走 `localID`、生成器不写 `.meta`、override 要查值不只查存在；`nestedPrefabInstanceRoots` 只能写在根节点 `_prefab` 指向的 PrefabInfo 上（#1686，守点 `audit-prefab-nesting`）。契约 `nodes` 表键是逻辑名（`closeButton`），`@property` 侧带 `Node` 后缀。
- 编辑器「保存全部」会静默删节点 + 置空引用（#1659）：prefab 单测红先 `git checkout <重存提交>~1 -- <prefab>`；Graphics 现画烘进 prefab 会消失 → 用 `FillRect`/`RoundRect`/`VectorPlate`/`ToneButton`。重存还会省略嵌套实例根的 `_name`（节点变无名，按 `@property` 引用则无影响）。
- 全局字体 `font/global`（#1641）：换字体只覆盖 `resources/font/global.ttf`；`Login`/`RoleSelector`/`Loading` 与 `createLabel` 仍要 `defaultFont`；换字体必查缺字。
- 怪物锚点在脚底（#1758，与角色 / NPC / 传送点同口径）：外观抬 `monsterBodyLift`(半高)、血条按整高 +14、名称抬半高、碰撞盒 `offset.y = 半高`、光圈偏移 0；飘字 / 特效只认锚点；守点 `test-monster-anchor`。
- 状态身上特效按记录演（#1685）：`playMode` 只有 `loop` 循环、其余按停尾帧，`lifeSeconds` 传 0 由 duration 管销毁；偏移 = 全局基准 + 当前朝向那一组。
- 自绘浮层锚点恒 0.5/0.5（#1746）：`VectorPlate` 按节点原点画，纵向 `Layout` 按锚点算 → 改锚点会让底板不动、文字偏半个面板高；要上下长就补 `±高度/2`，撑开后按 `SIZE_CHANGED` 复摆；守点 `test-hover-tip-placement`。
- 一份 prefab 只值一层容器（#1760）：运行时生成的件直接挂宿主的锚点节点（`RoleInfoBar/StatusIcons` 自带 `cc.Layout`：网格 / 起始轴水平 / 约束 NONE / 间距 4 / 锚点 x=0 / 高 3 行 86 / 节点 y -93）。GRID + `FIXED_ROW` 不是「最多 N 行」（按 `ceil(条数/行数)` 算列）→ 换行必须 `constraint = NONE` + 固定宽度；守点 `test-role-info-bar`。
- 技能行名字列（#1771）：宽度 = 有快捷键 `desc 198 - 90`、无 198，中心按可用宽度算（`descLeft + nameWidth / 2`），左缘恒等于说明列；prefab 存 `-58.051`，`skill-row-parts.cjs` 同口径；守点 `test-skill-row-name-layout`。嵌套实例 localID 会重复 → 测试按「下一个 `_name` 之前」分组找 `_lpos`。
- 刷怪区地图显示（#1778）：快照 `spawnAreas` 带 `name/w/h`；四角走 `spawnAreaCornerSegments`（朝内、夹半宽高、同一 Graphics 不许 clear、按 1/zoom）；改 DTO 必须 `make gen-api` 重生 `ApiModels.ts`；守点 `test-spawn-area-marks`。

## 仓库与远端
- `git fetch origin` 会卡 → `git fetch https://github.com/WebCoderT/olua.git master`；别信本地 `origin/master` 的 ahead/behind → 先 fetch 再判 `merge-base --is-ancestor HEAD FETCH_HEAD`，能快进就 `--ff-only`；URL fetch 不更新 `refs/remotes/*`，要 `update-ref` 对齐。
- 推 GitHub 用 https（SSH 22 不通）；推 Gitee 用 `GIT_SSH_COMMAND="ssh -o BatchMode=yes -o ConnectTimeout=15" git push gitee <branch>`；`gh pr create` 要带 `--head WebCoderT:<branch>`；合并后补推两侧，一致性用 `ls-remote` 核对。
- 死分支判定不看 `--is-ancestor`（squash 后永远判未合并）：判据 = PR 的 `mergeCommit` 是否在 master 历史里；清理三处同步（本地 `git branch -D` + GitHub `push --delete` + Gitee 同一条）。
- 主仓有未提交的编辑器产物时，`cp` 进「基于 `FETCH_HEAD` 新建的 worktree」提交，避免主仓 reset 丢文件；合并后主仓 `reset --hard` 再补 memory 提交。

## 素材 / 部署 / admin（全量 → `skills/olua-deploy`、`skills/olua-admin-ui`）
- 素材缺图看 DB 带 icon 表 + `images.ts` + `audit-resource-refs`；目录存在 ≠ 素材在位（#1658）。
- `client/assets/resources` 全量入库（`.meta` 必随素材提交保 UUID）；Gitee 单仓 1GB 硬限，近上限先 `git count-objects -vH`；ignored 文件 `git status` 看不见 → 一致性靠 `git ls-files` 计数；`image-manifest.json` / `audio-manifest.json` 是生成产物、不入库。
- 素材目录改名 = 三处同批（#1702）：管理端 `rootDir` + 库里存量完整路径（启动迁移按前缀收平）+ 文档/夹具；`audit-resource-refs` 第 5 层核 `rootDir` 与磁盘。
- compose：admin:80 唯一入口 / game:8080 / server:3100 / realtime:3101；本机无 docker，模板在服务器渲染。
- 管理端缩略图尺寸只由组件 `size` 给（#1720）：`GameIcon` 的 img 必须 `max-w-none`、`GameFrame`/`FrameAnimation` 画布 `maxWidth/maxHeight = size`；守点 `tools/test-thumbnail-size.ts`（显示效果可用 `vite build` + headless Chrome 截图离线验）。
- admin token 唯一来源 `index.css @theme`，禁 Tailwind 内置色族与裸色值；异步字典只能订阅着读；画布 SVG 拖动容器 `select-none`；`Field` 是 `<label>`，放按钮要 `preventDefault`；状态编辑弹窗用 `xl`（#1706）；`Input` 自带 `w-full`，写 `className="w-16"` 不生效。
- 异步清单要 `Layout` 预拉 + 模块缓存 + 版本号订阅（#1646）；`ensure…()` 判据写「数据到手」；`gameData` 写完必须 `refreshGameData()`；档位选项按 `growthLevels`。
- 预览参考物必须读库里的当前值（#1661）：裸模几何与缩放取 `useRoleAlign()`，与 `role.ts` 逐值一致由 `audit-shared-data` 守；动画资源字段（称号 / 战魂）= `IconField` atlas + `atlasKeys`（服务端现扫、`.plist` + 同名 `.png` 成对）+ `tileSize=72`，打开弹窗即重扫（#1700）。
- 格子级覆盖层先合并矩形再画（`cellsToRects`），禁「超过 N 个就不画」的静默兜底（#1645）。
- 两端共用算法放 `server/src/common/constants/<域>.ts` 且必须自包含（ESM 不容忍无扩展名相对 import），admin 直引不复制（#1649）。
- 动画预览唯一入口 `FrameAnimation`（#1664）；跨页共用下拉清单抽 `components/<域>-library.ts`（模块缓存 + `invalidate`）。
- 按记录字段过滤的预览一路传到底（#1731）：`action` 卡片 / 灯箱 / 工作台三处同传，判据唯一 `effectAction.framesOfAction`；`FrameAnimation` 帧缓存键要带该键。
- 工作台参考物 = 技能表 `action` 的同名角色动作段（#1740）：施法播 `attack_far`，四段 `stand`/`attack_near`/`attack_skill_1`/`attack_far`，表在 `admin/src/components/roleReferences.ts`，`cycle = 1 / defaultRoleSpeedRate[动作]`；守点 `tools/test-role-reference.ts`。

## 口径与登记
- 数字以现算为准（e2e 按脚本、client 按 `make client-test`、表数按 `config-tables.cjs`）；守点 `audit-docs-toc` + `audit-count-claims`。
- 新 PR 预判三处登记：`.env.example` + `config-leak-allowlist.json` 顶层 `entries` + `EXPECTED_CONFIG_KEYS`；新 `test-*.ts` 被 `make admin-test` 自动收编；新 e2e 补 `run-e2e.cjs` 的 `WEIGHT`；新审计脚本被 `tools/audit-*.cjs` 自动收编（跑 `audit-count-claims --write`）。
- `audit-count-claims --write` 只改它认的写法 → 审绿 ≠ 全仓数字对，改完自己 grep 旧数字；它把 §九 e2e 表里反引号包着的词都当套件名 → 表格单元里别给字段名加反引号。
- 收口类 issue 关了就回去划文档缺口表（`~~原文~~` + 已修 #nnnn）。
