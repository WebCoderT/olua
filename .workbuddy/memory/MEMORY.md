# olua 长期记忆（索引）

> 跨域硬纪律 → 本文件；按域不变量 → `topics/架构不变量.md`；查坑 → `topics/踩坑速查.md`；「做过没有」→
> `topics/进度年表.md`；登记清单 → `topics/登记清单.md`；展开做法 → `.workbuddy/skills/`。
> **本文件只留「每条 PR 都要照着做的规则」**；一次性结论 → 年表；展开细节 → topics（别把长文塞回来，本文件会超限被截断）。

## 纪律（不可绕过）
- issue → 分支 → PR（「关联 #n」，**不写 Closes**）→ 本地校验绿 → squash → 手动 `gh issue close`；**gh 的正文 / 评论一律 `--body-file`**（长正文、带反引号或 `$` 的短文本都算 —— 反引号会被 zsh 当命令执行，#1565）。
- **要跑 e2e 的 PR：先在本地把分支合进 master 再跑**（用户 2026-11-30 定）：worktree 改完 → 本地 `git merge --no-ff` 到 master
  → 在本地 master 上 `make ci-static` + `make e2e-all` → 绿了才 push 分支 + PR squash 合并
  → `git fetch && git reset --hard origin/master` 同步本地。**不许先合远程再跑**，远程 master 不留未验证提交。
- **主仓库必须停在 master**：所有改动一律在 `~/worktrees/olua-<issue>`；主仓只做 fetch / `pull --ff-only` / worktree 管理。
  发现主仓脏改：编辑器回写类纯外观可 checkout 丢弃，**别人的 WIP 先备份再处理**。
- **合并后立刻** `pull --ff-only` 同步主仓 + 删本地分支与 worktree。
- **不跑 CI**：门禁 = `make ci-static` + `make e2e-all`（+ `make client-test`），本地连跑 2~3 次绿就合。
- **不自行构建客户端**：用户不说「你自己测试」就不跑 Cocos 构建；改完 + `make client-check` 即停。
- **多会话并行 = worktree**：动笔前 `git status` 认领；只 `git add <明确路径>`。依赖 `cp -al` 或自己 `npm ci`，**别 `ln -s` 别人的 worktree**。
  worktree 缺的 gitignore 产物：`client/temp/declarations`（`cp -R`）+ `client/assets/resources`（**整树 `cp -al`**，不能软链——audit-resource-refs 不递归软链）。
- 仓库 PUBLIC：密钥/IP/邀请码/JWT 不进记忆不进库。**`website/` 默认不动**（例外只在用户亲口同意）；官网数字改前先跑 `project.html` 里注释的复算命令。
- **现状 ≠ 正确**：issue 正文先按行号实测 `server/src` + `admin/src` 再动手。
- **待决定项实时问**（一轮 1~4 个）；文档禁写「不做」（写「暂时放置 + 重开条件」）；「已定」只标用户亲口拍过的。
- **写日日志必须先 `tail`**（多会话并行 `cat >` 曾覆盖别人 85 行日志）；追加一律 `cat >>`，不存在才 `cat >` 建档。
- **`.workbuddy/memory/**` 是跟踪文件**：日志要在 `git fetch && git reset --hard origin/master` **之后**写，
  再单独一次 `memory: #nnnn …` 提交推送；写早了会被 reset 抹掉（#1559 已踩）。
- **并行会话会 `git reset --hard` 主仓**（#1559 / #1560 各一次）：本地未推送的 merge 与只在新分支上的文件会被抹。
  **验证一律在 worktree 跑**（worktree 无 `server/data/olua.db`，正好是 CI 形态）；主仓只做 push 前一次性核对。
- **跑完 `--write` 必须 `git add -A`**：它改的是工作区，merge 自动 stage 过的文件（ci.yml / 官网 / docs）改了不进 index
  —— 只 add 冲突文件 = 提交里还是旧数，本地绿而 CI 红。
