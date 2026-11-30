# olua 长期记忆（索引）

> 展开 → `topics/架构不变量.md`（域规则）· `topics/踩坑速查.md`（坑）· `topics/进度年表.md`（做过没有）·
> `topics/登记清单.md`（新 PR 要登记什么）；做法 → `.workbuddy/skills/`。
> **本文件只留「每条 PR 都要照着做的规则」，一句话一条**；细节别搬回来（会超限被截断）。

## 纪律
- issue → 分支 → PR（「关联 #n」，**不写 Closes**）→ 本地门禁绿 → squash → 手动 `gh issue close`；**gh 正文 / 评论一律 `--body-file`**（反引号会被 zsh 执行，#1565）。
- 要跑 e2e：分支先 `merge --no-ff` 进本地 master，在本地 master 跑 `make ci-static` + `make e2e-all`，绿了才 push 分支 + PR；**不许先合远程再跑**。
- **主仓只停 master**（fetch / `pull --ff-only` / worktree 管理）；改动在 `~/worktrees/olua-<issue>`；合并后立刻同步 + 删本地分支与 worktree。
- **不跑 CI**（门禁 = ci-static + e2e-all + client-test，本地连跑 2~3 次绿就合）；**不自行构建客户端**（用户不说「你自己测试」就到 `make client-check`）。
- 多会话并行：动笔前 `git status` 认领，只 `git add <明确路径>`；依赖 `cp -al` **别 `ln -s`**；worktree 要补 `client/temp/declarations`（`cp -R`）与 `client/assets/resources`（整树 `cp -al`，软链会让 audit-resource-refs 漏扫）。
- 仓库 PUBLIC：密钥 / IP / 邀请码 / JWT 不进记忆不进库；`website/` 默认不动；官网数字改前先跑 `project.html` 注释里的复算命令。
- **现状 ≠ 正确**：先按行号实测 `server/src` + `admin/src` 再动手。待决定项实时问（一轮 1~4 个）；文档禁写「不做」（写「暂时放置 + 重开条件」）；「已定」只标用户亲口拍过的。
- 日日志先 `tail` 再 `cat >>` 追加（有过被覆盖 85 行）；`.workbuddy/memory/**` 是跟踪文件 → **`git fetch && git reset --hard origin/master` 之后**再写，单独一次 `memory: #nnnn …` 提交推送。
- 并行会话会 `reset --hard` 主仓、也会把你未推送的 merge 一起 push 上 master（#1572）→ **验证一律在 worktree 跑**，写完 feature 立刻 push + 开 PR。
- 合并后主仓可能被别的会话占着**未提交改动**（#1619 实测：#1621 的 8 个文件）→ **不许 pull / reset**；补推 Gitee 用 `git push gitee <squash>:master`，记忆在自己的 worktree 写完 `git push origin HEAD:master`，主仓等对方收工再同步。
- 跑完 `--write` 必须 `git add -A`（自动 stage 过的文件改了不进 index）。

## 测试与门禁
- **只校验代码不校验数据**：形状 / 字段名 / 映射 / 状态机 / 存在性进断言，数值 / 次数 / 位移 / 配置期望值不进；「确实发生」用 `waitFor`，准备用 `changes` 别事后 `COUNT`，阈值换相对关系（#966）。
- 源码断言切方法体**按大括号配对**；反证法：名字写错必须拿空串；改守点必须反证。
- `configs-sandbox.check` 是**条件在前**，写反 = 满屏假绿（#1517）；`@property({type: Label})` 存的是**组件引用**（`objs[ref].node` 才是节点）。
- 锁格式不锁数值 · 显示效果不写断言 · 时序别赌 wall-clock · 改日志格式全仓搜测试文案 · **改 src 先 build**（e2e-all 不自己 build）· 红时先读服务端日志。
- 跑 e2e 前 `rm -rf server/dist && make server-build`（tsc 不删「源文件已删」的旧产物，残留会假红）。
- 主仓 `make ci-static` 的 `audit-resource-refs` 读 `server/data/olua.db`，本地 dev 库会报素材断链 —— 数据漂移；**worktree 无库才是 CI 形态**，别补素材。
- **e2e 自己塞配置**（#1604 起启动零写入）：`server/test/lib/config-fixtures.cjs` 的 `ensureSchema(dbPath)` / `seedGrowthFixture` / `seedStatuses` / `seedMoneyItems` / `seedLevelScrolls`；文件库「先建表 → 写夹具 → 再起服」；**`:memory:` 库没法提前塞** → 那种套件改文件库（参考 `e2e-soak`）。
- 合并前类型检查以 `make ci-static` 为准；**同步 master 后要再跑一次**（#1542）；**PR 合并后在新 master 复跑一次**（base 可能又前进，#1590）。
- 工具链：只信 Grep 工具（BSD grep 不可靠）· 批量替换 `perl -pi -e` · `curl --noproxy '*'` · 判进程 `kill -0`。

