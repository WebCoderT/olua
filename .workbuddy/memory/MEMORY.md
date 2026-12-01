# olua 长期记忆（索引）

> 只留「每条 PR 都要照着做的规则」，一句一条。细节 → `topics/`（架构不变量 / 踩坑速查 / 进度年表 / 登记清单）；做法 → `.workbuddy/skills/`。

## 纪律
- issue → 分支 → PR（「关联 #n」不写 Closes）→ 本地门禁绿 → squash → 手动 `gh issue close`；gh 正文/评论一律 `--body-file`。
- 门禁 = `make ci-static` + `make e2e-all` + `make client-test`；用户不说「你自己测试」就只到 `make client-check`。
- 要跑 e2e：分支先 `merge --no-ff` 进本地 master 再跑，绿了才 PR（不许先合远程）。
- 主仓只停 master，改动在 `~/worktrees/olua-<issue>`；合并后立刻同步 + 删分支/worktree。并行会话会 reset 主仓 → 验证一律在 worktree，feature 写完立刻 push。
- 多会话：动笔前 `git status` 认领，只 `git add <明确路径>`；worktree 补 `client/temp/declarations`（`cp -R`）。**`client/assets/resources` 2026-12-01 起全量入库，worktree 自带，别再 `cp -al`**（目标目录已存在会多套一层，#1700 就是这么 404 的）。
- 仓库 PUBLIC：密钥 / IP / 邀请码 / JWT / 证书不进库；`website/` 默认不动（改数字前跑 `project.html` 注释里的复算命令）。
- 现状 ≠ 正确：先按行号实测 `server/src` + `admin/src`；待决定项实时问；文档禁写「不做」，写「暂时放置 + 重开条件」。
- **同步主仓顺序只能是「先 `reset --hard` → 再写记忆 → 立刻 `memory: #nnnn` 提交」**：`reset --hard` 会连未提交的记忆一起冲掉（#1681、#1685 各丢一次）；中途要 reset 先 `git stash -u`。日日志先 `tail` 再 `cat >>`。
- 跑 `--write` 脚本后必须 `git add -A`（自动 stage 过的文件改了不进 index）。
- 反证先 `cp` 备份、结束 `cp` 回来；别用 `git checkout -- <file>` 还原（会连带回滚尚未提交的真实改动，#1669 丢过 `BagDialog.prefab`）。伪造「旧实例」要连同 `instance` 一起克隆；反证脚本必须自带「改动真生效」断言（#1673）。
- 本地 master 有未推的 memory 提交时先 `git push <sha>:master` 快进远端再开 PR：否则 PR 基线停在旧 master，memory 提交会被算进 PR diff；补推后 `gh pr close/reopen` 刷新 `baseRefOid`，PR 才只剩 feature 提交（#1700）。

## 测试与门禁
- 只校验代码不校验数据：形状 / 字段名 / 映射 / 状态机 / 存在性进断言，数值 / 次数 / 位移不进；`waitFor` 验「确实发生」。
- 源码断言切方法体按大括号配对；改守点必须反证（名字写错拿空串）。锁格式不锁数值 · 显示效果不写断言 · 别赌 wall-clock · 改日志格式全仓搜文案 · 改 src 先 build · 红时先读服务端日志。
- `make e2e-all` 自己不构建：e2e 前 `rm -rf server/dist && make server-build`（旧 dist 会让「已下线列」类断言全红）。e2e 自己塞配置（`server/test/lib/config-fixtures.cjs`）；`:memory:` 库没法提前塞 → 改文件库。
- `configs-sandbox.check` 条件在前（写反 = 假绿）；主仓 `audit-resource-refs` 读本地 dev 库会误报，worktree 无库才是 CI 形态。
- 合并前 / 同步 master 后 / PR 合并后各跑一次 `make ci-static`；工具链：只信 Grep 工具、`perl -pi -e`、`curl --noproxy '*'`。
- 只有 WS 入口的路（出手判定 / 实时帧）不要造 WS 夹具：抄 `e2e-soak` 进程内起 Nest + `app.get(Service)` 直调；用自带 `dropAccount` 隔离；不赌 wall-clock（#1678）。要验启动期迁移就在**同一进程里** `app.close()` + 重新 `NestFactory.create`（文件库），比 spawn 子进程轻一档（#1684 / #1685）。
- 反证也可以打在 `dist/` 上（改一行编译产物，完了 `cp` 回备份）省两轮 build；之后必须重新 build 再跑正式门禁。
- 下线旧字段 = 三处同批删（建表 + `dropColumnIfExists`（删前打 warn 行数）+ DTO/仓储/缓存 + 客户端回落分支）；e2e 旧迁移断言改写成反向守点；守点用**方法体切片 + 行首列定义匹配**（注释里提旧列名会假红）；`whitelist` 没开 `forbidNonWhitelisted` 时 PATCH 未知字段是 200，断言写「回执里没这个键」。#1670 #1680 #1685
- 管理端列表接口 `size` 上限 100（`PageQueryDto`）：写 200 是整页 400、`data` 为 null → e2e 断言整片假红、页面只显示「读取失败」（#1693）。前端要全量就 `PAGE_SIZE=100` + 按 `total` 翻页；守点 `audit-admin-list-size`（扫 `.list(` 括号里的字面量，注释不算）。

