# olua 长期记忆（索引）

> 按域不变量 → `topics/架构不变量.md`；查坑 → `topics/踩坑速查.md`；「做过没有」→ `topics/进度年表.md`；
> 登记清单 → `topics/登记清单.md`；展开做法 → `.workbuddy/skills/`。
> **本文件只留「每条 PR 都要照着做的规则」**；一次性结论进年表，细节进 topics（别把长文塞回来，本文件会超限被截断）。

## 纪律
- issue → 分支 → PR（「关联 #n」，**不写 Closes**）→ 本地门禁绿 → squash → 手动 `gh issue close`；**gh 的正文 / 评论一律 `--body-file`**（反引号会被 zsh 当命令执行，#1565）。
- 要跑 e2e 的 PR：先在本地把分支 `merge --no-ff` 进 master，在本地 master 跑 `make ci-static` + `make e2e-all`，绿了才 push 分支 + PR；**不许先合远程再跑**。
- **主仓只停 master**，只做 fetch / `pull --ff-only` / worktree 管理；所有改动在 `~/worktrees/olua-<issue>`。合并后立刻同步 + 删本地分支与 worktree。
- **不跑 CI**（门禁 = ci-static + e2e-all + client-test，本地连跑 2~3 次绿就合）；**不自行构建客户端**（用户不说「你自己测试」就到 `make client-check` 为止）。
- 多会话并行：动笔前 `git status` 认领，只 `git add <明确路径>`；依赖 `cp -al`，**别 `ln -s` 别人的 worktree**；worktree 缺 `client/temp/declarations`（`cp -R`）与 `client/assets/resources`（整树 `cp -al`，软链会让 audit-resource-refs 漏扫）。
- 仓库 PUBLIC：密钥 / IP / 邀请码 / JWT 不进记忆不进库；`website/` 默认不动；官网数字改前先跑 `project.html` 注释里的复算命令。
- **现状 ≠ 正确**：issue 正文先按行号实测 `server/src` + `admin/src` 再动手。待决定项实时问（一轮 1~4 个）；文档禁写「不做」（写「暂时放置 + 重开条件」）；「已定」只标用户亲口拍过的。
- 写日日志先 `tail`（多会话 `cat >` 覆盖过别人 85 行），追加一律 `cat >>`。`.workbuddy/memory/**` 是跟踪文件：**`git fetch && git reset --hard origin/master` 之后**再写，单独一次 `memory: #nnnn …` 提交推送。
- 并行会话会 `reset --hard` 主仓（#1559/#1560），本地未推送的 merge 会被抹，**验证一律在 worktree 跑**（无 `server/data/olua.db` 正是 CI 形态）；主仓只做 push 前核对。
- 并行会话还会**把你本地未推送的 merge 一起 push 到 master**（#1572 实测）：写完 feature 立刻 push 分支 + 开 PR，别把「本地合并」留过夜。
- 跑完 `--write` 必须 `git add -A`（merge 自动 stage 过的文件改了不进 index，本地绿 CI 红）。登记清单见 `topics/登记清单.md`。

