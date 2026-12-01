# olua 长期记忆（索引）

> 只留「每条 PR 都要照着做的规则」，一句一条。细节（含本节迁出的原文）→ `topics/架构不变量.md`、`topics/踩坑速查.md`、`topics/进度年表.md`、`topics/登记清单.md`；做法 → `.workbuddy/skills/`。

## 纪律
- issue → 分支 → PR（「关联 #n」不写 Closes）→ 本地门禁绿 → squash → 手动 `gh issue close`；gh 正文/评论一律 `--body-file`。
- 门禁 = `make ci-static` + `make e2e-all` + `make client-test`；不跑 CI 判据；用户不说「你自己测试」就只到 `make client-check`。
- 要跑 e2e：分支先 `merge --no-ff` 进本地 master 跑，绿了才 PR；不许先合远程再跑。
- 主仓只停 master；改动在 `~/worktrees/olua-<issue>`；合并后立刻同步并删分支/worktree。并行会话会 reset 主仓 → 验证一律在 worktree，feature 写完立刻 push。
- 多会话：动笔前 `git status` 认领，只 `git add <明确路径>`；worktree 补 `client/temp/declarations`（`cp -R`）与 `client/assets/resources`（整树 `cp -al`，禁 `ln -s`）。
- 仓库 PUBLIC：密钥 / IP / 邀请码 / JWT / 证书不进库；`website/` 默认不动；官网数字改前跑 `project.html` 注释里的复算命令。
- 现状 ≠ 正确：先按行号实测 `server/src` + `admin/src`；待决定项实时问；文档禁写「不做」，写「暂时放置 + 重开条件」。
- **`git reset --hard` 会连未提交的记忆改动一起冲掉**（#1681 实测丢过 MEMORY.md 重写）：顺序只能是「先同步 → 再写记忆 → 立刻 `memory: #nnnn` 提交」；中途要 reset 先 `git stash -u`。日日志先 `tail` 再 `cat >>`。
- 跑 `--write` 脚本后必须 `git add -A`（自动 stage 过的文件改了不进 index）。
- 反证（故意弄红）**先 `cp` 备份原文件、结束 `cp` 回来**；别用 `git checkout -- <file>` 还原 —— 会把该文件**尚未提交的真实改动**一起回滚（#1669 实测丢了 `BagDialog.prefab` + `prefab-builder.cjs`）。伪造「旧实例」要连同 `instance` 一起克隆；反证脚本必须自带「改动真的生效」断言（#1673 的 `export default class` 实测）。

## 测试与门禁
- 只校验代码不校验数据：形状 / 字段名 / 映射 / 状态机 / 存在性进断言，数值 / 次数 / 位移不进；`waitFor` 验「确实发生」。
- 源码断言切方法体按大括号配对；改守点必须反证（名字写错拿空串）。锁格式不锁数值 · 显示效果不写断言 · 时序别赌 wall-clock · 改日志格式全仓搜文案 · 改 src 先 build · 红时先读服务端日志。
- **`make e2e-all` 自己不构建**：e2e 前 `rm -rf server/dist && make server-build`，否则旧 dist 会让「已下线的列/字段」类断言全红（#1681 又踩：`test:e2e:skill-effect` 报 #1680 已删的六列）。e2e 自己塞配置（`server/test/lib/config-fixtures.cjs`），`:memory:` 库没法提前塞 → 改文件库。
- `configs-sandbox.check` 条件在前（写反 = 假绿）；主仓 `audit-resource-refs` 读本地 dev 库会误报断链，worktree 无库才是 CI 形态。
- 合并前 / 同步 master 后 / PR 合并后各跑一次 `make ci-static`；工具链：只信 Grep 工具、`perl -pi -e`、`curl --noproxy '*'`。
- **只有 WS 入口的路（出手判定链 / 实时帧）不要造 WS 夹具**：抄 `e2e-soak` 的进程内起 Nest + `app.get(Service)` 直调；用服务自带的 `dropAccount` 隔离两次判定；不赌 wall-clock（#1678）。
- 反证也可以打在 **`dist/`** 上（改一行编译产物再 `cp` 回备份），省掉两轮 build；但之后必须重新 build 才能跑正式门禁。
- **下线旧字段 = 三处同批删**（建表 + `dropColumnIfExists`（删前打 warn 行数）、DTO/仓储/缓存、客户端回落分支）；e2e 旧迁移断言改写成反向守点；守点用**方法体切片**别用整文件正则；`whitelist` 没开 `forbidNonWhitelisted` 时 PATCH 未知字段是 200，断言写「回执里没这个键」。#1670 #1680