- 登记清单见 `topics/登记清单.md`（漏一处 = 静默失效；「新增配置行」走一次性补数据，不是加列）。

## 测试与门禁
- **只校验代码，不校验数据**：帧形状/字段名/纯函数映射/状态机/存在性进断言；数值/次数/位移/配置期望值一律不进。
  「确实发生」用 `waitFor`；准备步骤用 `changes` 别事后 `COUNT`；阈值换相对关系（#966）。
- 源码断言切方法体**按大括号配对**；反证法：名字写错必须拿到空串。改守点后必须反证。
- **断言口的参数顺序写反 = 满屏假绿**（#1517）：`configs-sandbox.check` 是「条件在前」，按「名称在前」写了整份测试 73 项全绿（label 位置都打成 true）；
  脚本里包一层 `expect(名称, 条件)` 再写。同类坑：`@property({type: Label})` 在 prefab 里序列化的是**组件引用**（`objs[ref].node` 才是节点）。
- 锁格式不锁数值 · 显示效果不写断言 · 血量类数「比上次低」次数 · 时序别赌 wall-clock · 改日志格式全仓搜测试文案 ·
  **改 src 先 build**（e2e-all 不自己 build）· 红时先读服务端日志。
- **跑 e2e 前先 `rm -rf server/dist && make server-build`**：`tsc` 不删「源文件已删」的旧产物，残留的
  `dist/config/config-snapshot.js` 会让 guard 读到 #1520 之前那套 `BACKUP_*` 白名单**假红**（282/283）。CI 干净检出从不暴露。
- **主仓 `make ci-static` 与 CI 不同形态**：`audit-resource-refs` 读 `server/data/olua.db`（无库整段跳过），
  本地 dev 库存在时会报「库内时装 / 材料图标断链」——本地数据漂移，**worktree 无库才是 CI 形态**，别为它补素材。
- 出厂没有的刷怪区必须在起服后、首次进图前插（#1084，自举会灌 config-sync.sql 抹掉预插行）。
- 延迟类指标只打印分位数不设阈值（#1043）。
- 「只有新加的没声音/图片」先查产物新旧（#1301）：`resources/config.json` 映射 + `assets/main/index.js` 调用点两样缺 → 产物旧，重新构建。
- 合并前类型检查以 `make ci-static` 为准（#804，单跑 client-check 会漏）；**`pull --ff-only` 同步 master 后必须再跑一次**
  ——别的会话可能同时改了同一行派生数字（#1542 的 e2e 套数 `--write` 成 23，被并行 #1546 顶回 22，合并后静态门禁红）。
- 工具链：只信 Grep 工具（BSD grep 不可靠）· 批量替换 `perl -pi -e` · `curl --noproxy '*'` · 判进程 `kill -0`。

## 架构不变量（全量 → `topics/架构不变量.md`）
- **服务端权威**：BizException 400 · 乐观锁 409+20006 · 校验 40000 · 失败 `data` 恒 `null` · 客户端零决策零兜底；
  方向恒 `apply-snapshot → game-config → types`；`SERVER_INVENTORY_FIELDS` 字段不得写不补默认。
  **刻意例外（#1146）**：玩家移动 = 客户端演算 + 4Hz pos 上报，服务端演算不许加回来。
- **区 = 服务端上下文不是参数**（#954）：玩家侧零 `zoneId`；取别区对象一律 404；管理端 `X-Zone-Id` 必填无「全部区」。
- **DTO boolean 必须 `@IsBoolean`**（#1010，whitelist 会静默剥字段）。
- **纯换算的配置列跟着它的「选择动作」一起算，别做成第二个步骤**（#1556）：判据是「这列有没有人的判断」——
  怪物几何就是 plist 两字段（`spriteSize` / `-spriteOffset`），之前却要单独跑生成器，忘跑 = 0×0 沉默残废。
  选了素材目录就顺手量。算不出来写 0 **不阻塞保存**（素材可先缺后补）；「不动」与「写 0」要用类型分开。