## 架构不变量（全量 → `topics/架构不变量.md`）
- **服务端权威**：BizException 400 · 乐观锁 409+20006 · 校验 40000 · 失败 `data` 恒 null · 客户端零决策零兜底；方向恒 `apply-snapshot → game-config → types`；`SERVER_INVENTORY_FIELDS` 不补默认。**刻意例外**：玩家移动 = 客户端演算 + 4Hz pos 上报（#1146）。
- **区 = 服务端上下文不是参数**（#954）：玩家侧零 `zoneId`；取别区对象一律 404；管理端 `X-Zone-Id` 必填。
- DTO boolean 必须 `@IsBoolean`（#1010）；校验消息全中文，统一 `httpValidationPipe()`（#1172）。
- **纯换算的配置列跟着「选择动作」一起算**（#1556），别做成第二个步骤；算不出来写 0 不阻塞保存，「不动」与「写 0」用类型分开。
- **刷怪区刷新 = 自然时间检查点**（#1559）：只许 `nextRefreshAt`（epoch 网格）+ `randomSpawnCount`（闭区间）；补要等节奏、裁不能等；地图常驻；`area_id === null` 的老实例才走 `WORLD_RESPAWN_MS`；**`min = max` 合法**（维持 N 只），**启动期不许改 `min`**（#1625 无 marker 迁移把下限抹成 0）。
- 跨进程指令一律落表 + 轮询；管理端不直接改内存、不 DELETE 投影表。
- **地图碰撞只认 tile 格子**（#1570，作废 #1190 点绘）：管理端刷格子，保存现算多边形走 `collisions/batch` 的 `replace`（服务端零改动）；**格子索引允许为负**；改纯函数必跑 `make admin-test`。
- **启动一行都不写**（#1604 推翻 #1588/#1600）：启动不补行、不清理、不写 `*_seeded` marker；配置唯一来源是运营录入/导入。**空表不是 bug**（`equipment_meta` 0 档 / `equipment_slots` 0 部位 / `growth_scalars` 0 键 / 等级曲线只走快照导入）。**运行时也不回落出厂值**（空权重只出 `p0s0`、`effectiveAssignments` 不回落）。缺行时纯 `UPDATE ... WHERE id = 1` 影响 0 行**不报错**（接口 200 / 刷新回退）→ 写侧一律 upsert。底图路径 `ui/slot/<key>`。
- **配置快照跨机导入报「xxx 与文件不一致」先查物理列序**：`config-sql.compare()` 比的是按 `pragma` 列序导出的文本，本地后加列（ALTER 追加在末尾）与线上建表列序不同就误报；**事务已 COMMIT、数据是对的**，用「列名归一化 + 行集合 hash」自证，别回滚重跑。
- 守点：`audit-zone-scope` · `audit-admin-zone` · `audit-server-boundaries`（type-only import 也计数）· `audit-admin-ui`（七条，改守点必须反证）。