## 测试与门禁
- **只校验代码不校验数据**：形状 / 字段名 / 映射 / 状态机 / 存在性进断言，数值 / 次数 / 位移 / 配置期望值不进；「确实发生」用 `waitFor`，准备用 `changes` 别事后 `COUNT`，阈值换相对关系（#966）。
- 源码断言切方法体**按大括号配对**；反证法：名字写错必须拿空串；改守点必须反证。
- **断言口参数顺序写反 = 满屏假绿**（#1517）：`configs-sandbox.check` 是「条件在前」，包一层 `expect(名称, 条件)` 再写。`@property({type: Label})` 序列化的是**组件引用**（`objs[ref].node` 才是节点）。
- 锁格式不锁数值 · 显示效果不写断言 · 血量数「比上次低」次数 · 时序别赌 wall-clock · 改日志格式全仓搜测试文案 · **改 src 先 build**（e2e-all 不自己 build）· 红时先读服务端日志。
- 跑 e2e 前 `rm -rf server/dist && make server-build`（tsc 不删「源文件已删」的旧产物，残留 `config-snapshot.js` 会假红）。
- 主仓 `make ci-static` 的 `audit-resource-refs` 读 `server/data/olua.db`，本地 dev 库会报素材断链 —— 数据漂移，**worktree 无库才是 CI 形态**，别补素材。
- 出厂没有的刷怪区必须在起服后、首次进图前插（#1084）。延迟指标只打印分位数不设阈值（#1043）。
- **e2e 自己塞配置**（#1604 起启动零写入）：用 `server/test/lib/config-fixtures.cjs` ——
  `ensureSchema(dbPath)` 只建表不起服（`new DatabaseService({get})` + `onModuleInit`，随即关）/
  `seedGrowthFixture` / `seedStatuses` / `seedMoneyItems` / `seedLevelScrolls`。文件库「先建表 → 写夹具 → 再起服」；
  **`:memory:` 库没法提前塞**（另一个连接看不到）→ 那种套件改文件库（`e2e-soak` 就是这么改的）。
- 「只有新加的没声音 / 图片」先查产物新旧（#1301）：`resources/config.json` 映射 + `assets/main/index.js` 调用点两样缺 → 重新构建。
- 合并前类型检查以 `make ci-static` 为准（#804）；**同步 master 后必须再跑一次**（并行会话会顶回派生数字，#1542）；**PR 合并后还要在新 master 上复跑一次**（base 可能在 fetch 与 merge 之间又前进，#1590）。
- 工具链：只信 Grep 工具（BSD grep 不可靠）· 批量替换 `perl -pi -e` · `curl --noproxy '*'` · 判进程 `kill -0`。

## 架构不变量（全量 → `topics/架构不变量.md`）
- **服务端权威**：BizException 400 · 乐观锁 409+20006 · 校验 40000 · 失败 `data` 恒 null · 客户端零决策零兜底；方向恒 `apply-snapshot → game-config → types`；`SERVER_INVENTORY_FIELDS` 不补默认。**刻意例外**：玩家移动 = 客户端演算 + 4Hz pos 上报（#1146）。
- **区 = 服务端上下文不是参数**（#954）：玩家侧零 `zoneId`；取别区对象一律 404；管理端 `X-Zone-Id` 必填。
- DTO boolean 必须 `@IsBoolean`（#1010）；校验消息全中文，统一 `httpValidationPipe()`，别再 `new ValidationPipe`（#1172）。
- **纯换算的配置列跟着「选择动作」一起算**，别做成第二个步骤（#1556）：怪物几何 = plist 两字段，选了素材目录就顺手量；算不出来写 0 不阻塞保存，「不动」与「写 0」用类型分开。
- **刷怪区刷新 = 自然时间检查点**（#1559）：只许 `nextRefreshAt`（epoch 网格）+ `randomSpawnCount`（闭区间）；补要等节奏、裁不能等；地图常驻；`area_id === null` 的老实例才走 `WORLD_RESPAWN_MS`。
- 跨进程指令一律落表 + 轮询；管理端不直接改内存、不 DELETE 投影表。
- **地图碰撞只认 tile 格子**（#1570，作废 #1190 点绘）：管理端刷格子，保存时现算多边形走 `collisions/batch` 的 `replace`（服务端零改动）；**格子索引允许为负**（外墙 x ≈ -64）；改纯函数必跑 `make admin-test`。
- **启动一行都不写**（#1604 推翻了 #1588 / #1600 的「启动补缺行」）：`DatabaseService` 的 10 处 seed、`common/constants/*` 的出厂清单、建表段的 `INSERT OR IGNORE` 全删了 —— 启动不补行、不清理、也不写 `config_meta.*_seeded` marker，配置唯一来源是运营导入 / 录入的库数据。**空表不是 bug**：`equipment_meta` 空 = 0 档（点「添加一档」保存即 upsert 建行）、`equipment_slots` 空 = 0 部位（`POST /admin/equipment-slots`，key 只许取 `EQUIPMENT_SLOT_KEYS`）、`growth_scalars` 空 = 0 键（PATCH 即 upsert 新建）、等级曲线空 = 只走配置快照导入（管理端给空态提示）。**运行时也不许回落出厂值**：空权重 = 只出光板 `p0s0`、`getEquipmentMeta` 空表读 0 档、`effectiveAssignments` 不回落映射。缺行时的纯 `UPDATE ... WHERE id = 1` 影响 0 行**不报错**（接口 200 / toast 成功 / 刷新回退）—— 所以写侧一律 upsert，这条没变。底图路径 `ui/slot/<key>`（#754 之后）。
- 守点：`audit-zone-scope` · `audit-admin-zone` · `audit-server-boundaries`（type-only import 也计数）· `audit-admin-ui`（七条，改守点必须反证）。