- **校验消息全中文**（#1172）：统一 `httpValidationPipe()`，**别再 `new ValidationPipe`**；`@Min/@Max` 带中文 message 或接受兜底。
- **刷怪区刷新 = 自然时间检查点**（#1559，用户拍板）：每区 `min` / `max` / `refresh_sec`，时点只许用
  `nextRefreshAt`（epoch 网格，9:40 启动也是 10:00），补到几只只许用 `randomSpawnCount`（闭区间）。
  **补要等节奏、裁不能等**：`refreshSpawnAreas` 到点补、`alignTrim` 每秒只清孤儿/裁到 max。
  地图常驻（启动预加载 + 公共线不回收 + 空房照跑检查点）；`area_id === null` 的老实例才走 `WORLD_RESPAWN_MS`。
- 跨进程指令一律落表 + 轮询；管理端不直接改内存、不 DELETE 投影表。
- **地图碰撞只认 tile 格子**（#1570，作废 #1190 点绘）：管理端刷格子，多边形由
  `admin/src/components/map/collisionGrid.ts` 保存时现算、走 `collisions/batch` 的 `replace`（服务端零改动）。
  **格子索引必须允许为负**（四面围墙画在 `x ≈ -64`）；改那几个纯函数必跑 `make admin-test`（已进 `ci-static` / `test-changed`）。
- 守点：`audit-zone-scope` · `audit-admin-zone` · `audit-server-boundaries`（type-only import 也计数）· `audit-admin-ui`（七条，改守点必须反证）。

## 客户端引擎坑
- **升级演出只有 `playLevelUpShow()` 一个入口**（#1567）：击杀 / 队友分账 / 升级卷轴 / 自动使用批量四条路径共用
  `storage/level-up-show.ts`，`storage/` 内只许它建 `createUpgradeEffect` + `addToUILayer`（守点 test-level-up-show）；
  判据只认服务端 `toLevel > fromLevel` / `levelsGained > 0`（不比本地等级，帧可能已经改过），批量多级只演一次；
  音效不受 `ui_effects.enabled` 管（关特效 ≠ 关声音）。
- **走 / 跑步长与速度是运行时参数不是常量**（#1564）：`autoBattle.walkStepLength` / `runStepLength`（像素/步）+
  `walkSpeed` / `runSpeed`（像素/秒，上限 400 与 `movement.maxSpeed` 同尺）；客户端刚体 = 像素/秒 ÷ `PHYSICS_PTM_RATIO(32)`，
  自动寻路到步阈值 = 该档速度 ÷ 60。`configs/role.ts` 只剩 PTM，**别再往里写速度常量**；旧键 `classicStepLength` 已退役，
  存量库由启动迁移搬值。
- **地图点位节点几何只有一套**（#1535）：NPC 与传送点都是「100×170 flexCol（锚点 0.5/0，底边 = 快照 x/y）+ 名字条 100×20 + 精灵区 100×150，`posX/posY` 相对精灵区中心」，挡位也只有一份（#1545）：`POINT_COLLIDER_SIZE/OFFSET` 100×60 贴脚底 + `registerStaticObstacle` 烙 A* 网格，NPC 与门同套；改一边必须同步另一边与 `admin/components/SpriteAlignWorkbench`。
- **手写 prefab：`cc.Prefab.data` 与 `PrefabInfo.root` 必须指向「无父 cc.Node」的真实 id**（#1426，不许按引擎文件「index 1 是根」的惯例写死
  ——生成器把组件排前部时 index 1 是组件，instantiate 会克隆出组件而非节点，`setPosition` 崩溃）。守点：test-wardrobe-dialog dataOk 断言。
  **批次二生成器（`client/tools/gen-*-prefab*.cjs`）finish() 自动 findIndex(无父 cc.Node) 作 rootId**，从源头规避；反证（data 指回组件）必红 3 项。
  **但根节点还必须排在数组第一位（#1494）**：Cocos 编辑器按「第一个 cc.Node」当根，根排最后时它会把第一个子节点改名成 prefab 名
  （MapPreviewDialog 的 `map_preview` 就这样被改过两次，每次保存都脏工作区 + prefab 结构守点假红）。守点：test-map-preview-prefab「根节点是第一个 cc.Node」。