## 架构不变量（全量 → `topics/架构不变量.md`）
- 服务端权威：BizException 400 · 乐观锁 409+20006 · 校验 40000 · 失败 `data` 恒 null · 客户端零决策零兜底；移动是刻意例外（客户端演算 + 4Hz 上报）。
- 区 = 服务端上下文不是参数：玩家侧零 `zoneId`；取别区对象 404；管理端 `X-Zone-Id` 必填。守点 `audit-zone-scope`/`audit-admin-zone`/`audit-server-boundaries`/`audit-admin-ui`。
- 启动一行都不写（配置唯一来源是运营录入/导入）：空表不是 bug，运行时不回落出厂值；写侧一律 upsert。刷怪区按 `nextRefreshAt` epoch 网格 + `randomSpawnCount`；`min = max` 合法，启动期不许改 `min`。
- **配置快照入库**（#1704）：`server/data/config-sync.sql` 跟着 git 走，是**多端协作的版本基线**（286KB / 一行一条 INSERT，可 diff 可三方合并）。但它只给人导入用 —— 启动仍然一行不读，导入只能在管理端点。流程固定为 `git pull` → 导入 → 改 → 导出 → 提交；**跳过导入直接改 = 导出时整份覆盖别人的改动**（快照全量、导入整表替换）。守点 `audit-config-snapshot`：正文任何 `INSERT/DELETE` 落在 `RUNTIME_TABLES` 上就红（防账号 hash 进 PUBLIC 仓库）。`.db` 永远不能提交：二进制不可合并 + 148M 里 147M 是 freelist 空洞 + 含 hash/存档/审计。
- 地图碰撞只认 tile 格子（索引可为负）；跨进程指令落表 + 轮询；管理端不直接改内存。
- 成长线等级号手填（#1643）：新建一律 `max(upgrade_order)+1` 进链（称号仅 `upgrade` 渠道，战魂全量）；删行只删配置不碰存档，确认框写明善后。
- 状态技能（分类 2）没有伤害系数、也没有任何战斗效果（#1680 / #1691）：管理端不渲染、保存强制 0（残留会让 `skillMaxLevelOf` 按系数封顶 → 之后升级判 20036）、校验跳过。**释放限制只有施法距离 / 等级需求 / 动作锁**；击退 / 拉人 / 暴击 / 破防 / 连击一律走「特殊效果」按需勾选（不勾 = 提交 0、隐藏的不校验）。守点 `tools/test-skill-editor.ts`。
- 技能数值四条：**四张**按等级的表同一口径（index+1、空表 = 0、越档取末档）；`skillMaxLevelOf` 有系数就按系数档数封顶；「0 = 不限制」字段**不许 coerce**；**成本类单值已全部下线**（#1684 删 `cooldown`/`mp_cost`，别把「表空回落单值」加回来）。
- 配置行增删（#1696）：技能 / 状态都能建删，**id 段位 = 归属**（技能角色 1000–8999、怪物 9000–9999；状态角色 2000–8999、怪物 9000–9999）—— 规则只在 `common/constants/config-id.ts`（`ownerOfConfigId` 推断 + `idRuleText` 文案，DTO / service / 管理端三处共用）。删除一律**拒删并点名引用方**（状态 ← `skills.status_id`、技能 ← 怪物挂载），运行中的 `role_status` 不拦。角色技能放开的前提是客户端技能列表早改成按快照 `occupation` 重建 —— 「清单固定在客户端」这类理由要当场验证是否过期。
- **状态身上特效 = `statuses.effect_id` 关联 `skill_effects` 一行**（#1685，**不限类别**）：资源 / 8 方向偏移 / 缩放 / 播放形态全读记录，状态侧没有第二套；旧五列（effect + hold_last + 三挂点）已删，迁移按「资源+形态+偏移+缩放」四元组**复用**同一条记录；删特效前必须连状态引用一起查（409 点名「状态 9501 xxx」）。

