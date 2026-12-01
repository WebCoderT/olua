# olua 长期记忆（索引）

> 只留「每条 PR 都要照着做的规则」，一句一条。细节 → `topics/`（架构不变量 / 踩坑速查 / 进度年表 / 登记清单，共 400KB）；做法 → `.workbuddy/skills/`。

## 纪律
- issue → 分支 → PR（写「关联 #n」，不写 Closes）→ 门禁绿 → squash → 手动 `gh issue close`；gh 正文/评论一律 `--body-file`。
- 门禁 = `make ci-static` + `make e2e-all` + `make client-test`；用户没说「你自己测试」就只到 `make client-check`。
- 要跑 e2e：分支先 `merge --no-ff` 进本地 master 再跑，绿了才 PR（不许先合远程）。
- 主仓只停 master，改动在 `~/worktrees/olua-<issue>`；写完立刻 push；合并后同步 + 删分支/worktree。并行会话会 reset 主仓 → 验证只在 worktree。
- 多会话：动笔前 `git status` 认领，只 `git add <明确路径>`；worktree 补 `client/temp/declarations`（`cp -R`）。`client/assets/resources` 已全量入库，**别再用 `cp -al`**（目标已存在会多套一层 → 404）。
- 仓库 PUBLIC：密钥 / IP / 邀请码 / JWT / 证书不进库；`website/` 默认不动（改数字前跑 `project.html` 注释里的复算命令）。
- 现状 ≠ 正确：先按行号实测 `server/src` + `admin/src`；待决定项实时问；文档禁写「不做」，写「暂时放置 + 重开条件」。
- 同步主仓顺序只能是「先 `reset --hard` → 再写记忆 → 立刻 `memory: #nnnn` 提交」（reset 会连未提交的记忆一起冲掉，已丢过两次）；中途要 reset 先 `git stash -u`。日日志先 `tail` 再 `cat >>`。
- 跑 `--write` 脚本后必须 `git add -A`。
- 反证先 `cp` 备份、结束 `cp` 回来；别用 `git checkout -- <file>` 还原（会连带回滚未提交的真实改动）。伪造「旧实例」要连 `instance` 一起克隆；反证脚本必须自带「改动真生效」断言。
- 本地 master 有未推的 memory 提交时先 `git push <sha>:master` 再开 PR，否则它会被算进 PR diff；补推后 `gh pr close/reopen` 刷新 `baseRefOid`。

## 测试与门禁
- 只校验代码不校验数据：形状 / 字段名 / 映射 / 状态机 / 存在性进断言，数值 / 次数 / 位移不进；`waitFor` 验「确实发生」。
- 源码断言切方法体按大括号配对；改守点必须反证。锁格式不锁数值 · 显示效果不写断言 · 别赌 wall-clock · 改日志格式全仓搜文案 · 改 src 先 build · 红时先读服务端日志。
- `make e2e-all` 自己不构建：e2e 前 `rm -rf server/dist && make server-build`。e2e 自己塞配置（`server/test/lib/config-fixtures.cjs`）；`:memory:` 库塞不进 → 改文件库。
- `configs-sandbox.check` 条件在前（写反 = 假绿）；主仓 `audit-resource-refs` 读本地 dev 库会误报，worktree 无库才是 CI 形态。
- 合并前 / 同步 master 后 / PR 合并后各跑一次 `make ci-static`；工具链：只信 Grep 工具、`perl -pi -e`、`curl --noproxy '*'`。
- 只有 WS 入口的路（出手判定 / 实时帧）不要造 WS 夹具：抄 `e2e-soak` 进程内起 Nest + `app.get(Service)` 直调、用 `dropAccount` 隔离。验启动期迁移就在同一进程里 `app.close()` + 重建（文件库）。
- 反证也可以打在 `dist/` 上（改一行编译产物，完了 `cp` 回），省两轮 build；之后必须重新 build 再跑正式门禁。
- 下线旧字段 = 建表 + `dropColumnIfExists`（删前打 warn 行数）+ DTO/仓储/缓存 + 客户端回落分支 同批删；e2e 旧迁移断言改写成反向守点；守点用**方法体切片 + 行首列定义匹配**（注释里提旧列名会假红）；`whitelist` 没开 `forbidNonWhitelisted` 时 PATCH 未知字段是 200，断言写「回执里没这个键」。
- 管理端列表接口 `size` 上限 100（`PageQueryDto`）：写 200 = 整页 400、`data` 为 null → 断言整片假红。要全量就 `PAGE_SIZE=100` + 按 `total` 翻页；守点 `audit-admin-list-size`。