## 架构不变量（全量 → `topics/架构不变量.md`）
- 服务端权威：BizException 400 · 乐观锁 409+20006 · 校验 40000 · 失败 `data` 恒 null · 客户端零决策零兜底；移动是刻意例外（客户端演算 + 4Hz 上报）。
- 区 = 服务端上下文不是参数：玩家侧零 `zoneId`；取别区对象 404；管理端 `X-Zone-Id` 必填。守点 `audit-zone-scope`/`audit-admin-zone`/`audit-server-boundaries`/`audit-admin-ui`。
- 启动一行都不写（配置唯一来源是运营录入/导入）：空表不是 bug，运行时不回落出厂值；写侧一律 upsert。刷怪区按 `nextRefreshAt` epoch 网格 + `randomSpawnCount`；`min = max` 合法，启动期不许改 `min`。
- 地图碰撞只认 tile 格子（索引可为负）；跨进程指令落表 + 轮询；管理端不直接改内存。
- 成长线等级号手填（#1643）：新建一律 `max(upgrade_order)+1` 进链（称号仅 `upgrade` 渠道，战魂全量）；删行只删配置不碰存档，确认框写明善后。
- **状态技能（分类 2）没有伤害系数**（#1680）：管理端不渲染、保存强制 `[]`（残留系数会让 `skillMaxLevelOf` 按系数封顶 → 之后升级判 20036）；校验跳过。守点 `tools/test-skill-editor.ts`。
- 技能数值 + 递归扫盘 key + `Record` 形参吃不了 interface → `topics/踩坑速查.md`「技能数值四条 / 递归扫盘」（四条记牢：**四张**按等级的表同一口径 index+1、空表 = 0；`skillMaxLevelOf` 有系数就按系数档数封顶；「0 = 不限制」字段**不许 coerce**；**成本类单值已全部下线**（#1684 删了 `cooldown` / `mp_cost`，别再把「表空回落单值」加回来））。

## 客户端 / 引擎（全量 → `skills/olua-client`）
- 玩家碰撞体 = 圆 r=18；取碰撞范围一律走基类 `Collider2D`（只认 `BoxCollider2D` → 穿怪）。
- HUD 固定件全 prefab（#1632）：留空槽位 + `onLoad` 现画；一份多用的差异走 `@property` 且必须在 `addChild` 前给；「清空重建」留 keep 集合。
- 弹窗外壳全实例（#1662）：外壳 = 1 枚 `DialogFrame` 实例，override 只放尺寸/标题/眉题，文案只许在 override 里；**页脚已整体退役**（#1673），守点反向（不许 `Foot*` 节点 / `foot` 字样 / 孤儿 override）。
- **组件库只有一份**（`client/assets/ui/prefabs/lib/`，10 枚）：`TextLabel`（文字唯一来源）/ `TabBar`（页签条唯一来源，8 份弹窗全用它）/ `TabItem` / `Dot`（提示圆点）/ `ToneButton` / `Badge` / `Card` / `Slot` / `ListRow` / `GlassPanel`。页签条生成器只许调 `lib/tab-bar-part.cjs` 的 `addTabBar`（四位几何显式传），断言只许用 `lib/tab-bar-assert.cjs`。守点 `tools/audit-ui-library.cjs`（dialogs 下不许裸 `TabItem` / 库件不许成死件 / `tone` 必须白名单）。细节 → `skills/olua-client` + `topics/踩坑速查.md`「#1681 组件库」。
- 按钮色板：六档暗底彩字（`primary/normal/gold/danger/ghost/disabled`）+ 四档实底语义色（`solidJade` 绿 / `solidEmber` 红 / `solidGold` 黄 / `solidStone` 灰）。要「一眼认语义」用实底组；`ToneButton.onTap` 禁用态不触发回调。
- 嵌套实例：`appendPrefabInstance(b,parentId,opt)`；细则（占位节点 / `localID` override / `builder.add()` 返 index / 重跑生成器的 `fileId` 噪声）→ `topics/踩坑速查.md`。**override 要查值不只查存在**；预览内容块按 `CONTENT_INSTANCES` 清单引用，没迁的弹窗进 `REMAINING` 登记重开条件。
- **`nestedPrefabInstanceRoots` 只能写在「根节点 `_prefab` 指向的那份 PrefabInfo」上**（#1686）：引擎 `expandNestedPrefabInstanceNode(node)` 只读 `node.prefab`（node = `prefab.data`），写错位置 = 整份 prefab 的实例不展开、`getComponent(Label)` 全 null（HUD 文字整片消失 / `MessageLog.render()` 崩掉 `Game.start`）。断言禁写 `some(o => nested.length === n)`（「某一份有就过」正是它漏掉错位），要判「根那份集合 == 全部占位节点」；守点 `tools/audit-prefab-nesting.cjs`，数据修补 `client/tools/fix-nested-roots.cjs`。
- 编辑器「保存全部」会**静默删节点 + 置空引用**（#1659）：prefab 单测红先 `git checkout <重存提交>~1 -- <prefab>`，别改测试期望值。
- prefab 引用 prefab = 字段级资源引用（`@property({type: Prefab})` + `{__uuid__, __expectedType__:"cc.Prefab"}`），与节点级嵌套两件事；别放场景静态注入（#1655），生成器从 `.prefab.meta` 现读 uuid。
- prefab 三形态（`editor_preview` 隐藏 / `onTap` 只接一次 / inactive 单独 `applyDefaultFont`）见 topics；**代码 Graphics 现画的烘进 prefab 会消失** → 用 `FillRect`/`RoundRect`/`VectorPlate`/`ToneButton`。
- 声音 / Win 原生包 / 根证书细则 → `topics/踩坑速查.md`（循环音、`client-release-sync`、`native-ca.ts` 不入库）。
- **UI 文字只有一个来源 `lib/TextLabel.prefab`**（#1676，裸 `cc.Label` 只剩本体 + `DialogFrame` Title/Eyebrow 豁免），新 prefab 不许再建 `cc.Label`（`audit-text-label`）。三条硬规矩：① 嵌套实例里的组件不能被宿主 `@property` 引（`@property({type:Node}) xNode` + getter）；② 删对象必须压缩数组 + 重映射 `__id__`（0 个 null 洞）；③ `value === undefined` 一律判默认（空值 override）。
- **全局字体** `font/global`（#1641）：换字体只覆盖 `resources/font/global.ttf`；`Login`/`RoleSelector`/`Loading` 与运行期 `createLabel` 仍要 `defaultFont`；换字体必查缺字。