## 客户端 / 引擎（全量 → `skills/olua-client` + `topics/踩坑速查.md`）
- 玩家碰撞体 = 圆 r=18；取碰撞范围一律走基类 `Collider2D`（只认 `BoxCollider2D` → 穿怪）。
- HUD 固定件全 prefab（#1632）：留空槽位 + `onLoad` 现画；一份多用走 `@property` 且必须在 `addChild` 前给；「清空重建」留 keep 集合。
- **弹窗 prefab 只留静态件**（#1689）：`editor_preview` / `preview_*` 全仓零命中，外壳只在运行时 `createDialog` 建（prefab 里 0 枚 `DialogFrame`）；滚动框 `content` 恰好一枚行 prefab 实例。页脚整体退役（#1673），守点反向。
- **按钮 = `lib/ToneButton.prefab` 实例**（#1689）：生成器用 `b.toneButton()`（6 条 override：name/lpos/size/tone/fontSize/text）；**文案与字号必须收成组件 props**（实例改不到内部 `TextLabel`，第二层嵌套），`onLoad` 落到 Label；宿主写 `xxxButtonNode` + getter。守点 `audit-ui-library` 扫裸 `ToneButton` + override 里的 `tone`。
- **按钮底板只画一次**（#1697）：唯一实现是 `ToneButton.paintTonePlate()`；三条路径共用 —— prefab 实例 / `ToneButton.getPrefab()`+instantiate / `ToneButton.create()`（纯代码，**不依赖 prefab 注入**，Login·RoleSelector 靠它）。工厂（`createToneButton`/`Big`/`Middle`/`Small`）只组装不画，末参是 **`ToneKey`（`"ghost"`）不是色板对象**；点击音与拦穿透在组件 `start()`，调用点别再绑。守点 `audit-ui-library` 第 2b 段（文件级 `roundRect`+`fillTopRatio`+≥4 次 `.rect(`）。
- 契约 `nodes` 表的键是**逻辑名**（`closeButton`），`@property` 侧才带 `Node` 后缀（`closeButtonNode`）；断言比对时去后缀，别拿改名去「对齐」两边。
- **组件库只有一份**（`ui/prefabs/lib/`，11 枚：`TextLabel`/`TabBar`/`TabItem`/`Dot`/`ToneButton`/`Badge`/`Card`/`Slot`/`ListRow`/`GlassPanel`/`ShowLine`）。页签条生成器只许调 `lib/tab-bar-part.cjs`，断言只许用 `lib/tab-bar-assert.cjs`；守点 `audit-ui-library`。
- 按钮色板：六档暗底彩字 + 四档实底语义色（`solidJade`/`solidEmber`/`solidGold`/`solidStone`）；`ToneButton.onTap` 禁用态不触发。
- 嵌套实例：`appendPrefabInstance`；占位节点无 `_name/_children/_components`、override 走 `localID`、`builder.add()` 返 index、生成器不写 `.meta`；**override 要查值不只查存在**；列表样板行按 `prefab-content.cjs` 的 `CONTENT_SAMPLES` 登记，没有行 prefab 的 content 留空。
- **`nestedPrefabInstanceRoots` 只能写在「根节点 `_prefab` 指向的那份 PrefabInfo」上**（#1686）：写错位置 = 实例不展开、`getComponent(Label)` 全 null。断言禁写 `some(o => nested.length === n)`；守点 `audit-prefab-nesting`，修补 `fix-nested-roots.cjs`。
- 编辑器「保存全部」会**静默删节点 + 置空引用**（#1659）：prefab 单测红先 `git checkout <重存提交>~1 -- <prefab>`。**代码 Graphics 现画的烘进 prefab 会消失** → 用 `FillRect`/`RoundRect`/`VectorPlate`/`ToneButton`。
- prefab 引用 prefab = 字段级资源引用（`@property({type: Prefab})` + `{__uuid__, __expectedType__:"cc.Prefab"}`），别放场景静态注入（#1655）。
- **UI 文字只有一个来源 `lib/TextLabel.prefab`**（#1676，裸 `cc.Label` 只剩本体 + `DialogFrame` Title/Eyebrow 豁免）：① 嵌套实例里的组件不能被宿主 `@property` 引（`@property({type:Node}) xNode` + getter）；② 删对象必须压缩数组 + 重映射 `__id__`；③ `value === undefined` 一律判默认。
- **全局字体** `font/global`（#1641）：换字体只覆盖 `resources/font/global.ttf`；`Login`/`RoleSelector`/`Loading` 与运行期 `createLabel` 仍要 `defaultFont`；换字体必查缺字。
- 状态身上特效按**记录**演（#1685）：`playMode` 只有 `loop` 循环、其余（含 `once`）按停尾帧，`lifeSeconds` 传 0 由 duration 管销毁；偏移 = 全局基准 + 当前朝向那一组。声音循环音 / Win 原生包 / 根证书 → `topics/踩坑速查.md`。