- **组件库 prefab 化范式（#1436）**：组件类 @property 全可改 + executeInEditMode + setPrefab/getPrefab 静态注入（Game.scene 绑 uuid，Game.ts start 注入，不走 resources.load）；绘制与旧工厂逐行一致、外部 spec 由 configs 覆写（唯一来源）、旧工厂降级保留；子件用 @property 引用不靠 getChildByName 动态名（prefab 实例化后根节点会重命名）。颜色裸 `new Color` 被 audit-config-leak 拦 → 进 T token。
- **「prefab 在编辑器里看不看得见」= 静态件是不是实体节点**（#1517）：`start` 里接的线（外壳 relayout、数据填充）编辑器一概不跑，
  所以只把「内容层」做成 prefab 一定是个裸面板。要看得见就两件事 —— 内容做成实体节点 + 外壳补一块 `editor_preview` 预览块
  （真 VectorPlate/FillRect/Label），`onLoad` 运行时整块隐藏，且它必须是根的**第一个**子节点（否则盖住真内容）。
  **代码用 Graphics 现画的东西（圆/线/矩形）烘进 prefab 必然消失** → 必须做成 `@executeInEditMode` 组件载体：
  FillRect（矩形）/ FillCircle（圆）/ VectorPlate（底板）/ ToneButton（按钮）。prefab 里任何「看不见」先问这句。
- prefab 固定节点名进 configs 契约（`dialogFramePrefab` / `roleInfoDialogPrefab` 的 `nodes`），组件里不写字面量（audit-config-leak 会拦）；
  `cc.Layout` 存档位核实（引擎 `cocos/ui/layout.ts`）：`_layoutType` 1 横 2 纵 · `_resizeMode` 1=CONTAINER · `_verticalDirection` 1=TOP_TO_BOTTOM ·
  **`_isAlign` 是 alignHorizontal/alignVertical 的共用位、只在对应类型下生效** —— 旧工厂对纵向容器也写 alignHorizontal，实际是 false，prefab 要照真实结果写。
- **滚动网格首行边框被 mask 裁掉**（#1104）：content `anchorY=1` 压视口顶边，滚动区四边留 3px、视口同步放大。查「UI 缺一条边」先查 mask。
- **CCClass 销毁后字段被 `_destruct` 置 null**（#1188）：Store 的 onChange 监听器 onDestroy **先退订再 reset**，否则销毁期 emit 摸 null 崩溃。
- 指针事件配 `UITransform`；prefab Label 系统字体 → 运行时 `UiHelper.applyDefaultFont` 注入雅黑（#1407）。
- 组件 start 里的自足接线审计看不见 → 调用点工厂显式 `blockClickThrough` + 登记进 audit-ui-click-through `SHIELD_FACTORIES`（幂等，双拦无害）。
- UI 重排按 `design/olua-ui/`：`configs/layout/tokens.ts` 是唯一颜色/字号来源，新增颜色从 `T` 取不写裸 hex（无守点靠自觉）。
- 1px 描边实机不渲染：Graphics 填边框色再内缩 1px 填底；渐变模拟 = 上半亮带。

## 仓库与远端（双仓同步，2026-11-30 起）
- `origin` 挂 **2 个 pushurl**（GitHub `WebCoderT/olua` + Gitee `putiwan/olua`），`git push origin <branch>` 一次推两边。
  **Gitee 只读镜像已删除，不要加回来**（镜像 = 单向 force 拉取，会覆盖 Gitee 侧提交）。
- **合并 PR 后必须补推**：`gh pr merge` 只改 GitHub → 本地 `pull --ff-only` → `git push origin master`；
  `--delete-branch` 也不会删 Gitee 的分支，补 `git push gitee --delete <branch>`。