## 架构不变量（全量 → `topics/架构不变量.md`）
- 服务端权威：BizException 400 · 乐观锁 409+20006 · 校验 40000 · 失败 `data` 恒 null · 客户端零决策零兜底；移动是刻意例外（客户端演算 + 4Hz 上报）。
- 区 = 服务端上下文不是参数：玩家侧零 `zoneId`；取别区对象 404；管理端 `X-Zone-Id` 必填。守点 `audit-zone-scope`/`audit-admin-zone`/`audit-server-boundaries`/`audit-admin-ui`。
- 启动一行都不写（配置唯一来源是运营录入/导入）：空表不是 bug，运行时不回落出厂值；写侧一律 upsert。刷怪区按 `nextRefreshAt` epoch 网格 + `randomSpawnCount`；`min = max` 合法，启动期不许改 `min`。
- **配置快照入库**（#1704）：`server/data/config-sync.sql` 跟 git 走，是**多端协作的版本基线**；但启动一行不读、导入只能在管理端点。流程固定 `git pull` → 导入 → 改 → 导出 → 提交；**跳过导入直接改 = 导出时整份覆盖别人的改动**。守点 `audit-config-snapshot`（INSERT/DELETE 落在 `RUNTIME_TABLES` 就红）。`.db` 永远不能提交：二进制不可合并 + 148M 里 147M 是 freelist 空洞 + 含 hash/存档/审计。
- 老库的增量列由 `ensureColumn` 追加在表尾，新库是建表顺序 → **同一份数据的快照字节因机器而异**；跨机比对要比内容（忽略列顺序），别只信 `--check` 的逐字节。
- 地图碰撞只认 tile 格子（索引可为负）；跨进程指令落表 + 轮询；管理端不直接改内存。
- 成长线新建一律 `max(upgrade_order)+1` 进链（#1643：称号仅 `upgrade` 渠道，战魂全量）；删行只删配置不碰存档，确认框写明善后。
- **称号没有等级号**（#1727）：`titles` 主键 `id`、新建 `maxId()+1`、删号不复用；战魂/军衔仍手填 `level`。行身份归一走 `growthChainKeys()` + `GrowthTarget.key` + `growthStepOf(chain, cur, keyOf?)`，客户端 `GrowthWardrobeConfig.keyOf` 必填 —— 写死 `item.level` 在称号上读 `undefined` → 全判未拥有。「第几档」只看 `upgrade_order`，圆徽用 `index+1` 不用 id。列改名是**原地 RENAME**（存档三个字段记的就是这个数，重新编号 = 全员错档）。
- 状态技能（分类 2）没有伤害系数、也没有战斗效果（#1680/#1691）：管理端不渲染、保存强制 0（残留会让 `skillMaxLevelOf` 按系数封顶 → 升级判 20036）、校验跳过。**释放限制只有施法距离 / 等级需求 / 动作锁**；击退 / 拉人 / 暴击 / 破防 / 连击一律走「特殊效果」按需勾选。守点 `tools/test-skill-editor.ts`。
- **状态数值只剩一条线**（#1713）：`statuses.levels` 是**直接倍率**（`1.1` = ×1.1，100 血 → 110；`0.9` 降低；`1` 不变），多条状态**相乘**，UI / 库 / 接口 / 快照同一个数、**全系统没有百分比口径**（问需求先确认「填 1.1 期望变多少」）；`combat`（格挡 / 攻防倍率）与层数 / 周期（`kind` / `max_stacks` / `tick_ms` / `tick_effect`）已整块下线，只剩 `control_flags` + `effect_id`；`role_status.stacks` / `ticked_at` 是历史列、无消费方。启动迁移的老口径转换判据是**「库里还有 `combat` 列」**（新库导入快照不能被二次转成 1.0105）。
- 技能数值四条：**四张**按等级的表同一口径（index+1、空表 = 0、越档取末档）；`skillMaxLevelOf` 有系数就按系数档数封顶；「0 = 不限制」字段**不许 coerce**；**成本类单值已全部下线**（#1684），别把「表空回落单值」加回来。
- 配置行增删（#1696）：技能 / 状态都能建删，**id 段位 = 归属**（技能 1000–8999 / 怪物 9000–9999；状态 2000–8999 / 9000–9999）—— 规则只在 `common/constants/config-id.ts`（DTO / service / 管理端三处共用）。删除一律**拒删并点名引用方**（状态 ← `skills.status_id`、技能 ← 怪物挂载），运行中的 `role_status` 不拦。
- **状态身上特效 = `statuses.effect_id` 关联 `skill_effects` 一行**（#1685，**不限类别**）：资源 / 8 方向偏移 / 缩放 / 播放形态全读记录，状态侧没有第二套；迁移按「资源+形态+偏移+缩放」四元组**复用**同一条；删特效前必须连状态引用一起查（409 点名）。
- **技能特效的「动作分组」是可选过滤**（#1726）：`skill_effects.action` 空串 = 整包（把图集所有帧按帧号排序播，多动作图集会串帧），填了就只播帧名含 `/<action>/` 的帧；管理端下拉从图集现扫（帧路径倒数第二段、等于图集基名的不算），客户端唯一入口 `AnimationHelper.loadFramesForEffect`（取不到回落整包），**三个消费方都要传**：EffectManager / StatusManager / MonsterManager。

