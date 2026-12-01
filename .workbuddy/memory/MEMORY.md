# olua 长期记忆（索引）

> 细节展开 → `topics/架构不变量.md`、`topics/踩坑速查.md`、`topics/进度年表.md`、`topics/登记清单.md`；做法 → `.workbuddy/skills/`。
> 本文件只留「每条 PR 都要照着做的规则」，一句话一条；细节别搬回来（会超限被截断）。

## 纪律
- issue → 分支 → PR（「关联 #n」，不写 Closes）→ 本地门禁绿 → squash → 手动 `gh issue close`；gh 正文/评论一律 `--body-file`。
- 门禁 = `make ci-static` + `make e2e-all` + `make client-test`；不跑 CI；用户不说「你自己测试」就只到 `make client-check`。
- 要跑 e2e：分支先 `merge --no-ff` 进本地 master 跑门禁，绿了才 push 分支 + PR；不许先合远程再跑。
- 主仓只停 master；改动在 `~/worktrees/olua-<issue>`；合并后立刻同步并删分支/worktree。并行会话会 reset 主仓 → 验证一律在 worktree，feature 写完立刻 push。
- 多会话：动笔前 `git status` 认领，只 `git add <明确路径>`；worktree 补 `client/temp/declarations`（`cp -R`）与 `client/assets/resources`（整树 `cp -al`，禁 `ln -s`）。
- 仓库 PUBLIC：密钥 / IP / 邀请码 / JWT / 证书不进库；`website/` 默认不动；官网数字改前跑 `project.html` 注释里的复算命令。
- 现状 ≠ 正确：先按行号实测 `server/src` + `admin/src`；待决定项实时问；文档禁写「不做」，写「暂时放置 + 重开条件」。
- 日日志先 `tail` 再 `cat >>`；`git fetch && reset --hard` 之后才写记忆，单独 `memory: #nnnn …` 提交。
- 跑 `--write` 脚本后必须 `git add -A`（自动 stage 过的文件改了不进 index）。
- 反证（故意弄红验证守点）**先 `cp` 备份原文件、结束 `cp` 回来**；别用 `git checkout -- <file>` 还原 —— 那会把该文件**尚未提交的真实改动**一起回滚（#1669 实测丢了 `BagDialog.prefab` + `prefab-builder.cjs`）。伪造「旧实例」要连同 `instance` 一起克隆（只塞 `asset.__uuid__` 会被前置过滤挡掉 → 假绿）；反证脚本必须自带「改动真的生效」断言（`replace` 目标字符串写错 = 空操作 = 照绿，#1673 的 `export default class` 实测）。

## 测试与门禁
- 只校验代码不校验数据：形状 / 字段名 / 映射 / 状态机 / 存在性进断言，数值 / 次数 / 位移不进；`waitFor` 验「确实发生」，准备用 `changes` 别事后 `COUNT`。
- 源码断言切方法体按大括号配对；改守点必须反证（名字写错拿空串）。
- 锁格式不锁数值 · 显示效果不写断言 · 时序别赌 wall-clock · 改日志格式全仓搜文案 · 改 src 先 build · 红时先读服务端日志。
- e2e 前 `rm -rf server/dist && make server-build`（`make e2e-all` **自己不构建**：主仓旧 dist 会让 `test:e2e:guard` 报「清单里有库里不存在的表」）；e2e 自己塞配置（`server/test/lib/config-fixtures.cjs`），`:memory:` 库没法提前塞 → 改文件库。
- `configs-sandbox.check` 条件在前（写反 = 假绿）；主仓 `audit-resource-refs` 读本地 dev 库会误报断链，worktree 无库才是 CI 形态。
- 合并前 / 同步 master 后 / PR 合并后各跑一次 `make ci-static`；工具链：只信 Grep 工具、`perl -pi -e`、`curl --noproxy '*'`。
- **只有 WS 入口的路（出手判定链 / 实时帧）不要造 WS 夹具**：抄 `e2e-soak` 的进程内起 Nest（`ensureSchema` + `NestFactory.create(AppModule.register({realtime:true}))`）+ `app.get(Service)` 直调，判的仍是生产代码（#1678）。两次判定要互不污染就用服务自带的 `dropAccount`；`remainMs` 断言取 `Math.round(x/1000)`，不赌 wall-clock。
- 反证也可以打在 **`dist/`** 上（改一行编译产物再 `cp` 回备份），省掉两轮 build；但之后必须重新 build 才能跑正式门禁。
- **下线旧字段 = 三处同批删**：建表语句 + `dropColumnIfExists`（删前把「只有旧字段、新字段全空」的行数打 warn）、DTO/仓储/缓存、客户端回落分支；留一半就是「管理端看不见、游戏里还在播」。e2e 里原来的迁移断言**改写成反向守点**（停机把列 ALTER 加回来 → 重启后又被删），别整段删掉。守点文件用**方法体切片**断言，别用整文件正则（注释里提旧字段名会假红）。`whitelist:true` 没开 `forbidNonWhitelisted` 时 PATCH 未知字段是 200，断言要写「回执里没这个键」而不是 400。#1670 #1680