## 仓库与远端
- 本机：`origin` = fetch/push 都指 `git@github.com:WebCoderT/olua.git`（2026-12-01 实测，与旧记录「push 指 Gitee」不同）；另有 `gitee` remote。`git fetch origin` 会卡 → 用 `git fetch https://github.com/WebCoderT/olua.git master` + `reset --hard FETCH_HEAD`。
- 推 GitHub 用 https（SSH 22 不通）；推 Gitee 用 `GIT_SSH_COMMAND="ssh -o BatchMode=yes -o ConnectTimeout=15" git push gitee <branch>`。Gitee 只读镜像已删，别加回。
- 合并 PR 后补推两侧；`gh pr merge --squash` 不删 Gitee 分支；一致性用 `ls-remote` 核对，别用 `--mirror`。

## 素材 / 部署 / admin（全量 → `skills/olua-deploy`、`skills/olua-admin-ui`）
- 素材缺图看 DB 带 icon 表 + `images.ts` + `audit-resource-refs.cjs`；border/bg 的 key 就是资源名；装备素材按部位分树。`client/assets/resources` 目录存在 ≠ 素材在位（#1658）：守卫看四棵素材树。
- compose：admin:80 唯一入口 / game:8080 / server:3100 / realtime:3101；本机无 docker，模板渲染在服务器做。
- admin token 唯一来源 `index.css @theme`，禁 Tailwind 内置色族与裸色值；异步字典只能订阅着读；画布 SVG 拖动容器 `select-none`；`Field` 是 `<label>`，放按钮必须 `preventDefault`。
- **异步清单要 `Layout` 预拉 + 模块缓存 + 版本号订阅**（#1646）；`ensure…()` 判据写「数据到手」；`gameData` 是登录快照，写完配置行必须 `refreshGameData()`；档位选项按 `growthLevels`。
- **预览参考物必须读库里的当前值**（#1661）：裸模几何与缩放都取 `useRoleAlign()`；catalog 与 `role.ts` 逐值一致由 `audit-shared-data` 守。
- 格子级覆盖层先合并矩形再画（`cellsToRects`），禁「超过 N 个就不画」的静默兜底（#1645）。
- 两端共用算法放 `server/src/common/constants/<域>.ts` 且**必须自包含**（ESM 不容忍无扩展名相对 import），admin 直引不复制。#1649
- 动画预览唯一入口 `FrameAnimation`（#1664）；特效四类槽位 / 两套取景口径 → `topics/踩坑速查.md`「admin 异步清单 / 预览参考物 / 特效取景」。

## 口径与登记
- 数字以现算为准（e2e 按脚本、client 按 `make client-test`、表数按 `config-tables.cjs`）；守点 `audit-docs-toc` + `audit-count-claims`。
- 新 PR 预判三处登记：`.env.example` + `config-leak-allowlist.json` 顶层 `entries` + `EXPECTED_CONFIG_KEYS`；新 e2e 脚本补 `run-e2e.cjs` 的 `WEIGHT`；新审计脚本会被 `tools/audit-*.cjs` 自动收编（记得跑 `audit-count-claims --write`）。
- `audit-count-claims --write` 只改它认的写法：词序一变就静默过期 → **审绿 ≠ 全仓数字对**，改完自己 grep 旧数字。
- 收口类 issue 关了就回去划文档缺口表（`~~原文~~` + 已修 #nnnn）。