## 仓库与远端
- 本机：`origin` 的 fetch/push 都指 GitHub（2026-12-01 实测）；另有 `gitee` remote。`git fetch origin` 会卡 → `git fetch https://github.com/WebCoderT/olua.git master` + `reset --hard FETCH_HEAD`。**别信本地 `origin/master` 的 ahead/behind 计数**：并发会话会推进远端，本地引用停在旧点（#1702 后显示 ahead 40，实际远端已多 4 提交）→ 先 fetch 再判 `merge-base --is-ancestor HEAD FETCH_HEAD`，能快进就 `merge --ff-only`。
- 推 GitHub 用 https（SSH 22 不通）；推 Gitee 用 `GIT_SSH_COMMAND="ssh -o BatchMode=yes -o ConnectTimeout=15" git push gitee <branch>`。Gitee 只读镜像已删，别加回。
- `gh pr create` 在该仓库要带 `--head WebCoderT:<branch>`（分支走 https 推，gh 认不出本地 remote）。
- 合并 PR 后补推两侧；`gh pr merge --squash` 不删 Gitee 分支；一致性用 `ls-remote` 核对，别用 `--mirror`。
- **死分支判定不看 `--is-ancestor`**：squash 合并后分支 tip 必不在 master 历史里，永远判「未合并」。判据 = PR 的 `mergeCommit` 是否在 master 历史里（`gh pr list --head <b> --json state,mergeCommit`），PR CLOSED 无 mergeCommit 的再看 master 里对应功能文件在不在。清理要三处同步：本地 `git branch -D` + GitHub `push --delete` + Gitee 同一条（Gitee 可能缺分支，删前先 `ls-remote --heads`）。