## 架构不变量（全量 → `topics/架构不变量.md`）
- 服务端权威：BizException 400 · 乐观锁 409+20006 · 校验 40000 · 失败 `data` 恒 null · 客户端零决策零兜底；移动是刻意例外（客户端演算 + 4Hz 上报）。
- 区 = 服务端上下文不是参数：玩家侧零 `zoneId`；取别区对象 404；管理端 `X-Zone-Id` 必填。
- 启动一行都不写（配置唯一来源是运营录入/导入）：空表不是 bug，运行时不回落出厂值；写侧一律 upsert。
- 刷怪区刷新按 `nextRefreshAt` epoch 网格 + `randomSpawnCount`；`min = max` 合法，启动期不许改 `min`。
- 地图碰撞只认 tile 格子（索引可为负）；跨进程指令落表 + 轮询；管理端不直接改内存。
- 守点：`audit-zone-scope` · `audit-admin-zone` · `audit-server-boundaries` · `audit-admin-ui`（七条）。
- 成长线等级号手填（#1643）：新建一律 `max(upgrade_order)+1` 进链（称号仅 `upgrade` 渠道，战魂全量），顺序与等级号解耦；删行只删配置不碰存档，要在确认框写明善后。
- **状态技能（分类 2）没有伤害系数**（#1680）：管理端不渲染那一块、保存时强制 `[]`（残留系数会让 `skillMaxLevelOf` 按系数档数封顶 → 状态技能在状态表允许的等级之后再点就是 20036）；校验也要跳过。守点 `tools/test-skill-editor.ts`。
- 递归 `readdirSync({withFileTypes,recursive})` 的 `Dirent.name` **只有文件名**、目录在 `parentPath` 上：扫盘 key 一律 `path.relative(root, path.join(parentPath,name))`，否则子目录被压平且不报错。
- **按等级的三张表同一套下标口径**（`statuses.levels` / `skills.cooldowns` / `damage_coefficients`，index+1 = 技能等级）：空表 = 旧行为（零迁移），非空就以表为准、越档取**最后一档**。
- `skillMaxLevelOf` **有伤害系数就按系数档数封顶**（没系数才取状态/冷却档数的 max）：取 max 会让伤害技能练过最后一档 → `readDamageCoefficient` 取不到 → 每发判 `no_coefficient`（花技能点把技能升坏）。
- 「0 = 不限制」类字段（冷却 / 时长）解析**不许 coerce**：`Number(null)/Number("")/Number(true)` = 0/0/1，脏值必须整档丢，否则一格脏数据 = 无限放。
- `Record<string, unknown>` 形参**吃不了 interface**（`SkillRow` 无索引签名 → TS2345）：吃「行 + DTO 两种形态」的函数用结构类型 `{ a?: unknown }`，别用 Record。