## 客户端 prefab 与引擎坑（展开 → `skills/olua-client`「五之十一」）
- **玩家碰撞体 = 圆 r=18**（#1583，`roleBody.colliderRadius`）。**别再提六边形**（同宽撞墙步数是方盒 3 倍）；换形状收益全来自「变小」。实测方盒 444 步 → 圆 0 步。
- **取碰撞范围一律走基类 `Collider2D`**（`getWorldColliderRect` / `BattleMath.getWorldBounds` / `RolePointerInput`）：只认 `BoxCollider2D` 会拿 null → 直接放行 → **角色穿过怪物**（静默失效）。服务端 `cast-guard` 的 20/20/20 有意不改。
- **弹窗 prefab 三形态**：①壳内本体（有 `editor_preview`，只 mock 外壳，用 `shellPreview()`，有页脚传 `{foot:{left,right,textWidth}}`）②整块弹窗（面板自画 + 全屏遮罩，第一子节点是遮罩，**无** editor_preview）③自绘浮层（不盖全屏，无 editor_preview）。`extends Node` 的弹窗先**改门面**（`readonly node` + Body）。按钮一律 `ToneButton.onTap`。**载体别选错**：`createRoundedPanel`/`createGlassPlate` 族用 `GlassPanel`（填边框色 + 内缩 1px；`RoundRect` 换错丢边框），两态按钮 `TabItem`，`EditBox` 只给槽位。`Mask`/`ScrollView` 可进 prefab（字段照 `client/library/**` 落盘样本）；**数据挂 `content` 不挂视口**（#1593）；**宿主自带偏移的组件给槽位 (0,0)**（#1599）；**prefab 化后别再 `getChildByName` 取弹窗内部节点**（拿 null）→ build 时把 Body 引用记进字段；**Graphics 现画的装饰 → prefab 空槽位 + `onLoad` 用原 helper 补画**（#1603）。**页脚归属先 `grep -n "foot" configs/layout/dialogs/<f>.ts`**：有 `foot:` 才给 `shellPreview` 传 foot（页脚由 `DialogFoot` 实例化）；没有 foot 的窗（Party/AnnouncementBoard）底部按钮/右栏是**本体实体节点**，prefab 里不许出现 `preview_foot_*` 与 `DialogFoot`（守点用反向断言钉住）。**`@property({type: TabItem})` 存组件引用**，守点取节点名要走 `.node`。**第四形态「内嵌页」**（`GuildPanel`，嵌在弹窗里的一页）：没有外壳也**没有 `editor_preview`**，根尺寸取**宿主弹窗**的 size（宿主 layout 的弹窗坐标才原样可用），两形态互斥（默认亮常用那块）。**常驻节点的 `onTap` 接线一律放 `mountPrefab` 做一次** —— `ToneButton.onTap`/`TabItem.onTap` 都不去重，按 legacy 习惯在 `render()` 里接会每重画一次叠一个监听（点一下发两次请求）；点击时才知道的东西走「点击时读字段」。**生成器产出带随机 fileId**：反证后要重跑生成器再提交。**prefab 里默认 inactive 的节点（未读角标 / 空态提示）进不了 `getComponentsInChildren(Label)`**，`Body.onLoad` 要单独 `applyDefaultFont`，否则一亮起来就是系统字体（#1627）。**ValueType 子类（Color / Vec3 / Size）的 `@property` 不写 `type`**（靠默认值推断，写了编辑器逐条告警 #1629）；能去掉的前提是默认值为真实例（`= null` 会推断失败、prefab 值变 Unknown）。
- **同构多窗 = 一份生成器 + 一张差异表 + 每窗 Body/契约**；**同一引擎多份几何 = 两份 prefab + 一个 Body**（#1607：`static prefabs` + `setPrefab(kind, …)`），别「一份 prefab 运行时改坐标」。
- **`BaseDialog` 的 render 里不能 `clearChildren(body)`**（#1607）：prefab 化后页签/小结/滚动区是实体节点，只重建 `content` 里的行。
- **页脚归属按「谁建的」分**：走 `openFrame` 的 → prefab 里只在 `editor_preview` mock；手工 `createDialogFoot` 的 → prefab 放**实体** `DialogFoot`，运行时只 `setTexts`。两样都做会叠两层。
- **prefab 数据契约**：`cc.Prefab.data` 与全部 `PrefabInfo.root` 指向「无父 cc.Node」真实 id（#1426，别写死 index 1）；根节点排数组第一个 cc.Node（#1494）；节点必有 `_prefab`、组件必有 `__prefab` 且唯一宿主（#1391）。
- **代码 Graphics 现画的东西烘进 prefab 必然消失** → 用 `FillRect`/`FillCircle`/`RoundRect`/`VectorPlate`/`ToneButton`（`executeInEditMode`）。prefab 里「看不见」先问这句。
- 固定节点名进 configs 契约（`nodes`），组件里不写字面量（audit-config-leak 会拦）。prefab Label → 运行时 `UiHelper.applyDefaultFont`（#1407）；**1px 描边实机不渲染**（填边框色再内缩 1px）。`cc.Layout`：`_layoutType` 1 横 2 纵 · `_resizeMode` 1=CONTAINER · `_verticalDirection` 1=TOP_TO_BOTTOM · `_isAlign` 只在对齐类型下生效。
- **升级演出只有 `playLevelUpShow()` 一个入口**（#1567）：判据只认服务端 `toLevel / levelsGained`，批量多级只演一次。
- **走 / 跑步长与速度是运行时参数**（#1564）：`autoBattle.walk/runStepLength` + `walk/runSpeed`；刚体 = px/s ÷ `PHYSICS_PTM_RATIO(32)`。
- **地图点位几何只有一套**（#1535/#1545）：NPC 与门 100×170 + 名字条 100×20 + 精灵区 100×150；挡位 100×60 + `registerStaticObstacle`；改一边同步另一边与 `SpriteAlignWorkbench`。滚动网格首行被 mask 裁掉（#1104）：content `anchorY=1` → 四边留 3px、视口同步放大。
- CCClass 销毁后字段被 `_destruct` 置 null（#1188）：Store 的 onChange 监听器 `onDestroy` 先退订再 reset。