## 客户端 prefab 与引擎坑
- **玩家碰撞体 = 圆 r=18**（#1583，`roleBody.colliderRadius` / `CircleCollider2D`）。**别再提六边形**：同「处处 40 宽」的六边形撞墙步数是方盒的 3 倍（6 个顶点在墙角同时戳两面墙）；换形状的收益全来自「变小」。`00000` 实测：方盒 444 步撞墙 → 圆 0 步。
- **取碰撞范围一律走基类 `Collider2D`**（`MoveBlocking.getWorldColliderRect` / `BattleMath.getWorldBounds` / `RolePointerInput` 的 offset）：只取 `BoxCollider2D` 的话，换形状后拿到 null、`resolveBlockedVelocity` 直接放行 → **角色穿过怪物**（静默失效）。服务端 `cast-guard` 的 20/20/20 有意不改（往宽偏只是少拦，改窄会误判超距）。
- **弹窗 prefab 三形态**：①壳内本体（DialogFrame 提供壳，`editor_preview` 是第一子节点且**只 mock 外壳**，用 `shellPreview()`，有页脚传 `{foot:{left,right,textWidth}}`）②整块弹窗（面板自己画 + 全屏遮罩，**不要** editor_preview，第一子节点是遮罩）③自绘浮层（面板自己画但不盖全屏，如 HoverTip，也不要 editor_preview）。`extends Node` 的弹窗要**改门面**（`readonly node` + Body）再 prefab 化。注入点跟「谁会开这个弹窗」的场景走，漏绑退旧路径；按钮一律 `ToneButton.onTap`（审计零白名单）。**载体别选错**：`createRoundedPanel`/`createGlassPlate` 那族用 `GlassPanel`（填边框色 + 内缩 1px；`RoundRect` 是 fill+stroke，换错丢边框），两态按钮用 `TabItem`，`EditBox` 只给槽位（引擎自建 Label + DOM 覆盖层）。`Mask`/`ScrollView` 可进 prefab（字段照 `client/library/**` 落盘样本，别按 .d.ts 猜），拦穿透放 Body.onLoad；**数据挂 `content` 不挂视口**（#1593 仓库网格挂错层级，28 行只看得见 7 行）。**宿主自带偏移的组件给槽位 (0,0)**（#1599 背包 `BagGridView` 自己设 (0,6)）；**prefab 化后别再 `getChildByName` 取弹窗内部节点**（prefab 根是子节点，按名字取只在 prefab 路径拿到 null）——build 时把 Body 引用记进字段；改按钮文案分两套（`ToneButton.setText` / 手拼 `<按钮名>_label`）；**Graphics 现画的小装饰（矢量图标）→ prefab 给空槽位 + Body.onLoad 用原 helper 补画**（#1603 金勾）；**同构多窗 = 一份生成器 + 一张差异表 + 每窗 Body/契约**（Body 静态 prefab 槽一类一个）。范式见 `skills/olua-client`「五之十一」。
- **同一个引擎多份几何 = 两份 prefab + 一个 Body**（#1607 总览双窗）：静态件只差几何时的正确解不是「一份 prefab 运行时改坐标」，而是两份 prefab（打开就看见实际界面）+ 一个 Body 用 `static prefabs: Partial<Record<kind, Prefab>>` + `setPrefab(kind, prefab)`；生成器一张差异表 + 一份共用几何。
- **`BaseDialog` 的 render 里不能 `clearChildren(body)`**（#1607 成就窗）：prefab 化后页签 / 小结 / 滚动区是实体节点，清 body 会一起清掉 —— 只重建 `content` 里的行。副作用（切页保留滚动位置）反而是对的行为。
- **页脚归属按「谁建的」分**：走 `openFrame` 的窗页脚由 `DialogFoot.prefab` 实例化 → prefab 里只在 `editor_preview` mock（`shellPreview` 的 `foot`）；手工 `createDialogFoot` 的窗 → prefab 里放**实体** `DialogFoot`，运行时只 `setTexts`。两样都做会叠两层。
- **prefab 数据契约**：`cc.Prefab.data` 与全部 `PrefabInfo.root` 指向「无父 cc.Node」真实 id（#1426，别写死 index 1）；根节点**排数组第一个 cc.Node**（#1494，否则编辑器把第一个子节点改名）；节点必有 `_prefab`、组件必有 `__prefab` 且唯一宿主（#1391）。
- **代码 Graphics 现画的东西烘进 prefab 必然消失** → 用组件载体：`FillRect` / `FillCircle` / `RoundRect` / `VectorPlate` / `ToneButton`（全 `executeInEditMode`）。prefab 里「看不见」先问这句。
- 固定节点名进 configs 契约（`dialogFramePrefab` / `roleInfoDialogPrefab` / `worldMapDialogPrefab` 的 `nodes`），组件里不写字面量（audit-config-leak 会拦）。
- prefab Label 系统字体 → 运行时 `UiHelper.applyDefaultFont`（#1407）；指针事件配 `UITransform`；**1px 描边实机不渲染**（填边框色再内缩 1px 填底）。
- `cc.Layout`：`_layoutType` 1 横 2 纵 · `_resizeMode` 1=CONTAINER · `_verticalDirection` 1=TOP_TO_BOTTOM · `_isAlign` 是共用位、只在对齐类型下生效（旧工厂纵向写 alignHorizontal 实际 false）。
- **升级演出只有 `playLevelUpShow()` 一个入口**（#1567）：四条路径共用 `storage/level-up-show.ts`；判据只认服务端 `toLevel / levelsGained`，批量多级只演一次；音效不受 `ui_effects.enabled` 管。
- **走 / 跑步长与速度是运行时参数**（#1564）：`autoBattle.walk/runStepLength` + `walk/runSpeed`（上限 400 与 `movement.maxSpeed` 同尺）；刚体 = px/s ÷ `PHYSICS_PTM_RATIO(32)`；到步阈值 = 速度 ÷ 60；`configs/role.ts` 只剩 PTM。
- **地图点位几何只有一套**（#1535/#1545）：NPC 与门都是 100×170 flexCol + 名字条 100×20 + 精灵区 100×150；挡位 `POINT_COLLIDER_SIZE/OFFSET` 100×60 + `registerStaticObstacle`；改一边同步另一边与 `SpriteAlignWorkbench`。
- 滚动网格首行边框被 mask 裁掉（#1104）：content `anchorY=1` 压顶边 → 四边留 3px、视口同步放大。
- CCClass 销毁后字段被 `_destruct` 置 null（#1188）：Store 的 onChange 监听器 `onDestroy` 先退订再 reset。