## 客户端 / 引擎（全量 → `skills/olua-client`）
- 玩家碰撞体 = 圆 r=18；取碰撞范围一律走基类 `Collider2D`（只认 `BoxCollider2D` 会静默放行 → 穿怪）。
- HUD 固定件全 prefab（#1632 收口）：矢量/贴图留空槽位 + 视图 `onLoad` 现画/填帧；一份多用时差异走 `@property` 且必须在 `addChild` 前给；「清空重建」要留 keep 集合。
- 弹窗外壳全实例（#1662 收口）：25 份带 `editor_preview` 的弹窗，外壳 = 1 枚 `DialogFrame` 实例（override 只放尺寸 / 标题 / 眉题）；**文案只许在 override 里**，`preview_plate` / `preview_title` / `preview_foot_*` 一个不留（守点 `audit-dialog-shell`）。
- **页脚已整体退役**（#1673 定稿，推翻 #1669 的「并进外壳」）：底部那两行操作提示连节点带 1px 线一律不要，`DialogFrame` 只剩头部五件、`createDialog` 5 参、`openFrame` 只认 name/title/eyebrow/size；提示写进 layout 的说明行，别层层加回页脚。守点是反向的：`DialogFrame.prefab` 不许有 `Foot*` 节点、`DialogFrame.ts` 不许出现 `foot`、外壳实例不许有孤儿 override（判据 `localID` 不在目标 prefab 的 fileId 集合里）、根下不许有实体 `*_foot`。
- 嵌套实例：`appendPrefabInstance(b,parentId,opt)`（从 `instance()` 抽出的独立函数，自建 builder 的老生成器也能调 → 补 `nestedRoots=[]` + finish 里登记 + 组件计数用 `o.node`）；占位节点无 `_name/_children/_components`、`PrefabInfo.fileId`=目标根 fileId、override 走 `cc.TargetInfo.localID`（格式全量见 `skills/olua-client`）。生成器不写 `.meta`（手补 uuid）；重跑 `gen-*-prefabs.cjs` 会把无关 prefab 的 `fileId` 一起重写 → 用「剥离 `fileId` 后 canonical JSON 对比」筛出纯噪声文件还原掉（#1673 实测 28 份里 10 份是噪声）；`builder.add()` 返回 **index** 不是对象。
- **override 要查值不只要查存在**：写回目标 prefab 的占位文案（`标题` / `左键操作`）等于没传；反证前先打印实际值确认改对了（带空格的中文容易找不中 → 假绿）。
- 预览内容块按清单引用（#1667）：`client/tools/lib/prefab-content.cjs` 的 `CONTENT_INSTANCES` + `listRowOverrides()`，审计 `audit-dialog-preview` 按清单全量扫；**占位节点不能挂 children**（动作区只能作兄弟）且**没有 `_name`**（名字只能靠 `_name` override，按节点名找永远是空）；override 可打**脚本组件 @property**（comp key = `节点名|<scriptType 压缩 uuid>`）。没迁的弹窗必须进 `REMAINING` 登记「为什么手画 + 重开条件」。
- 编辑器「保存全部」会**静默删节点 + 置空引用**（#1659 实测丢过 `Body.rows` / `DialogFrame.footLeftLabel` 前身）：prefab 单测红先 `git checkout <重存提交>~1 -- <prefab>`，别改测试期望值。
- prefab 引用另一个 prefab = **字段级资源引用**（`@property({type: Prefab})` + `{__uuid__, __expectedType__: "cc.Prefab"}`，`TabStrip.tabItemPrefab` 先例），属性面板可见可跳转；与节点级嵌套是两件事。引用别放场景静态注入（#1655）—— 一处引用，生成器从目标 `.prefab.meta` 现读 uuid。
- prefab 三形态 + 内嵌页：`onLoad` 整块隐藏 `editor_preview`；常驻节点 `onTap` 只在 `mountPrefab` 接一次；默认 inactive 节点要单独 `applyDefaultFont`。
- ValueType 子类（Color / Vec3 / Size）的 `@property` 不写 `type`；`BaseDialog.render` 不能 `clearChildren(body)`。
- 代码 Graphics 现画的东西烘进 prefab 会消失 → 用 `FillRect`/`RoundRect`/`VectorPlate`/`ToneButton`。
- **声音「卡住一直响」只可能是循环音**（游戏内唯一循环 = `loop` 路的移动脚步音）：`stopLoop` 只在真 `playing` 时 `stop()`、正常停止保留 clip；Cocos Web 的 `stop()` 打断未落地的 `play()` 会被引擎在**下次点击补播**，而 `destroy()` 不 pause → 留下停不掉的 `<audio loop>`（#1631）。
- **Win 原生包**：`client-release-sync` = robocopy data + patch native JSON（Cocos 3.8.7 大 JSON 解析 bug）；`client-installer` 依赖它。根证书 `client/assets/configs/native-ca.ts` 不入库，以副作用挂 `globalThis.__OLUA_NATIVE_CA_PEM__`，`RealtimeClient` 不静态 import（新克隆能编译），打包时脚本告警；模板在 `client/tools/native-ca.example.ts`。
- **UI 文字只有一个来源 `lib/TextLabel.prefab`**（#1676 收口，607 实例 / 5151 override，裸 `cc.Label` 只剩本体 + `DialogFrame` 的 Title/Eyebrow 豁免）：文案 / 字号 / 行高 / 颜色 / 对齐 / 尺寸 / 位置全走 override，**新写 prefab 不许再建 `cc.Label`**（`audit-text-label`）。连带三条硬规矩：
  ① 嵌套实例里的组件**不能被宿主 `@property` 引** → `@property({type: Node}) xNode` + `get x() { return this.xNode?.getComponent(Label) ?? null }`，调用点零改动；
  ② 删对象必须压缩数组 + 重映射 `__id__`（全仓 0 个 `null` 洞先例），别的组件对它的引用改指节点并补 `Node` 后缀，但 `_components` 里的引用不能改；
  ③ `undefined` 与本体默认值比较会写出**空值 override**（序列化静默丢字段 → 运行时设成 undefined）→ `value === undefined` 一律判默认。