## 客户端 / 引擎（全量 → `skills/olua-client` + `topics/踩坑速查.md`）
- 玩家碰撞体 = 圆 r=18；取碰撞范围一律走基类 `Collider2D`（只认 `BoxCollider2D` → 穿怪）。
- HUD 固定件全 prefab（#1632）：留空槽位 + `onLoad` 现画；一份多用走 `@property` 且必须在 `addChild` 前给；「清空重建」留 keep 集合。
- **脚本生成的 prefab 里，渲染组件必须自带 `cc.UITransform`**（#1729）：编辑器手拖的节点引擎会补，脚本写的不会；缺了就是 RAW/TRIMMED 精灵**每次写 `spriteFrame` 一条** `_applySpriteSize → setContentSize` 空指针（帧动画 = 每帧一条）。守点 `test-prefab-uitransform`（全量扫 prefab + scene）。
- **弹窗 prefab 只留静态件**（#1689）：外壳只在运行时 `createDialog` 建，滚动框 `content` 恰好一枚行 prefab 实例；页脚整体退役（#1673）。
- **按钮 = `lib/ToneButton.prefab` 实例**（#1689）：文案与字号必须收成组件 props（实例改不到内部 `TextLabel`），`onLoad` 落到 Label。**底板只画一次**（#1697）：唯一实现 `paintTonePlate()`，三条路径共用；工厂末参是 `ToneKey` 不是色板对象；点击音与拦穿透在组件 `start()`。守点 `audit-ui-library`。
- 契约 `nodes` 表的键是**逻辑名**（`closeButton`），`@property` 侧才带 `Node` 后缀；断言比对时去后缀。
- **组件库只有一份**（`ui/prefabs/lib/`，11 枚）；页签条生成器只许调 `lib/tab-bar-part.cjs`、断言只许用 `lib/tab-bar-assert.cjs`。
- 嵌套实例：`appendPrefabInstance`；占位节点无 `_name/_children/_components`、override 走 `localID`、生成器不写 `.meta`；**override 要查值不只查存在**。**`nestedPrefabInstanceRoots` 只能写在根节点 `_prefab` 指向的那份 PrefabInfo 上**（#1686），守点 `audit-prefab-nesting`。
- 编辑器「保存全部」会**静默删节点 + 置空引用**（#1659）：prefab 单测红先 `git checkout <重存提交>~1 -- <prefab>`。代码 Graphics 现画的烘进 prefab 会消失 → 用 `FillRect`/`RoundRect`/`VectorPlate`/`ToneButton`。
- prefab 引用 prefab 走字段级资源引用（`@property({type: Prefab})`），别放场景静态注入（#1655）。
- **UI 文字只有一个来源 `lib/TextLabel.prefab`**（#1676）：嵌套实例里的组件不能被宿主 `@property` 引；删对象必须压缩数组 + 重映射 `__id__`；`value === undefined` 一律判默认。
- **全局字体** `font/global`（#1641）：换字体只覆盖 `resources/font/global.ttf`；`Login`/`RoleSelector`/`Loading` 与运行期 `createLabel` 仍要 `defaultFont`；换字体必查缺字。
- 状态身上特效按**记录**演（#1685）：`playMode` 只有 `loop` 循环、其余（含 `once`）按停尾帧，`lifeSeconds` 传 0 由 duration 管销毁；偏移 = 全局基准 + 当前朝向那一组。