## 仓库与远端（双仓）
- `origin` 两个 pushurl（GitHub `WebCoderT/olua` + Gitee `putiwan/olua`）；**Gitee 只读镜像已删，别加回来**。
- 合并 PR 后必须补推：`gh pr merge` 只改 GitHub → 本地 `pull --ff-only` → `git push origin master`；`--delete-branch` 不删 Gitee 分支，补 `git push gitee --delete`。
- 一致性核对 `ls-remote` 两侧 `refs/heads|tags`；别用 `--mirror`；别配 `remote.origin.push`（有值后不带参数的 push 不推分支）；tag 用 `push.followTags`。

## 素材 / 部署（展开 → `skills/olua-deploy`）
- 素材缺图看三处：DB 9 张带 icon 表 · `images.ts` · `audit-resource-refs.cjs`；Release 分发已下线（#1293），核对用 `resources_sync.py verify`。
- **边框 / 详情背景的 key 就是资源名**（#1595）：`border-<n>` → `effect/border/<key>`、`bg-<n>` → `effect/background/<key>`，客户端**没有白名单**（`borderResource` / `detailBackgroundResource` 纯函数 + 形状校验）；新素材放包即可用，缺图由 `audit-resource-refs` 点名。
- **装备素材按部位分树**（#1594）：`weapon` → `equipment/weapons`，其余部位 → `equipment/clothes`（`OUT_ROOTS` 就认这两棵）；管理端资源字段的 `rootDir` 必须走 `equipmentAssetRoot(slot)`，**别再写字面量**（写错不报错，只弹「这个目录下没有动画资源」）。
- compose：admin:80 唯一入口 / game:8080 / server:3100 / realtime:3101；`/game-resources/` 由 admin nginx `alias` 直出（#1305/#1307），不许反代 game；本机无 docker/envsubst，模板渲染只能在服务器做。