- **全局字体**：资源名固定 `font/global`（#1641，角色名不是文件名）—— 换字体只覆盖 `resources/font/global.ttf`，不改代码 / meta；字体已入库（`.gitignore` 只放行 `resources/font/`）。prefab 侧已由 TextLabel 本体烘进 `_font`（#1676），但 `Login`/`RoleSelector`/`Loading` 三场景与运行期 `createLabel` 仍要 `defaultFont`；换字体必查缺字（只扫字符串字面量，注释不算）。#1636

## 仓库与远端
- 本机实测（2026-12-01）：`origin` = fetch `git@github.com:WebCoderT/olua.git`、push `git@gitee.com:putiwan/olua.git`（推 origin = 推 Gitee，别想当然）；另有 `gitee` remote。
- GitHub SSH 22 不通 → 推 GitHub 用 `https://github.com/WebCoderT/olua.git`；推 Gitee 用 `GIT_SSH_COMMAND="ssh -o BatchMode=yes -o ConnectTimeout=15" git push gitee <branch>`（https 会要用户名）。Gitee 只读镜像已删，别加回来。
- 合并 PR 后补推两侧；`--delete-branch` 不删 Gitee 分支；一致性用 `ls-remote` 核对，别用 `--mirror`。

## 素材 / 部署 / admin（全量 → `skills/olua-deploy`、`skills/olua-admin-ui`）
- 素材缺图看 DB 带 icon 表 + `images.ts` + `audit-resource-refs.cjs`；border/bg 的 key 就是资源名；装备素材按部位分树。
- `client/assets/resources` **目录存在 ≠ 素材在位**（字体入库后干净 clone 里只有 `font/`）：凡「目录在不在」的守卫都要升级成看 `role`/`monster`/`equipment`/`effect` 四棵素材树，否则 CI 上 ENOENT。#1658
- compose：admin:80 唯一入口 / game:8080 / server:3100 / realtime:3101；本机无 docker，模板渲染在服务器做。
- admin token 唯一来源 `index.css @theme`，禁 Tailwind 内置色族与裸色值；异步字典只能订阅着读；画布 SVG 拖动容器必须 `select-none`。
- **异步清单要 `Layout` 预拉 + 模块缓存 + 版本号订阅，别在弹窗 `useEffect` 里现拉**（#1646）：现拉第一帧只能写「正在读…」；`ensure…()` 判据写「数据到手」不写「拉过一次」（失败要能重试）。清单旁给「重扫」；`Field` 是 `<label>`，里面放按钮必须 `preventDefault`。
- admin 的 `gameData` 是登录时快照：写完配置行必须 `refreshGameData()`；档位选项按「表里真实有的等级」列（`growthLevels`，别用 `1..行数`）。
- 整边替换页新增即落库；对齐工作台装备清单读 `equipments`；边框/背景清单只有 key + effect，无别名/分组。
- **预览的参考物必须读库里的当前值，不许抄出厂值**（#1661）：裸模几何 = 库 `equip_aligns` 的 `role:1|2` 覆盖 `role.ts` 出厂值，技能特效 / 挂点工作台都走 `useRoleAlign()`（Layout 预拉 + 版本号订阅 + 对齐页保存后 invalidate）；裸模的**缩放**也取库值。`equip-align.catalog.json` 的 `role` 段与 `role.ts` 逐值一致由 `audit-shared-data` 守着。
- 画布上的「格子级」覆盖层先合并矩形再画（`cellsToRects`），**禁止「超过 N 个就不画」的静默兜底**：#1645 的 6000 格上限让大图下半整块消失、新刷的（排在 Set 尾部）反而最先丢。
- 两端共用的算法放 `server/src/common/constants/<域>.ts` 且**必须自包含**（`tools/test-*.ts` 用 node 直跑，ESM 不容忍无扩展名的相对 import），admin 直引不复制 —— 位置写错就变「表单显示 A、落库 B」。#1649
- 动画资源预览只有一个入口 `FrameAnimation`（#1664）：选择器网格 / 字段预览 / 列表缩略同一口径；几何走 `effectAtlas.parsePlacedFrames` 一份（它里面再出现 `DOMParser` 就是回潮），多页按 `@0/@1` 拼（`atlasPages.ts`，`@0` 命中才探 `@1`），`audit-shared-data` 守着 `<GameFrame>` 回潮。
- 特效：技能侧 = `skill_effects` **四**类槽位（`attack`/`skill`/`target`/`area`，类别决定宿主与参考物；**四槽全空 = 这次施法不播** —— #1680 起旧版单特效五列 + `effect_migrated` 已删、客户端 `playLegacy` 回落已删；第 5 类 `status` 已由 #1670 下线 —— 身上持续的光只在 `statuses.effect`，两处都配就是播两遍），状态侧 = 身上持续的 `effect` —— 「技能特效空着但游戏里有光」先看状态页。施法特效必须在 `config.onClick(...)` 之后播（`caster.facing` 那里才定），8 方向偏移错一格就是它。管理端**两套取景别混**：工作台按原画布中心摆（`RAW`+`trim=false`，对齐落点），缩略图 / 选择器按所有帧内容的并集（`contentBounds`，只去空白不改单帧位置）。#1652 #1656 #1664 #1680

## 口径与登记
- 数字以现算为准（e2e 按脚本、client 单测按 `make client-test`、表数按 `config-tables.cjs`）；派生数字守点 `audit-docs-toc` + `audit-count-claims`。
- 新 PR 预判三处登记：`.env.example` + `config-leak-allowlist.json` 顶层 `entries` + `EXPECTED_CONFIG_KEYS`；新 e2e 脚本补 `run-e2e.cjs` 的 `WEIGHT`。
- `audit-count-claims --write` **只改它认的写法**：词序一变（「`ls server/test/e2e*.cjs` 也是 N 个文件」「N 个管理端页面 / M 条路由」「脚本 N 个」）就静默过期 → **审绿 ≠ 全仓数字对**，改完自己 grep 一遍旧数字（#1678 顺手修了 81/43 张表、56 页面）。
- 收口类 issue 关了就回去划文档缺口表（`~~原文~~` + 已修 #nnnn）。