## 仓库与远端
- `git fetch origin` 会卡 → `git fetch https://github.com/WebCoderT/olua.git master`。**别信本地 `origin/master` 的 ahead/behind 计数**（并发会话推进远端）→ 先 fetch 再判 `merge-base --is-ancestor HEAD FETCH_HEAD`，能快进就 `--ff-only`；URL fetch 不更新 `refs/remotes/*`，要 `update-ref` 手工对齐。
- 推 GitHub 用 https（SSH 22 不通）；推 Gitee 用 `GIT_SSH_COMMAND="ssh -o BatchMode=yes -o ConnectTimeout=15" git push gitee <branch>`；Gitee 只读镜像已删，别加回。
- `gh pr create` 要带 `--head WebCoderT:<branch>`；合并后补推两侧，一致性用 `ls-remote` 核对。
- **死分支判定不看 `--is-ancestor`**（squash 后永远判「未合并」）：判据 = PR 的 `mergeCommit` 是否在 master 历史里。清理三处同步：本地 `git branch -D` + GitHub `push --delete` + Gitee 同一条。

## 素材 / 部署 / admin（全量 → `skills/olua-deploy`、`skills/olua-admin-ui`）
- 素材缺图看 DB 带 icon 表 + `images.ts` + `audit-resource-refs`；`resources` 目录存在 ≠ 素材在位（#1658）：守卫看四棵素材树。
- **`client/assets/resources` 2026-12-01 起全量入库**（`.meta` 必随素材提交保 UUID）；Gitee 单仓 1GB 硬限：别整包替换，近上限先 `git count-objects -vH`。
- 那次「全量入库」漏了 312 个文件（`.git/info/exclude` 让素材树对 git 隐形，已删那三行）：按用户口径「与远程一致 = 删本地」执行，**客户端现缺登录界面 / HUD 摇杆 / 称号 / 战魂素材**，备份 `~/olua-resources-extra-20261201.tar.gz`。**ignored 文件 `git status` 看不见 → 一致性只能靠 `git ls-files` 计数。**
- `image-manifest.json` / `audio-manifest.json` 是生成产物、不入库；dev 选择器现扫目录。
- **素材目录改名 = 三处同批**（#1702）：管理端 `rootDir` + 库里存量完整路径（启动迁移按前缀收平）+ 文档/夹具；`audit-resource-refs` 第 5 层核 `rootDir` 与磁盘。
- compose：admin:80 唯一入口 / game:8080 / server:3100 / realtime:3101；本机无 docker，模板在服务器渲染。
- **管理端缩略图尺寸只由组件的 `size` 给**（#1720）：`GameIcon` 的 img 必须 `max-w-none`、`GameFrame`/`FrameAnimation` 画布必须 `maxWidth/maxHeight = size`。表格是 `w-full min-w-[720px]` auto-layout，preflight 的 `img{max-width:100%}` 让「图」列最小宽度算成 0 → 列被压到比 40 窄而高度不变 = 图标横向挤扁（`object-contain` 无效）。守点 `tools/test-thumbnail-size.ts`。
- 管理端**显示效果**可以离线验：`vite build` 的 `dist/assets/index-*.css` + `/tmp` 的 HTML（照抄真实类名）+ `Chrome --headless=new --no-sandbox --screenshot`，免登录免起服（老 `--headless` 截不出图）。
- admin token 唯一来源 `index.css @theme`，禁 Tailwind 内置色族与裸色值；异步字典只能订阅着读；画布 SVG 拖动容器 `select-none`；`Field` 是 `<label>`，放按钮要 `preventDefault`。
- 状态编辑弹窗用 `xl`（#1706）：13 列等级表靠 table auto-layout 压到 72px 一屏放下；`Input` 自带 `w-full` 且 CSS 里在 `w-16` 之后 → 写 `className="w-16"` 不生效，但当前自动收缩更稳，别改成外层定宽（窄窗口会横滚）。
- **异步清单要 `Layout` 预拉 + 模块缓存 + 版本号订阅**（#1646）；`ensure…()` 判据写「数据到手」；`gameData` 写完必须 `refreshGameData()`；档位选项按 `growthLevels`。
- **预览参考物必须读库里的当前值**（#1661）：裸模几何与缩放取 `useRoleAlign()`；与 `role.ts` 逐值一致由 `audit-shared-data` 守。
- 动画资源字段（称号 / 战魂）= `IconField` atlas + `atlasKeys`（服务端现扫、`.plist`+同名 `.png` 成对、支持子目录）+ `tileSize=72`；打开弹窗即重扫（无「重扫」按钮）；守点 `audit-shared-data`（#1700）。
- 格子级覆盖层先合并矩形再画（`cellsToRects`），禁「超过 N 个就不画」的静默兜底（#1645）。
- 两端共用算法放 `server/src/common/constants/<域>.ts` 且**必须自包含**（ESM 不容忍无扩展名相对 import），admin 直引不复制（#1649）。
- 动画预览唯一入口 `FrameAnimation`（#1664）；跨页共用的下拉清单抽 `components/<域>-library.ts`（模块缓存 + `invalidate`）。
- **技能特效记录没有「类别」**（#1736）：归属只由技能行 `effect_<slot>_id` 四列表达，任意记录能进任意槽位（服务端只校验存在）；四个槽位键仍叫 attack/skill/target/area（`SKILL_EFFECT_SLOT_*`），别把「槽位」和「记录归属」混成一件事。工作台参考物是纯预览选项（不落库），新建默认层级 `over`；下线这类字段的守点用「DTO 行首声明 / 建表段 / SQL 切片」四处扫，别用字符串包含（注释会假红）。
- **按记录字段过滤的预览要一路传到底**（#1731）：技能特效 `action` 必须卡片 / 灯箱 / 工作台三处同传，判据唯一一份 `effectAction.framesOfAction`（自包含、扫不到回落整包）；`FrameAnimation` 的帧缓存键必须带上该键，否则两条记录共用一份帧。
- **工作台参考物 = 技能表 `action` 的同名角色动作段**（#1740）：客户端施法播 `attack_far`（`ATTACK_FAR`），`attack_skill_1` 只是「攻击1」（重击近战，画面≈普攻）；四段可选 `stand`/`attack_near`/`attack_skill_1`/`attack_far`，表在 `admin/src/components/roleReferences.ts`，`cycle = 1 / defaultRoleSpeedRate[动作]`（别手填「看着舒服」的帧率）。守点 `tools/test-role-reference.ts`。

## 口径与登记
- 数字以现算为准（e2e 按脚本、client 按 `make client-test`、表数按 `config-tables.cjs`）；守点 `audit-docs-toc` + `audit-count-claims`。
- 新 PR 预判三处登记：`.env.example` + `config-leak-allowlist.json` 顶层 `entries` + `EXPECTED_CONFIG_KEYS`；新 e2e 脚本补 `run-e2e.cjs` 的 `WEIGHT`；新审计脚本会被 `tools/audit-*.cjs` 自动收编（记得跑 `audit-count-claims --write`）。
- `audit-count-claims --write` 只改它认的写法 → 审绿 ≠ 全仓数字对，改完自己 grep 旧数字；它把 §九 e2e 表里反引号包着的词都当套件名 → 表格单元里别给字段名加反引号。
- 收口类 issue 关了就回去划文档缺口表（`~~原文~~` + 已修 #nnnn）。