## admin 视觉（legend 设计系统，展开 → `skills/olua-admin-ui`）
- token 唯一来源 `admin/src/index.css` `@theme`；**Tailwind 内置色族与裸色值全禁**；金底深字；SVG 用 `var(--color-*)`。
- 守点 `audit-admin-ui` 七条，改守点必须反证；显示效果人眼看截图不写断言。
- **异步字典只能订阅着读**（#1555）：`useEntityOptions` / `useDropItemOptions` / `useSyncExternalStore`；禁 `useMemo(() => xxxIds(), [])`；表单默认值不许拿名单猜；`mapCatalogReady` ≠ `mapCatalogLoaded`。
- **画布类 SVG 拖动容器必须 `select-none`**（#1579）：桌面上 `mousedown` 会立刻 `selectstart` 进文本选择（I 型光标 + 选区），手感 = 「拖不动」；跟随光标的元素里别放 `<text>`（同样的坑）。**CDP 合成鼠标事件不跑选择逻辑 → 自动化全绿、人手上是坏的**：画布交互要按事件序列（`selectstart` / `pointercancel` / `dragstart`）验，不能只看状态数字。
- **管理端「整边替换」页面的新增默认即落库**（#1609 边框/背景，对齐怪物「创建怪物」）：别做成「先加草稿再点保存全部」。预检要拿**含新增条**的清单算，否则「新增的 key 补上悬空引用」会被自己拦住。
- **对齐工作台的装备清单读 `equipments`**（#1614）：清单 = `GET /admin/equipments?slot=cloth|weapon`（分页拉满，`size` 上限 100）；静态 `admin/src/data/equip-align.catalog.json` 只剩 `directions`/`body`/`inShow`/`role` 四段常量（裸模不是装备，**没有生成器**）。**别再往静态文件加 clothes/weapons**。保存仍写 `equip_aligns`/`equip_in_aligns` 覆盖表；行→条目映射在 `equipAlign/equipment-map.ts`（零 runtime import，单测直跑）。

## 口径与守点数字
- 数字以现算为准：e2e 按 `test:e2e*` 脚本数、client 单测按 `make client-test`、表数按 `config-tables.cjs`（别在文档里记死）。
- 派生数字守点：`audit-docs-toc` + `audit-count-claims`；加 / 删接口 / 表 / e2e 后跑 `--write`；`.workbuddy/memory/**` 排除；docs/README 行数列已删。
- **新 PR 预判三处登记**：`.env.example`（audit-api-hardcode）+ `config-leak-allowlist.json`（顶层 `entries`）+ `e2e-guard` 的 `EXPECTED_CONFIG_KEYS`；新 e2e 脚本补 `run-e2e.cjs` 的 `WEIGHT`。
- 收口类 issue 关了就回去划文档缺口表（`~~原文~~` + 已修 #nnnn）。
- 保持现状：技能 1011 / 快捷键 6 格 / 装备 7 部位。