## 仓库与远端（双仓）
- `origin` 两个 pushurl（GitHub `WebCoderT/olua` + Gitee `putiwan/olua`）；**Gitee 只读镜像已删，别加回来**。
- 合并 PR 后补推：`gh pr merge` 只改 GitHub → 本地 `pull --ff-only` → `git push origin master`；`--delete-branch` 不删 Gitee 分支，补 `git push gitee --delete`。
- 一致性核对 `ls-remote` 两侧 `refs/heads|tags`；别用 `--mirror`；别配 `remote.origin.push`；tag 用 `push.followTags`。

## 素材 / 部署（展开 → `skills/olua-deploy`）
- 素材缺图看三处：DB 9 张带 icon 表 · `images.ts` · `audit-resource-refs.cjs`；Release 分发已下线（#1293），核对用 `resources_sync.py verify`。
- **边框 / 详情背景的 key 就是资源名**（#1595）：`border-<n>` → `effect/border/<key>`、`bg-<n>` → `effect/background/<key>`，客户端**没有白名单**；新素材放包即可用。
- **装备素材按部位分树**（#1594）：`weapon` → `equipment/weapons`，其余 → `equipment/clothes`；`rootDir` 必须走 `equipmentAssetRoot(slot)`（写错只弹「没有动画资源」）。
- compose：admin:80 唯一入口 / game:8080 / server:3100 / realtime:3101；`/game-resources/` 由 admin nginx `alias` 直出（#1305/#1307），不许反代 game；本机无 docker/envsubst，模板渲染只能在服务器做。

## admin 视觉（legend，展开 → `skills/olua-admin-ui`）
- token 唯一来源 `admin/src/index.css` `@theme`；**Tailwind 内置色族与裸色值全禁**；金底深字；SVG 用 `var(--color-*)`。
- 守点 `audit-admin-ui` 七条，改守点必须反证；显示效果人眼看截图不写断言。
- **异步字典只能订阅着读**（#1555）：`useEntityOptions` / `useDropItemOptions` / `useSyncExternalStore`；禁 `useMemo(() => xxxIds(), [])`；表单默认值不许拿名单猜；`mapCatalogReady` ≠ `mapCatalogLoaded`。
- **画布类 SVG 拖动容器必须 `select-none`**（#1579）：否则 `mousedown` 立刻 `selectstart` → 手感「拖不动」；跟随光标的元素里别放 `<text>`。**CDP 合成鼠标事件不跑选择逻辑 → 自动化全绿、人手是坏的**：按事件序列（`selectstart` / `pointercancel` / `dragstart`）验。
- **管理端「整边替换」页面的新增默认即落库**（#1609，对齐怪物「创建怪物」）：别做「先加草稿再点保存全部」。预检要拿**含新增条**的清单算，否则新增的 key 补上悬空引用会被自己拦住。
- **对齐工作台的装备清单读 `equipments`**（#1614）：清单 = `GET /admin/equipments?slot=cloth|weapon`（分页拉满，`size` 上限 100）；静态 `equip-align.catalog.json` 只剩 `directions`/`body`/`inShow`/`role` 四段常量（裸模不是装备，**没有生成器**），**别再往静态文件加 clothes/weapons**；保存仍写 `equip_aligns`/`equip_in_aligns`，行→条目映射在 `equipAlign/equipment-map.ts`（零 runtime import，单测直跑）。
- **边框/背景清单是卡片格，没有别名 / 分组**（#1619）：清单条目只有 `key` + `effect`；key 只展示（新增走扫盘），`appearanceOptions` 的 label = key、group = ""；老库 JSON 里的 `name`/`group` 读时忽略、该边下次保存自然消失。别再往清单条目加纯管理端标签。

## 口径与守点数字
- 数字以现算为准：e2e 按 `test:e2e*` 脚本数、client 单测按 `make client-test`、表数按 `config-tables.cjs`（别在文档里记死）。
- 派生数字守点：`audit-docs-toc` + `audit-count-claims`；加删接口 / 表 / e2e 后跑 `--write`；`.workbuddy/memory/**` 排除。
- **新 PR 预判三处登记**：`.env.example`（audit-api-hardcode）+ `config-leak-allowlist.json`（顶层 `entries`）+ `e2e-guard` 的 `EXPECTED_CONFIG_KEYS`；新 e2e 脚本补 `run-e2e.cjs` 的 `WEIGHT`。
- 收口类 issue 关了就回去划文档缺口表（`~~原文~~` + 已修 #nnnn）。