- 一致性核对：比对 `git ls-remote origin` 与 `gitee` 的 `refs/heads|tags`。**别用 `--mirror` 对齐**（会推 `refs/remotes/*`）。
  **别配 `remote.origin.push` 塞 tag refspec**：一旦有值，不带参数的 `git push` 只推它列的 refspec，分支永远不推（实测踩到，
  表现是「刚提交却 up-to-date」）。tag 用 `push.followTags=true`（附注 tag 跟推）或显式 `git push --tags`。

## 素材 / 部署
- 「素材缺图」只看三处：DB 9 张带 icon 的表 · `images.ts` 62 条 · `audit-resource-refs.cjs`；`verify` 红只是清单过期（#1025）。
- 资源 Release 分发已下线（#1293），`make resources-*` 已删，核对用 `python3 client/tools/resources_sync.py verify`。
- compose：admin:80 唯一入口 / game:8080 / server:3100 / realtime:3101；停服期只发官网 `deploy.sh --no-build`（#1290）。
- HTTPS（#742）：`OLUA_TLS=on` → edge 独占 443→admin:80，admin 退 `127.0.0.1:8081`，首签 `--tls-init`。
- `/game-resources/` 由 admin nginx `alias` 直出（#1305/#1307），**不许反代 game 容器**；location 里 `types{}` 会顶掉父级 mime，须同层 include 再补 wav。
- 本机无 docker/envsubst，模板渲染只能在服务器做（`ssh -i olua.pem ubuntu@`）。

## admin 视觉 = legend 设计系统（#946）
- token 唯一来源 `admin/src/index.css` `@theme`；**Tailwind 内置色族与裸色值全禁**；金底必配深字；SVG 用 `var(--color-*)`。
- 守点 `audit-admin-ui` 七条，改守点必须反证。Badge/Notice tone = `jade/ember/gold/warn/muted`。
- 新页面 `cd admin && npm run new:page -- <Name>` 起步；显示效果人眼看截图不写断言。
- 动画预览平滑（#1312）：atlas 以 `effect/` 开头 = 双线性，其余 pixelated；判定在组件内 `frameSmoothOf`。
- **异步字典只能订阅着读**（#1555）：`useEntityOptions(kind)` / `useDropItemOptions()` /
  `useSyncExternalStore(subscribeGameData|subscribeMapCatalog, …Version)`。**禁** `useMemo(() => xxxIds(), [])`
  —— 首渲时字典常没到，空清单会被锁进组件生命周期；模块级缓存也要按版本作废。
  表单默认值**不许拿名单猜**（没读完的「第一项」是噪音）；`mapCatalogReady()` 答「读没读完」，
  `mapCatalogLoaded()` 答「有没有图」，别混用。

## 口径与守点数字
- 口径数字以现算为准：e2e 按 `test:e2e*` 脚本数、client 单测按 make client-test 输出、表数按 `config-tables.cjs` 现算（现 80=42 配置+38 运行时；**别在文档里记死**，`N 张表 /` 这种写法 audit-count-claims 漏检）、`make audit` 19 项。
- **派生数字守点**（要么精确维护要么不写）：`audit-docs-toc` + `audit-count-claims`；**加/删接口/表/e2e 后跑 `--write`**；
  `.workbuddy/memory/**` 永久排除；`docs/README` 「行数」列已删（#1045）别加回。
- **新 PR 预判三处登记**：`.env.example`（audit-api-hardcode）+ `config-leak-allowlist.json`（顶层键 `entries`）+ `e2e-guard` 的 `EXPECTED_CONFIG_KEYS`；
  新 e2e 脚本补 `run-e2e.cjs` 的 `WEIGHT`。
- 收口类 issue 关了就回去划文档「缺口表」（`~~原文~~` + 已修 #nnnn）。
- 保持现状：技能 1011 / 快捷键 6 格 / 装备 7 部位；进度细节 → 年表。