## 素材 / 部署 / admin（全量 → `skills/olua-deploy`、`skills/olua-admin-ui`）
- 素材缺图看 DB 带 icon 表 + `images.ts` + `audit-resource-refs`；border/bg 的 key 就是资源名；装备素材按部位分树。`resources` 目录存在 ≠ 素材在位（#1658）：守卫看四棵素材树。
- **`client/assets/resources` 2026-12-01 起全量入库**（450 素材 122.6M + 578 个 `.meta` 6.36M，`.DS_Store` 仍忽略）；`.meta` 必随素材提交保 Cocos UUID。双远端 Gitee 个人版单仓 1GB 硬限：按文件增删改没问题，别整包替换（旧 blob 留历史），近上限时先 `git count-objects -vH` 量再决定清历史 / 迁 LFS（GitHub only）/ 拆仓。
- **「全量入库」其实漏了 312 个文件**（2026-12-01 晚查实）：`.git/info/exclude` 里有 `client/assets/resources`（还重复三次，本机私有、不进库），它让整棵素材树对 git 隐形 → `soul/` 148、`title/` 136、`ui/hud/`（摇杆）、`ui/login/`（背景按钮）从未被 tracked。用户口径「client 下的 resources 与远程完全一致」= **删本地**，已按此执行：本地 = 远程 = 1029 个文件，`info/exclude` 那三行已删。**代价：客户端现在缺登录界面 / HUD 摇杆 / 称号 / 战魂素材**；312 个文件备份在 `~/olua-resources-extra-20261201.tar.gz`（105M，解压到 `client/assets/resources` 即还原）。
- `image-manifest.json` / `audio-manifest.json` 是 `make image-manifest` 的生成产物、不入库；dev 选择器现扫目录，删掉不影响开发。
- **素材目录改名 = 三处同批**（#1702）：管理端 `rootDir` + 库里存量的完整路径（启动迁移按前缀收平，漏了 = 客户端静默空白）+ 文档/夹具；`audit-resource-refs` 第 5 层扫 `admin/src` 的 `rootDir="..."` 核对磁盘（只扫 rootDir，placeholder 是示例不扫）。
- compose：admin:80 唯一入口 / game:8080 / server:3100 / realtime:3101；本机无 docker，模板在服务器渲染。
- admin token 唯一来源 `index.css @theme`，禁 Tailwind 内置色族与裸色值；异步字典只能订阅着读；画布 SVG 拖动容器 `select-none`；`Field` 是 `<label>`，放按钮要 `preventDefault`。
- **异步清单要 `Layout` 预拉 + 模块缓存 + 版本号订阅**（#1646）；`ensure…()` 判据写「数据到手」；`gameData` 是登录快照，写完必须 `refreshGameData()`；档位选项按 `growthLevels`。
- **预览参考物必须读库里的当前值**（#1661）：裸模几何与缩放都取 `useRoleAlign()`；catalog 与 `role.ts` 逐值一致由 `audit-shared-data` 守。
- 动画资源字段（称号 / 战魂）= `IconField` atlas 网格 + `atlasKeys`（服务端现扫、`.plist`+同名 `.png` 成对、支持子目录）+ `tileSize=72`；打开弹窗即重扫（无「重扫」按钮）；守点 `audit-shared-data` 禁回 `<Select value={animation}>`（#1700）。
- 格子级覆盖层先合并矩形再画（`cellsToRects`），禁「超过 N 个就不画」的静默兜底（#1645）。
- 两端共用算法放 `server/src/common/constants/<域>.ts` 且**必须自包含**（ESM 不容忍无扩展名相对 import），admin 直引不复制。#1649
- 动画预览唯一入口 `FrameAnimation`（#1664）；下拉清单跨页共用就抽 `components/<域>-library.ts`（模块缓存 + `invalidate`，别各页各拉一份，#1685 的 `effect-library.ts`）。

## 口径与登记
- 数字以现算为准（e2e 按脚本、client 按 `make client-test`、表数按 `config-tables.cjs`）；守点 `audit-docs-toc` + `audit-count-claims`。
- 新 PR 预判三处登记：`.env.example` + `config-leak-allowlist.json` 顶层 `entries` + `EXPECTED_CONFIG_KEYS`；新 e2e 脚本补 `run-e2e.cjs` 的 `WEIGHT`；新审计脚本会被 `tools/audit-*.cjs` 自动收编（记得跑 `audit-count-claims --write`）。
- `audit-count-claims --write` 只改它认的写法：词序一变就静默过期 → **审绿 ≠ 全仓数字对**，改完自己 grep 旧数字。它把 §九 e2e 表里**任何反引号包着的词**都当套件名 → 表格单元里别给字段名加反引号（写 `PATCH effectId`，不加引号）。
- 收口类 issue 关了就回去划文档缺口表（`~~原文~~` + 已修 #nnnn）。
