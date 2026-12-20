---
name: olua-client
description: olua 项目客户端（Cocos Creator 3.8.7 + TypeScript，Cocos 工程在 `client/`，即 client/assets/）里「跟服务端打交道」的开发与改动做法。仓库是三端平级：client/（客户端）/ server/（NestJS）/ admin/（React），各自有 README 与 FAQ。核心心智模型：本地只是缓存、服务端才是权威，但游戏数据的唯一真相是客户端自己的 client/assets/configs（服务端不认识这些配置）。涵盖：ui/utils/net 的分工（生成物 ApiRoutes / ApiModels / Api 禁止手改，手写 HttpClient / ApiCodes / ApiError / Session / RoleSync / NetworkSetup）、地址唯一来源 client/assets/configs/network.ts（baseUrl timeout retry roleSyncDelay）、请求唯一出口 HttpClient（XHR、令牌注入、超时重试、统一包裹解包、ApiError 归一：文案优先用服务端 message、兜底走 configs/texts 的 net 开头文案 key、代码里禁写中文）、silent 模式（失败不弹全局提示但令牌失效仍回登录场景）、进游戏流程以服务端为准（RoleApi.select 拿完整数据 → StorageManager.cacheServerRole 带 revision → StorageManager.onlineRole → 进场景，数据不完整则不进场景）、落盘唯一出口 updateOnlineRole 同时是进度同步唯一触发点（RoleSync 防抖 1.5 秒、Game.onDestroy 里 flush 补推并摘除五个回调）、角色修订号乐观锁自愈链（onSaved 写回版本 / 命中 20006 不重试不覆盖而是静默拉最新交给 onConflict 后台改动优先 / 命中 20002 角色被删则 onMissing 清缓存回选角场景 / 命中 20007 被管理员下线则 onKicked 只清在线标记 clearOnlineRole 绝不删角色）、令牌作废 40103 回登录、失败降级不阻断游戏、新增脚本必须补 .meta、client/assets 改动后要 grep 核对磁盘并 sleep 20 秒复检编辑器回写、client/tools/lib/net-sandbox.cjs 与 client/tools/test-client-net.cjs 的沙箱单测写法（XMLHttpRequest 由测试注入）、仓库根 tools/audit-api-hardcode.cjs 与 audit-api-generated.cjs 两道守卫、每处理完一个问题按功能提交一次代码。触发场景：用户说"客户端连不上服务端""加一个客户端请求""登录注册选角出问题""角色进度没保存""后台改了角色玩家这边被覆盖""角色数据丢了""被踢下线了""提示已被管理员下线""改网络层""跑客户端网络层单测""接口报错提示不对""打包后请求失败""提交代码""commit"。
agent_created: true
---

# olua 客户端（Cocos Creator）：与服务端打交道的那一层

Cocos 工程在 **`client/`**（用它打开这个目录；资源在 `client/assets/`），没有 npm 脚本；用 Cocos Creator 3.8.7 打开 `client/` 运行。
`server/`（NestJS）与 `admin/`（React）是另外两个**平级**子工程；仓库根只放总 README / FAQ、跨端 `tools/` 与官网等。

## 零、最高优先级硬规则（用户强制口径，#2293 起零豁免）

> **TS 文件只允许编写逻辑和数据等，不允许参与 UI 样式更改绘制。**（用户原话）
> **整个客户端，不允许有任何豁免。**（用户强制补充，2026-12-19）

**生成器与手改的关系（2026-12-20 用户追问后定稿）**：`gen-*.cjs` 是**一次性迁移/首生成工具**，不是 build step。`prefab` / `scene` 一旦经用户在 Cocos 编辑器里手改，**禁止重跑会整份重写或重烘该文件的生成器**——重跑会把用户改的尺寸/位置/颜色/贴图覆盖回生成值。确需新增静态件时只能走 `prefab-patch.cjs` 最小补丁并保留既有 override；重跑前必须 `git diff` + 语义对比，发现用户手改差异就停止并改为人工补丁。任何“重跑一下生成器修 fail-fast”的做法，都必须先确认目标文件没有用户未提交/已提交的手改。

这是凌驾于本技能其它所有条款之上的第一规则，且**没有任何白名单 / 例外 / 动态判据**：

- 范围：整个客户端的 TS 文件 —— `client/assets/**/*.ts`、`client/configs/**/*.ts`、`client/types/**/*.ts`、`client/tools/**/*.ts` 一视同仁；不因「调试层 / EditBox / 运行时实体容器 / 数据驱动 / 生成器快照 / 历史遗留 / 低收益」而豁免。**要新增例外必须由用户明确书面同意并先改本段，否则一律按违规处理。**
- 禁止：`new Node` / `addComponent(UITransform|Graphics|Sprite|Label|Button|Layout|Mask|UITransform)` / `setContentSize` / `setPosition` / `setScale` / `setAnchorPoint` / `setSiblingIndex` / `.color =` / `.fontSize =` / `.lineHeight =` / `.opacity =` / `.layer =` / `fillColor` / `strokeColor` / `lineWidth` / `Graphics.roundRect|rect|circle|arc|fill|clear` / `spriteFrame` / `sizeMode` / `horizontalAlign` / `verticalAlign` / `enableWrapText` / `overflow` / `cellSize` / `spacing` / `padding` / 运行时 `new Size|Vec2|Vec3|Color` 用于 UI 几何或配色 / 非 prefab 模板的 `instantiate`。
- `configs/` **同样不豁免**：静态 UI 几何 / 字号 / 颜色 / 对齐 / 文案不得留在 TS 配置里；生成器若需要快照，必须明确标为「生成期只读镜像」且不得成为运行时真相。`skillListDialogLayout.points/list/row` 这类字段属于违规残留（#2293）。
- 一切常驻 UI 必须是场景 / prefab 里的**静态节点**。**静态文案也必须在 prefab / scene 里烘死**：标题、页签、固定按钮、提示行、空态、状态字、图例、固定键值一律不作为运行时 `getText()` / `label.string` 写入。`texts.ts` 只放随数据变化的模板与一次性提示。
- TS 只做四件事：**写动态文本**（带数据插值的 `label.string` / `ToneButton.setText`）、切状态（`node.active` / `setSelected` 这类纯数据接口）、播动画/换帧、绑事件。调用组件接口传业务数据，不传几何/颜色/字号。`instantiate(prefab)` 是 prefab 静态件的实例化入口，不是样式写入，零豁免扫描器不计入样式 API；`spawnPrefab` 这类包装也不能因为改名就绕过既有守点。同理，`addComponent(CircleCollider2D|SmallMap)` 这类逻辑组件、`spriteFrame` 换帧数据、Canvas2D 光标绘制都不属于 UI 样式写入，扫描器按 API 语义分类，不按字面命中；但静态 `addComponent(UITransform|Graphics|Sprite|Label|Button|Layout|Mask|UIOpacity|Widget)` 仍一律违规。
- 随数据连续变化的绘制（进度弧 / 血条 / 齿轮）必须由 prefab 上的组件载体按 `@property` 绘制，TS 只调数据接口（如 `setRatio`）；**不许**在 TS 里 `clear` + 重画 Graphics，也不许 `setContentSize` 改填充宽度。
- 场景级 UI 直接建进 `*.scene`；可复用件拆 `ui/prefabs/lib/*`，用 `@property({type: Node})` 引用需操作数据的节点，实例内部组件按节点 `getComponent` 现取。
- **弹窗壳同样适用**：`openFrame()` / `createDialog(name, title, ..., size)` / `bindNestedShell()` 把标题与尺寸当参数写入，属于待清零的违规路径；尺寸必须烘进本体 prefab 的 `DialogFrame` override。
- **要在已有列表/表格里加同款行**：必须在 prefab 里把行节点做成静态节点，名字 = 数据键（如 `critDamage`），TS 只 `getChildByName(key)` 读节点填文字。绝不在 TS 里 `instantiate` 模板行补 UI。
- 现有行是**嵌套 prefab 实例**时，克隆脚本要过四道坑（闭包跳过反向引用、`__id__` 递增重映射、嵌套实例登记 `nestedPrefabInstanceRoots`、文案 override 逐份改），完整手册见 `cocos-render` 技能的 `references/prefab-nested-instance-edit.md`。

## 一、三条必须记住的边界

1. **本地 `roles` 只是缓存，服务端才是权威。** 进游戏必须从服务端拿完整数据，拿不到**不进场景**；同时写入必须经过服务端。
2. **游戏数据的唯一真相是客户端自己的 `assets/configs`。** 服务端只存一份不透明 JSON，它不认识装备槽位名、技能 id。所以「服务端校验失败」几乎总是**客户端发出去的形状不对**，而不是服务端不懂游戏。
   **例外是地图（#573 / #667 / #672 / #676，用户定）**：地图的玩法配置（名称 / 类型 / 进入条件）**不在客户端**，
   由 `GET /game-config` 下发、`applyMapRows` 整表覆写 `configs/game-config.ts` 区 18 的运行时表；客户端只留**资源约定**
   （`mapSrcOf(id) = map/<id>/<id>`）。所以「地图名显示成『地图 0』」先看快照拉没拉到，
   别去客户端找配置 —— 那里已经没有出厂数据了。
   **NPC 点位 / 复活点 / 刷怪区 / 碰撞盒同样归服务端**（`maps.npcs` / `maps.revive` / `maps.spawnAreas` /
   `maps.collisions`）：**TMX 里一个对象组都没有了**（`tools/strip-map-objects.cjs` 整组删掉，
   `TiledObjects.ts` / `tiledGroupNames` / `mapPointToWorld` 全部下架），地图文件只剩瓦片与图层 = 只做显示。
   想在图上多看一个点位、改一处碰撞，去管理端「地图管理」，别再改 TMX —— 改了也不生效，而且没人会知道为什么。
   客户端读碰撞的两处都是快照：`CollisionAreaSpawner`（建静态碰撞体）与 `AutoBattle.readStaticObstacles`
   （挂机寻路的静态障碍）。
3. **怪物实例与掉落也只信服务端（#581）。** 进图无条件 `CombatChannel.sendWorldJoin(mapId)` 登记；服务端按
   `map_spawn_areas` 播种、按 `monster_drops` / `drop_tables` 抽掉落并**直接写背包**，`roles/pickDrop` 管
   「地上这件归谁」。客户端只做三件事：把下发实例落成节点、把 reward 演出来（`DropManager.spawnResults`
   带必填 `castId`）、点地上的东西发 pick 帧等 `applyPickResult`。**「通道断了就本地自己算」的分支一律不许加回来** ——
   守卫 `tools/audit-world-authority.cjs`（`ui/` 下出现 `spawnByAreas` / `rollDropTable` / `resolveDropTable` /
   `static hurt(` / `addGood(`，或 `skills/` 下出现 `calcSkillDamage(` / `MonsterManager.hurt(`，即判红）。
   **别人的击杀走 `monster-ai` 帧的 `kills`（#689）**：死亡清场（无奖励路径）+ `spawnRemoteDrops` 铺掉落 ——
   纯演出、无 pick 定位不可拾取（账本在击杀者名下），自己的击杀按 accountId 跳过（settle 已演）。

## 二、`ui/utils/net` 的分工（生成物 / 手写）

| 文件 | 来源 | 干什么 |
|---|---|---|
| `ApiRoutes.ts` | **生成**（禁止手改） | 路径表 —— 客户端唯一的接口路径来源 |
| `ApiModels.ts` | **生成** | 服务端 DTO 的镜像（实体类型） |
| `Api.ts` | **生成** | 接口方法（`HealthApi` / `AuthApi` / `RoleApi`），并再导出模型类型 |
| `HttpClient.ts` | 手写 | 请求的唯一出口：XHR、令牌注入、超时与重试、包裹解包、`ApiError` 归一 |
| `ApiCodes.ts` | 手写 | OpenAPI 表达不了的三样：错误文案 key、`RELOGIN_BIZ_CODES`、`ROLE_SYNC_BIZ_CODES` |
| `ApiError.ts` | 手写 | 错误归一（kind：network / timeout / http / business）与 `needRelogin` |
| `Session.ts` | 手写 | 令牌与会话（localStorage） |
| `RoleSync.ts` | 手写 | 角色进度同步（防抖推送 + 乐观锁自愈） |
| `NetworkSetup.ts` | 手写 | 把请求层接到入口（`Game.ts`）的接线 |

**生成物的来源与服务端同源**：`server/openapi.json` → `tools/gen-api.cjs`。
改接口**只改服务端**再 `cd server && npm run gen:api`；生成物手改会被 `tools/audit-api-generated.cjs` 拦下。

## 三、地址与请求的唯一出口

- **地址**：`client/assets/configs/network.ts` 的 `baseUrl`。环境差异只有 `DEV_MODE` 一个手动开关：开发模式（`true`）走 `devBaseUrlFor(pageHostname())` —— **主机取自当前页面**（电脑 localhost、手机用局域网 IP 打开就是那个 IP，真机调试零配置），打包（`false`）走同源 `/api`。客户端代码里**不允许**再出现任何服务端地址字面量。改这条派生逻辑时记着同步 `client/tools/test-client-net.cjs` 的三条形状断言。
- **请求**：只能从 `ui/utils/net/HttpClient.ts` 发出。业务层不碰 XHR、不拼令牌、不判状态码。
- 同一配置文件里还有 `timeout`（单次超时）/ `retry`（**只重试网络层失败**，业务失败不重试）/ `roleSyncDelay`（进度同步防抖）。
- 守卫：在**仓库根**跑 `node tools/audit-api-hardcode.cjs`。

## 四、错误处理口径

- 三端统一响应包裹 `{ code, message, data, timestamp }`，`code === 0` 才是成功；请求层负责解包，业务层只拿 `data`。
- 失败统一归一成 `ApiError`，**提示文案优先用服务端的 `message`**，兜底才走 `configs/texts` 里的 `net_*_tip`（代码里禁止写中文文案）。
- **`silent` 模式**：失败不弹全局提示，但 `needRelogin` 仍然回登录场景。**角色进度同步必须走 silent** —— 否则后端一挂会按防抖节奏反复刷屏。
- 命中 `ApiCodes.RELOGIN_BIZ_CODES`（40100/40101/40102 + **40103 令牌被作废** + 10004 封禁）→ 清会话回登录。40103 出现在「管理员在后台重置了你的口令」时：不只是口令变了，**手里这个令牌已经作废**，只能重新登录。

## 五、角色数据流（进游戏 / 存档 / 自愈）

**进游戏**：

```
RoleApi.select(id)  →  StorageManager.cacheServerRole(detail)   // 连 revision 一起缓存
                    →  StorageManager.onlineRole(id)
                    →  进场景
```

**数据不完整（缺 data / 解析失败）→ 不进场景**，宁可留在选角界面也不能进一个空角色。

**存档**：`StorageManager.updateOnlineRole` 是**落盘唯一出口**，同时也是**同步唯一触发点**（内部 `RoleSync.schedule` 防抖 `roleSyncDelay`）。
`Game.onDestroy` 里要 `flush()` 补推切地图 / 退出前那一次，并把四个回调**全部置 null**。

**乐观锁自愈链**（`RoleSync` 五个静态回调）：

| 回调 | 触发 | 做什么 |
|---|---|---|
| `onSaved` | 推送成功 | `StorageManager.applyServerRevision` 把新版本写回本地基线 |
| `onConflict` | 命中 **20006**（别处改过） | **不重试、不覆盖**；静默 `RoleApi.detail(id, { silent: true })` 拉最新，交给入口缓存 + 飘字 `role_sync_conflict_tip` + 刷新界面（**后台改动优先**） |
| `onMissing` | 命中 **20002**（角色被删） | 飘字 `role_sync_missing_tip` + `deleteRole` + `loadScene("RoleSelector")` |
| `onKicked` | 命中 **20007**（被管理员下线） | 飘字 `role_sync_kicked_tip` + `StorageManager.clearOnlineRole()` + `loadScene("RoleSelector")`。**绝不能调 `deleteRole`** —— 角色还在，删了就真没了（`tools/test-client-net.cjs` 钉了「这段处理里不许出现 `deleteRole`」） |
| `onFailed` | 其它失败 | 留给下一轮防抖，不打断游戏 |

20002 与 20007 只差一个码，后果却完全相反：**前者是「这个角色没了」，后者是「这个角色不让你现在玩」**。写反了就是把玩家练的号删掉。

新增字段不影响旧行为：`revision` 是**可选**的，不带就是「最后写入者胜」。

**角色外观的取源只有一处**：`configs/game-config.ts` 区 14 的 `getFashionOut` / `getFashionIn`，优先级 **时装（`fashionCloth`，时装 id）> 装备衣服 > 性别默认外观**。
场景主角（`RoleAppearance`）、进图预载（`PreloadManager`）、弹窗内观（`RoleInShowView`）、**远端玩家（`OtherPlayerManager`，数据来自互见帧的 `appearance`）** 四处都调它 —— 谁自己判一遍，就会出现「弹窗换了、地图上还是旧的」「进图第一帧空着」或「别人看你还是旧衣服」。
`RoleAppearance` 收的是**结构化子集** `RoleOutSource`（`sex` / `equipments.cloth|weapon` / `fashionCloth` / `speedRate`）而不是 `Role`：远端玩家拿互见帧那四样字段拼个轻量对象就能复用同一份装配。**要加装配逻辑就加在这里**，别在别处再写一份（#383 之前远端玩家是自绘的蓝色占位圆，就是这个坑）。
服务端那侧的对应口径：互见帧 `appearance` 的「没穿」用**空串**，客户端 `toOutSource` 转成 `null`；外观与血条分母都按 `PLAYER_APPEARANCE_REFRESH_MS`（默认 5s）懒刷新 —— 换装 / 升级走 HTTP 存档，实时进程不会被告知。
时装**只换外观不换数值**：不重算 `combatCalc`、不动 `hp`；它也没有 `outPositions` / `outScale` 这类几何参数，所以缩放与偏移仍按装备那件（穿时装不会把角色挪位）。
**外观位置的锚点是「画布中心」，不是「脚下」**：衣服 / 武器 / 裸模三个节点都是默认 `anchor 0.5/0.5` 的 Sprite，`outPositions = 0` 的语义是「**画布中心**落在角色脚下」；而美术画布底部还留着 25~66 单位的空白，所以全 0 会把外观整体沉到地面以下（裸模曾因此沉 31 —— 开着 `debug.colliderRange` 时一眼能看到身体落在碰撞盒的下半部分，看着像「锚点跑到人物身体正中间」）。踩地面的偏移只能按素材量：出厂值见 `configs/role`，其余件归管理端「装备对齐」（`/equip-align` 的「脚底贴地」按 alpha>200 的轮廓算）。别在运行时按内容 bbox 猜 —— 裁剪框里混着影子和光晕，按它算永远差几个像素。
**内观是另一套几何**（`in_position` + 两轴缩放 + `inManual`）：弹窗里只有一个朝向，衣服对背景图上的**圆盘**、武器对**第一件衣服**（管理端 `/equip-in-align`）。几何下发走 `apply-snapshot.ts` 的**第二处显式例外**（`applyEquipInAlignRows`，与外观那处并列；仍是「先还原出厂值再覆写」，且 `ConfigLoader` 每次进图都拉），所以别在别处再写一份覆盖逻辑。武器的 `inManual` 为真时 `RoleInShowView.alignWeapon()` **首行就短路**、用配置绝对值 —— 否则运行时算法会把刚保存的值当场覆盖（没勾的继续自动算）。
**内观几何还要「开弹窗就再拉一次」**（#527）：外观看的是场景里的角色，重进图必然重画；内观只在角色信息弹窗里出现，玩家保存完的第一反应是**再点开弹窗看一眼**，那时场景没重载 —— 只靠进图拉一次必然「看不到变化」。`ConfigLoader.refreshInAlign()` 每次开弹窗拉一次（1 个请求、几百字节），拉到后由 `RoleInfoDialog.open()` 就地重建内观节点；它**不复用**进图那次去重的 `inAlignLoading`（被上个 Promise 顶掉 = 没拉）。另外两套几何的 `catch` 都改成 `console.warn`：一个 404（服务端旧版本）与「保存没生效」长得一模一样，静默吞掉就是吞掉证据。
⚠️ `findOnlineRole()` 每次都从 localStorage 解析**新对象**：改完字段要把**同一个对象**交回 `updateOnlineRole`，写成 `updateOnlineRole(findOnlineRole())` 会把改动丢掉。

**背包写操作全在服务端（#556）**：`StorageManager` 的 `equipFromBag` / `unequipToBag` / `equipBetterFromBag` /
`discardBagGood` / `tidyBag` / `moveBagGood` 六个方法**全是 `async`**，统一走私有 `runBagOp(role, body)`
（`POST /roles/:id/bag-op`，带 `revision` 乐观锁），返回 `Promise<boolean>` = 「有没有变动」。
- **别再自己找空格 / 自己算结果**：卸下时背包满要让服务端回 20012，穿戴要由它判部位与等级。
  本地那份 `findEmptyBagCell` 已删 —— 留着就是第二个真相。
- **`moveBagGood` 是唯一「先动后发」的**：本地 `moveBagCellGrid` 先摆好（拖动是高频操作，
  等往返会显得卡），失败必须**还原 `previous`** 并重刷，否则留下「看着动了其实没动」的网格。
- 成功一律**整份抄回**服务端返回的 `bag` / `equipments` / `combat` / `maxHp` / `maxMp` / `hpRecover` / `hp` / `mp` / `revision`
  —— 穿脱装备会重算属性，只抄 `bag` 会让战力与血条停在旧值。
- 提示由请求层弹（`runBagOp` 失败返回 null）；调用方只区分「有没有变动」，**整理无变动才飘 `bag_tidy_noop_tip`**。
- 沙箱单测：`client/tools/lib/storage-sandbox.cjs` 的 `RoleApi` 替身有 `bagOp`，
  并导出 `installBagOpEcho(RoleApi, StorageManager)` —— 回声桩按 `cells` 重建网格（tidy/move）、
  discard 清格，**只保证「客户端数据层行为自洽」**；真正的守恒校验由服务端 `e2e-bag` 盯
  （该套件已随 #1529 删除，守恒口径仍适用）。
  新写背包单测时记得装上它，否则 `runBagOp` 拿到 undefined 会一路 return false。

**「使用」道具也是服务端结算（#643 / #785 / #787）**：`StorageManager.useGood` 是唯一分发点 ——
`isDrug` → `useDrug`（血蓝）、`isMoneyItem` → `useMoneyItem`（账本入账）、`isLevelScroll` → `useLevelScroll`（等级 +1），
都不匹配才提示「该道具暂时用不了」。三条链路同一个形状：**只报 `{ row, col, revision }`**（金额 / 区间 / 属性一律不往上报），
成功后**整份抄回**服务端返回的 `bag` / 血蓝 / 战斗力 / `revision`，再 `updateOnlineRole` + `updateUi` + `RoleUIManager.refreshBag()`。
- **升级卷轴多一道本地预检**：等级不在 `good.minLevel ~ good.maxLevel` 就直接提示「该换哪一卷」，不发请求
  （服务端仍按 `level_scrolls` 表再判一次，改包跳不过去）。
- **等级读接口 DTO 顶层的 `level`**，不读 `result.data.level`：行上的 `level` 是唯一权威，存档里的那份升级时不跟着写
  （与 `applyKillExp` 同一纪律），读存档会拿到「升级前的旧等级」。
- 失败码要分清：药品/货币/卷轴各有自己的码（如卷轴 `20024` 格子不对、`20025` 等级不在区间、`20026` 到等级上限），
  提示文案在 `configs/texts`，代码里不写中文。

## 五之二、实时帧的落点：一条帧 → 一个 Store → 只演不算

服务端推下来的东西（互见 / 怪物 AI / 结算 / 拾取 / 聊天 / 任务 / **队伍**）都走同一条链路：
`RealtimeClient.onFrame` 按 `type` 分发 → `CombatChannel.dispatchXxx`（只做形状校验）→ **一个静态 Store** → 界面订阅 Store。
**别在组件里直接吃帧**：帧是「变化事件」，界面是「当前状态」，中间少一层就会到处补「关掉弹窗后状态还在吗」这种逻辑。

| 帧 | 落点 | 谁读 |
|---|---|---|
| `players` | `OtherPlayerManager`（互见视图）+ `SocialStore`/`PartyStore`（关系原料） | 地图上的名字颜色、社交面板「附近」 |
| `chat` | `ChatStore` | 聊天弹窗与屏幕气泡 |
| `quest` | `QuestStore` | 追踪栏 / 任务弹窗 / NPC 头顶标记 |
| `party` / `partyInvite` / `expGain` | `PartyStore` | 队伍弹窗、队友金名、经验条 |

- **关系判定只有一个入口**：`configs/social.resolveRelation`，优先级 **拉黑 > 敌人 > 同队 > 同帮 > 好友 > 同地图 > 普通**（同队是 #399 插进去的，队友金）。判定要的两半 —— 我这一半 `SocialStore.relationSelf()`（其中 `partyId` 取自 `PartyStore`）、对方那一半来自互见帧 —— 都在本地，所以关系一变就 `applyRelations()` 就地改 `Label` 颜色，**不重建节点**。
- **Store 的 `clear()` 不拆订阅**：`OtherPlayerManager` 的「关系一变就重刷」是长期订阅，清订阅的症状是「换角色回来队友名字永远是白的」（`SocialStore.clear` / `PartyStore.clear` 都是这个口径，而 `QuestStore.reset` 因为弹窗自己订阅/退订才清 listen）。
- **服务端时钟的字段要换算**：`partyInvite.expiresAt` 是服务端毫秒，直接和本机 `Date.now()` 比会在两端差几分钟时「刚收到就过期」；收到时先算 `expiresAt - 现在` 折成本机到期时刻。
- **「队友分到的经验」必须照搬 `revision`**：那份经验是服务端直接入账的，`StorageManager.applyPartyExpGain` 只改 `exp / level / revision`，**不碰血量**（队友打怪不是我在挨打），不更新基线的话下一次防抖存档必撞 20006。
- 新增一条帧的固定动作：`CombatChannel` 加类型 + `onXxx` 出口 + `dispatchXxx`（形状校验）→ `RealtimeClient.onFrame` 加一条 `if` → `Game.ts` 接线并在 `onDestroy` 置 null → Store + 界面订阅。

## 五之三、HTTP 拉的榜 vs 帧推的状态（#400 排行榜）

榜**不开帧**：一分钟才变一次，开面板时拉一次就够；开成帧只会让「谁在什么时候看到哪一版榜」变得随机。
但它仍要一个 Store（`ui/core/LeaderboardStore.ts`），因为**多个界面要读同一份数据**、且要跨「打开/关闭弹窗」活。

- **`page` 与 `me` 必须并发拉同一份快照**：两个接口的 `computedAt` 相同，分开拉会有窗口期让「我第 37 名」和列表第 37 名不是同一个人 —— 那是这个面板最刺眼的不一致。写成 `Promise.all([page(...), me(...)])`，别写成「先列表、再补自己」。
- **切页签就 `reload`，不读缓存**：玩家打开榜就是想看新的；缓存会让他怀疑「我升级了怎么没动」。仓里**故意没有** `ensure`（「有数据就不拉」的语义留着就会让人以为切页能省一次请求）。
- **请求失败不清旧数据**：只置 `failed`，界面顶部提示一句，旧那份继续显示 —— 一次网络抖动不该把玩家正在看的榜擦成空白。
- **`clear()` 在 `Game.onDestroy` 里调**（跟 `PartyStore.clear()` 并列）：榜里的「我的名次」属于上一个角色，带过去会写错名字。
- **入口挂现成的装饰图**：底部功能栏十格已排满，排行榜用的是小地图本来就有的 `ui/minimap/ranking-list`；`bindPointerAction` 绑上去即可，不新增素材。
- **`padStart` 用不了**（客户端 tsconfig 的 lib 没到 ES2017）：名次补零手写 `rank < 10 ? "0" + rank : String(rank)` 这类判断。
- 阈值/时长这类数字**别散在组件里**：`row.topRankThreshold`、`summary.freshMs` 放 `configs/layout/dialogs.ts`（`audit-config-leak` 会把裸比较打回）。

## 五之四、事件驱动式引导（#402，后续成就 / 图鉴 / 任务提示都复用这套）

新手引导（`configs/guide.ts` 六步 + `ui/utils/guide/guide-progress.ts` 纯函数 + `ui/core/GuideStore.ts` + `ui/components/GuideOverlay.ts`）
定型了几条与「引导」本身无关、但凡是**引导类 UI** 都适用的做法：

- **推进靠事件，但也留「下一步」这条显式出口**：六个触发 `move`/`kill`/`pickup`/`openBag`/`openSkill`/`openChat`（`GUIDE_EVENT`），
  **只有当前步的 `trigger` 命中才前进**，别的事件一律不越级 —— 否则「先点背包」会把「走路 / 打怪 / 拾取」三步一起吃掉，
  玩家一句话没看就通关了。代价是每步都得有可观测触发点，所以步骤表是**有限触发集合**的配置，加步不改代码、加新触发方式才改代码。
  **只留事件一条路是错的**（#402 初版）：不愿意动手的玩家第一步就被拦住，唯一出口只剩「跳过引导」= 逼他放弃整段引导。
  所以气泡上并排「跳过引导」+「下一步」（最后一步文案变「完成」），点按钮走 `nextGuide`（**不校验 trigger**，与事件推进共用
  `GuideStore.apply` 这一条落账路径）；`GuideStore.next()` 之外的入口一律不加 —— 两条路各写一份推进逻辑必然会漂。
- **移动按实际位移判**：`Game.update` 里 `Vec3.distance(当前, 上一帧)` 累计到 `tuning.moveDistance(260)` 才算一次。
  摇杆 / 方向键 / 点地面走都是「我在移动」的同一件事，别去监听某一个输入源。
- **高亮用语义位，不写坐标**：`GUIDE_SPOT`（`joystick` / `nav:bag` / `nav:skill` / `nav:chat` / `shortcut`）由组合根注册的
  `spotProvider` 换成真实节点。HUD 是贴边重排的，写死坐标换宽高比就偏；**取不到节点要退化成「只显示气泡」**，
  不能让整层不显示（少个高亮是小事，引导消失是事故）。
- **遮罩不拦点击、不锁移动**，只有气泡上的「跳过 / 下一步」两个按钮是按钮（单测直接断言 `!/blockClickThrough|addComponent\(Button\)/`）。
  引导卡住比「玩家没看完」严重得多。
- **气泡底部是「一排按钮 + 左侧进度」**：两个中号按钮（123×36）右对齐、间距 `layout.buttonGap`，进度文字在左下角；
  加了按钮就要同步抬 `bubbleHeight`（190 → 210），并按「正文折两行也不压按钮行、进度右缘不碰按钮左缘」写守点
  （换算全在 `test-guide.cjs` 的排版区，别再手算）。
- **遮罩用四块矩形拼，不用 `Mask` 也不贴图**：洞的矩形取目标 `getBoundingBoxToWorld()` 的**两个对角点**分别
  `convertToNodeSpaceAR` 再算宽高 —— 父层带缩放时「中心 + 世界宽高」算出来会偏，而 HUD 正是带缩放的。
- **气泡贴边夹取**：洞在上半屏就放下面，反之放上面，再按 `screenMargin` 与自身尺寸四向夹，保证不出屏。
- **状态落盘走标准路径**：`GuideStore.apply` → `role.guide = next` → `StorageManager.updateOnlineRole(role)`。
  属性重算 / UI 刷新 / `RoleSync` 防抖都归它；**不开「只写本地」的旁路**，否则与服务端漂移。
- **`skipped` 是显式选择**：跳过落存档后不再弹也不再自动开始；「已跳过」与「走完了」是两条路，飘字必须分开。
- 老号判据是**「存档里有没有 `guide` 字段」**（`normalizeGuideProgress(undefined)` → 已完成），不是等级也不是建号时间。
- 组件里的节点名 / 颜色 / 阈值全部进 `configs/guide.ts`（`audit-config-leak` 会把它们打回，本刀被拦了 21 处）。



1. **改接口相关** → 先改服务端，`cd server && npm run gen:api`，再改调用点（签名不兼容会**编译报错**）。
2. **新增脚本 / 资源** → **必须补 `.meta`**（uuid 由路径派生即可，`importer` 用 `typescript`、`ver` 照抄同目录既有文件），否则 Cocos 不导入、运行时报找不到模块。生成物由生成器自动补。
3. **改完 `client/assets/` 下任何文件** → `grep` 核对磁盘 + **sleep 20 秒后复检指纹**（本机编辑器会周期性回写覆盖外部修改）。
4. **批量转换只用 `Array.from` / `forEach`**：打包用 babel loose 模式，`[...迭代器]` 会被编译成 `[].concat()`，**结果是恒空数组**。

## 五之五、成就面板：进度由服务端算，客户端只画（#401）

成就（`configs/achievement.ts` + `ui/core/AchievementStore.ts` + `ui/components/dialogs/AchievementDialog.ts`）
与排行榜同一取向（HTTP 拉，不开帧），但多一条更容易踩的纪律：

- **进度与达成判定一律来自服务端**：服务端给的是**已经钳到门槛**的 `progress` / `target` 与 `achieved`。
  客户端**不要再算一遍** —— 累计型的进度来自事件记账、状态型是查询时按「等级 / 战力 / 背包持有量」现算的，
  本地复算必然与服务端漂移（最典型：「背包里刚好有 20 张兽皮」）。面板只负责画。
- **切页签就 `reload`，不做「有数据就不拉」**：状态型的进度取决于角色当前状态，缓存一份十秒前的只会显示旧进度。
- **领取成功用返回值覆盖整份快照**（服务端返回的就是最新全量），不在本地拼装；**失败只清 `busyId`、保留旧数据** ——
  背包满（20012）时玩家清完格子直接再点一次，界面不该因为一次失败变成空列表。
- **业务码从 `ApiError.code` 取**，其余走通用失败文案。**背包满不再是失败**（#429 起服务端把整份奖励转成邮件）：
  `claim` 返回 `mailId` 非空就飘「奖励已发至邮箱」—— 玩家不会再停在「先清出格子」的死路上。
- **`busyId` 防连点**：`claim` 里先判 `if (this.state.busyId) return`，再置忙。
- **隐藏成就未达成时不剧透**：描述换成一句静态提示（`texts.hiddenHint`），条件只在达成后才可见。
- **按钮三态各走各的底色**（可领 / 已领 / 未达成），且**只有「可领且不在领取中」才绑点击** ——
  已领与未达成都不该有响应，比点了弹一句「不能领」干净。
- **入口用现成素材**：小地图左侧竖排第二颗 `ui/minimap/achievement` 美术稿本来就有，之前是纯占位。
- `Game.onDestroy` 里 `AchievementStore.clear()`（成就墙是「这个角色」的，不能带给下一个角色）。
- **规模 24 条**（battle 10 / growth 8 / explore 6，含 3 条隐藏，#428）：条数由库里的 `achievements` 表决定
  （管理端「成就配置」增删改；#1520 起没有出厂快照，空库要从管理端导入配置才有行）。条数断言原在
  `e2e-achievement.cjs` 一处（按快照行数算，套件已随 #1529 删除），新增成就**不必改客户端一行**。

## 五之六、消息中心：一颗图标装两件事（#429）

小地图左侧的 `mail` 图标不再单指公告，而是**消息中心**：邮件面板里带公告入口
（`MailDialog` 的 `onOpenAnnouncement` 回调）。理由是竖排每加一颗图标都要挪整列，
而「邮件 + 公告」本来就同属「消息」。

- **红点口径 `unread + unclaimed`**：面板每渲染一次就把合计回吐给 `SmallMap`
  （`onUnreadChange?.(box.unread + box.unclaimed)`），红点 = 邮件未读 + 未领附件 + 未读公告，任一 > 0 就亮。
  配置里叫 `mailEntry` / `entryDot`（原 `announcementEntry` / `announcementDot`）—— 名字跟着语义走。
- **单列列表，不做左右两栏**：一屏能看全，每行「标题 / 附件摘要 / 领取 / 删除」一条线走到底。
  附件摘要用快照物品表 `items.get(goodId)?.label`，不硬编码名字。
- **删除按钮的可点条件写进渲染**（`row.claimed || hasNoAttachment(row)`）：附件没领就不能删，
  点了只飘一句 `removeUnclaimed`（服务端还有 50143 兜一层，但客户端不该让玩家点到才被拒）。
- **`MailStore` 的 `busyId: "*"`** 让「一键领取」与「单封领取」互斥 —— 同一封邮件被两条路径同时发奖
  是完全可避免的；单封领取用邮件 id 占位，判据只有 `if (this.state.busyId) return`。
- **领取结果用返回值覆盖整份 `MailBox`**（`toBox(result)`），失败只清 `busyId`；
  `claimAll` 返回 `claimedCount` + `stoppedByBag`，飘字据此分「全部领完 / 背包满停下」两句。
- **最终口径（2026-12-16 重做，提交 `aee3233f`）**：标题、页签顺序与文案、抬头键、行内按钮、空态、翻页条与 4 行两态骨架全部烘进 `MailDialog.prefab`；`configs/mail.ts` 只剩数据插值字段与 `kind` 映射，`MailDialog.ts` 不再写静态文字 / 几何。下面是 #429 时期按「configs 唯一真相」写的历史说明，只保留玩法语义（筛选 / 红点 / 缓存），**文案与几何那几句已作废**。

### 五之六·补：频道页签只筛不请求（#436）

面板顶部多了一行五个页签（`mailChannels`：全部 / 系统 / 奖励 / 社交 / 战斗），
**页签是纯本地筛选，不是请求参数**：

- `MailStore.visible(state)` 是唯一筛选口（`all` 原样返回，其余 `filter(mail => mail.channel === ...)`），
  面板里取行用它、**不要**直接用 `box.mails`；
- **切页签不发请求**（`setChannel` 只改本地 state + emit，同值直接 return 不重绘）：
  服务端一次给全量 + 四栏角标，切页签若重拉就会闪加载态、还会出现「切回全部要重拉」；
- **红点与顶部小结永远按全量**（`unread + unclaimed`），角标画在页签右上角（`>9` 显示 `9+`）；
- **一键领取跟着页签走**：`MailStore.claimAll()` 把当前频道带给 `GameMailApi.claimAll({ channel })`，
  「全部」页签才是不带参数；可点判据也换成当前栏的 `unclaimedIn(channel)`（别拿全量数字点亮它）；
- **两种空态分开写**：整箱为空 `emptyList`，这一栏为空 `emptyChannel`（后者切到「全部」还有别的邮件）；
- 页签几何与数量现在都在 `MailDialog.prefab` 的 `TabsAnchor`（`TabStrip.keys` 烘死顺序）；
  加第六个页签要重烘 prefab，不再改 `mailChannels` / `mailDialogLayout.tabs`。

### 五之六·补二：分页 + 行池，治开窗卡顿（#2214）

消息中心**不再按全量邮件逐封 `createRow`**（一封约 8 节点，邮件一多开窗卡很久）。
改用背包 / 商城那套「静态一次 + 运行时只填数据 + 缓存复用」：

- **分页**：每页 4 行，翻页条五件与 4 行行池**全部烘进 `MailDialog.prefab`**；`renderPage` 里
  `pageCount = max(1, ceil(visible.length / size))`，`page` 夹进 `[0, pageCount-1]`，运行时只写页码数字；
- **行池复用**：`ensureRowPool` 见 prefab 行已在位就直接返回；翻页 / 切频道只 `fillRow` 写动态数据 + 切两态 `active`，
  **不 `createRow` / 不 `clearChildren` / 不 `Graphics` 重绘**。这两态底板与字色都是 prefab 里的实体节点；
- **事件只绑一次、防串页**：行 / 领取 / 删除的事件按行上现取的 `__mailRow` / `__mailBusy` / `__removable` 取当前邮件，
  不带旧邮件 id 闭包；
- **关闭缓存复用**：`close()` 只 `dialog.active = false` + 退订 + 收删除确认框，**不 destroy**；
  `open()` 见节点仍 `isValid` 就走复用分支（重挂 UI 层 + 重订阅 + 重拉 + 刷数据）。

**样板意义**：`MailDialog` 是 #静态文字烘进 prefab 的参考实现——生成器 `gen-mail-static-text.cjs` 是唯一来源，
`test-mail-static-text.cjs` 读 prefab 反证固定文案在位，`test-mail-pagination.cjs` 只守分页 / 行池 / 事件 / 缓存逻辑。
旧版「DYNAMIC_CONTENT 豁免、翻页条与行池运行时建」的说法已作废，不要照着改回去。

## 五之七、音效：唯一可覆写的资源路径（#683 / #685）

运营在管理端「音效配置」里改 12 项（登录背景音 / 按钮点击 / 战士普攻 / 男女角色死亡 / 移动脚步 / 掉落 /
穿戴 / 金钱变化 / 背包整理 / 升级 / 传送），客户端按 **key** 播，值是服务端下发的。
实现只有 `ui/core/SoundManager.ts` 一处。

**判据（改这块之前先读这六条）**

- **`file_path` 是唯一允许服务端覆写的资源路径**。`configs/game-config` 开头的「资源路径一律不覆写」
  对音效是显式例外，理由：图集/帧动画按 id 拼（换美术必须重打包），音效文件是运营挑的。
  除它以外这一段没有任何路径字段 —— 别顺手把「播放延迟」「淡入时长」也塞进来当可配项。
- **客户端没有本地兜底值**。`audioConfigOf(key)` 返回 null 就不播：表里没这个 key / `enabled = false` /
  `filePath` 为空，三种情况都由它统一判，调用点不用各判一遍，也不要写 `?? 默认音量`。
- **登录场景走公开接口**：配置快照要玩家令牌，而登录场景没有令牌 —— 那正是背景音要响的时候。
  `SoundManager.ensureConfig()` 在表为空时拉 `GET /game-config/audio`（`@Public()`，与公告同口径），
  落库走同一个 `applyAudioRows`；进游戏后表已被快照填好，这个函数一次都不会发请求。
  **只试一次**（`configTried`）：点击音是全站高频路径，不设闸门时服务端一挂、玩家每点一下就是一次请求。
- **响在「服务端确认之后」**：`equip_wear` 在 `runBagOp` 返回非 null 之后、`level_up` 在服务端给的
  `leveledUp = true` 分支里、`item_drop` 的拾取那一声在 `picked` 帧 ok 之后（发 `pick` 帧只是请求，
  背包满 / 被拒都拿不到）、`bag_resort` 的搬格那一声在 `move` 请求成功之后（失败分支先把界面还原了）。
  提前播会把「点了但被拒」演成「成功」—— 这是这类表现层最容易犯的错。
- **传送音不在点击瞬间响（#685）**：`changeOnMap` 之后还隔着 Loading 场景的资源加载，现在响等于
  「点了传送就有声音」。做法是 `StorageManager.markTeleportArrival()` 留一个带 60 秒有效期的标记，
  `Game.start` 在 `roleDisplay.init()` 之后 `consumeTeleportArrival()` 取走并播 ——
  那时人已经站在新地图上了。**登录 / 选角进图没有标记，所以不会误响**。
- **移动脚步音跟着「移动状态」走，不跟输入事件走（#685，口径用户定）**：点地面走一步 = 播一声，
  长按持续移动 = 循环，停下即停。实现在 `Game.tickMoveSound`（每帧）：判
  `isManualMoving() || isAutoMoving()`（鼠标 / 键盘 / 摇杆 / 挂机走位都是同一种「我在移动」），
  状态翻真 → `playMove()` 单次播一声；持续超过 `MOVE_LOOP_AFTER_MS`（450ms，脚步音本体长度之后）
  → `startLoop("move")` 接循环；翻假 → `stopLoop()`（起步那一声不掐，让它自然播完）。
  两个坑：① 起步那一声**必须强制单次**（`playMove`，不走 `play()`）—— 运营把这项的「循环」
  开关打开时 `play()` 会把它路由到背景音那一路，顶掉登录曲且永远停不下来；循环路是独立的
  `loop` AudioSource（与 `music` 分开：起停节奏完全不同），**永远循环、由调用方起停**，
  不听配置的 `loop` 字段。② `onDestroy` 必须 `stopLoop()`（循环挂在常驻节点上，不随场景销毁）。
- **点击音只有一个入口 `SoundManager.bindClick(node)`**：有 `Button` 组件的监听
  `Button.EventType.CLICK`（引擎只在真点中并松开时 emit，置灰 / 拖出去不响），
  没有的退化成 `TOUCH_END`（项目里大量手写按钮就是一个节点 + TOUCH_END）。
  `WeakSet` 防重复，所以创建器挂一次、构造里再挂一次也不会响两声。

**按钮为什么这样铺（#685）**

- `UiHelper.createButton` / `createToggle` 里自动挂 → 覆盖登录、选角、弹窗按钮、底部面板、
  页签、列表行内小按钮（`createSmallButtion` / `createMiddleButton` / `createTexturedButton` 全走它）。
- 手写按钮各自贴一行：`GameUiHelper` 的战魂 / 称号 / 军衔卡与外显勾选、`BottomNavButton`、
  `AutoFightButton`、`QuestTracker`、`AchievementDialog` 的领取格、`MailDialog` 五处、`FashionDialog`
  的时装卡、`ReportDialog` 分类、`AnnouncementBoardDialog` 条目、`Login` 的区服选择、`tab-kit` 页签。
- **刻意不响的三类**（不是漏）：技能快捷栏（战斗中高频连点，会盖住战斗音效）、
  世界侧对象（NPC / 传送点 / 掉落物，那是场景交互）、拖拽与摇杆（一次拖拽以 TOUCH_END 收尾）。
- 同一个 key 的高频场景带节流：`play(key, minGapMs)`，按钮 60ms、自动拾取 80ms。
  节流判定放在 `await` **之前**，否则同时进来的两次都能通过。

**实现要点（踩过的坑）**

- **必须常驻节点**：场景切换会把节点全销毁，音效要跨场景响 → 首次 `init()` 建根节点 +
  `director.addPersistRootNode(node)`。节点名 `sound_manager` 已进 `config-leak-allowlist`（引擎侧身份）。
- **三路 AudioSource**：循环音（`music`，一次只播一首、切场景才停）、移动脚步循环（`loop`，
  每步都可能起停）、一次性音（`sfx`，`playOneShot` 可叠加）。只有一路时，
  背景音写在 `clip` 上，任何一次 `play()` 都会把它顶掉。
- **音量走 `playOneShot(clip, volumeScale)`**（最终 = `source.volume × volumeScale`），
  `source.volume` 固定 1：否则调一个音效会连带影响同时响的另一个。
- **同一首循环音不重来**（`musicKey`）：重复点登录按钮不该让背景音从头开始。
  `stopMusic()` 在 `SceneManager.loadScene`（全项目唯一的场景切换入口）里调一次，同时清 `clip` 引用
  （常驻节点不回收，不清就等于让 6 MB 曲子常驻内存）。
- **加载失败静默**：资源包里没文件、服务端没下发、浏览器策略拦声音 —— 只 `console.warn`，不弹提示。
  音效缺一个不该打断玩家；排查手段是管理端的「试听」。
- **客户端 tsconfig 的 lib 不到 ES2018** → `Promise.finally` 编译不过（TS2550），收尾用 `.then()`。
- **新音效 = 三处一起改**：服务端 `AUDIO_KEYS` / `AUDIO_DEFAULTS` 登记 + 客户端写调用点 + 管理端不用动
  （tab 与文案都随接口下发）。只加常量不写调用点 = 一个永远不响的开关。
- **文件名与 key 同名**（#685 用户授权改名后统一）：`audio/ui-click.wav` ↔ `ui_click`。
  不是校验规则（运营可换任何合规文件名），纯粹为了对齐 —— 翻资源目录时一眼看出对应哪个配置项。
  **改文件连同 `.meta` 一起改**（uuid 在 meta 上，改对了 prefab / resources.load 都不受影响）。
- **改出厂值（改名 / 换文件 / 调默认音量）要能落到老库上**，两件事都得做，缺一项就是「代码改了、
  线上没变」：
  1. **同步出厂行**：`INSERT OR IGNORE` 只在「没有这行」时插入，已有行一个字段都不动 →
     改了 `AUDIO_DEFAULTS.filePath` 之后，老库里还指着 `audio/login-bg.wav`，而资源已经叫
     `login_bgm.wav` → 一进游戏全都没声音，且看不出原因（服务端不查文件存在性）。
     `AudioSettingService.onModuleInit` 对 `updated_at = 0` 的行调 `rebaseOnPreset`（跟随出厂值）；
     **`updated_at > 0` 的行一个字都不动** —— 那是运营的决定；
  2. **清孤儿**：`login_click` → `ui_click` 之后旧行不会自己消失，会变成管理端一项
     「客户端不认的 key」（点了没声音也没报错）→ `deleteOrphans(AUDIO_KEYS)`。
     安全前提是**行只来自 seed**（没有新建接口），清单外的 key 只可能是我们改名或下线。
  验证方式（e2e 覆盖不到：它用新库，onModuleInit 只跑一次）：`cp data/olua.db /tmp/x.db` →
  把几行改回旧值（`updated_at = 0`）→ `DB_PATH=/tmp/x.db PORT=3199 REALTIME_EMBEDDED=false node dist/main.js`
  → 看启动日志「有 N 行出厂值变了」+ 公开接口返回的是新路径。

## 五之八、配置从哪来：快照只拉一次，人眼调参类每次进图拉（#513 / #523 / #739）

`ConfigLoader.loadGameConfig()` 一次并行拉四路，**落库都走 `configs/apply-snapshot`**：

| 路 | 时机 | 数据 |
|---|---|---|
| `snapshot` | **进程内只拉一次**（`snapshotLoaded` 守卫） | 十几张表的结构性配置（称号 / 装备 / 怪物 / 商城分类与上架商品 / 掉落…） |
| `equipAlign` | 每次进图 | 装备外观对齐几何 |
| `equipInAlign` | 每次进图 + **每次开角色信息弹窗再拉一次**（`refreshInAlign`） | 内观几何 |
| `equipmentAppearance` | 每次进图 | 边框 / 详情背景的映射与显示效果（`applyAppearanceSection` 一次落两份） |

**判据**：验收动作是不是「保存 → 退回选角再进图 → 看效果」。是，就必须每次进图拉。
「退回选角再进图」只是**场景重载**，JS 上下文不重来 —— 快照那条路永远给旧值，
症状与「管理端保存没生效 / 两端口径不一致」一模一样（#739 就是这么被误判的，查了一整轮公式才发现是缓存）。

- 快照是**硬依赖**：`ok === false` 就停在 Loading 并给文案 + 重试，**不许按空表进游戏**（#604）。
- 后三路失败**只 `console.warn`**、沿用快照值：缺行本来就是「还没调过」的语义，不该挡进游戏；但绝不静默
  （一个 404 会被当成「保存没生效」，日志里必须留证据）。
- 并发去重：同一次进图的重复调用共享同一个 Promise。
- 新增一路的动作见 skill `olua-server` 的「人眼调参类数据不进快照」。

**进图那一帧不能有空窗**（2026-12-15 黑屏 A 方案）：地图 TMX 只走 `PreloadManager.loadMapAsset(mapId)` 一个加载口 —— 缓存已载资源 + 首加载期间 Promise 去重；`GameMap` 构造器命中 `cachedMapAsset()` 就**同步** `applyMapAsset()`，未命中才等那一份 Promise（带 `isValid` 闸，场景切走后不挂图）。`Game.start` 先起 `preloadGame()`、接着立刻 `new GameMap()`、`await preloading` 放在建图之后 —— 地图一到就铺，不等后面几十个帧动画目录；`GameMap` 里不许再有 `loadResourceAsync` / `mapSrcOf` 的第二份加载。守点 `client/tools/test-map-preload-handoff.cjs`。`cc.TiledMap.initWithXML(): Map not found` 在纯 `<imagelayer>` 地图上恒为噪音（无 tileset），不是地图丢了。

**地图上的对象只从快照 `maps` 段来**（TMX 里早就没有对象组了，#672）：NPC、刷怪区、传送点都是
「管理端点放 → `MapService.configs()` 下发 → `applyMapRows` 落运行时表 → `MapObjectSpawner` 建节点 →
`PreloadManager` 预载」。**新增一类地图对象就是这四步**，缺一步的表现都是「后台配了、游戏里看不见」
（#1502 传送点就是这么接的：服务端把模板外观摊平进行数组，客户端不查模板表）。
**点位节点的几何只有一套**：NPC 与传送点都是「100×170 flexCol 容器（锚点 0.5/0，底边 = 快照 x/y）
+ 名字条 100×20 + 精灵区 100×150，`posX/posY` 相对精灵区中心」；**挡位也只有一份**（#1545）：
`POINT_COLLIDER_SIZE/OFFSET`（100×60 贴脚底）+ `AutoBattle.registerStaticObstacle`（寻路烙格），NPC 与门都走这一套。
改一边必须同步另一边与 `admin/components/SpriteAlignWorkbench`（工作台按这份几何画骨架）。
**点击交互也只有一份**（#1552）：NPC 是 `TOUCH_END → interactNpc`（对话），门是 `TOUCH_END → interactTeleport`；
两者都 `markWorldInteractive`（按住不走路、点它不清攻击目标）、都在 `POINT_INTERACT_RADIUS`（120）内直接触发，
没走近就 `requestMoveToNear` 走过去。门「用一下」的行为在 `ui/utils/map/teleportAction.ts` 的 `useTeleport`，
**世界里点门与弹窗点白点共用这一份** —— 别在任何一侧再写一份走近判定（写了两边迟早漂成「弹窗能走、世界不能」）。

**小地图弹窗上的门 = 白点 + 绿字**（#1541：NPC 是朱红字，门是绿字，一眼分得清）：`MapPreviewDialog.buildMarkers`
扫 `config.teleports`，白点坐标同时存进 `teleportMarks`（画出来的与点得中的是同一份）。点中白点
（12 屏幕像素、随 zoom 折算，纯函数 `ui/utils/map/teleportHit.ts`）= 用这扇门，走的是与世界里点门同一个
`useTeleport`：走近（120 世界像素）直接换图，走远先 `requestMoveToNear` 过去再换。换图落点用放置行 `toX/toY`：
`changeOnMap(mapId, landing)` 记「待落点」（放行后才记、进图取走即清），`GameMap` 有落点用落点、
没有才回复活点 —— **位置只有客户端这一处写**，别在服务端或第二个客户端入口再写一份。

## 五之九、弹窗的开关语义：一律「再点即关」（#738）

同一类弹窗，有的点一次开一个、有的点一次开一个**再叠一个** —— 后者就是没做开关。范式（背包 / 商城 / 技能 / 快捷键全都这么写）：

```ts
private dialog: Node | null = null;

open() {
  // 已开且还活着 → 这次点击的语义是「关」
  if (this.dialog && isValid(this.dialog) && this.dialog.active) { this.close(); return; }
  // 被关闭按钮 / 切场景销毁过的残留引用，在这里清掉再照常开
  if (this.dialog && !isValid(this.dialog)) this.dialog = null;
  ...建节点...
  this.dialog = dialog;
}

close() {
  this.shortcutKeySettingDialog.close();   // 子弹窗：不收就是「关了大窗、子弹窗还浮在上面」
  HoverTipManager.hide();                  // 悬停提示挂在别的层，父节点销毁带不走
  if (this.dialog && isValid(this.dialog)) this.dialog.destroy();
  this.dialog = null;                      // ← 必须置空：isValid 默认不查「待销毁」，销毁是延迟的
}
```

- **判据是「引用 + `isValid` + `active`」三件套**（与 `AchievementDialog` / `BagDialog` 同款）。`isValid(node)` 默认**不检查
  「待销毁」**，而 `destroy()` 是延迟到帧末生效的 —— 所以 `close()` 里一定要把引用置空，否则下一次点击会拿到一个即将死掉的节点。
- **引导 / 埋点事件要放在开关判据之后**：点按钮把弹窗关掉不算「学会」，否则统计里每次关窗都是一次学习。
- 子节点（子弹窗、悬停提示）由 `close()` 统一收，**不要指望父节点销毁会连带**（悬停提示挂在别的层）。
- 结构断言（`test-skill-dialog.cjs` 那种）只能守「持有引用 / 有这么一条判据 / close 收了三样」，
  **观感（点一下开、再点一下关）靠人眼**。

## 五之十、走 / 跑步长与速度：管理端配，客户端只做换算（#1564）

- 四个键住在 `runtime_params.auto_battle`：`walkStepLength` / `runStepLength`（像素/步）、
  `walkSpeed` / `runSpeed`（像素/秒），随快照覆写进 `configs/autoBattle`。**不要**再把速度写回
  `configs/role.ts` 常量（旧的 `ROLE_WALK_SPEED = 2` / `ROLE_RUN_SPEED = 4` 已退役；`role.ts` 只剩
  `PHYSICS_PTM_RATIO`）。
- 刚体速度单位是「米/秒」：`RoleDisplay.updateWorldPosition` 里 `像素/秒 ÷ PHYSICS_PTM_RATIO(32)`
  再交给 `RigidBody2D`；出厂 64 / 128 与旧常量等价，改 PTM 会让所有移动整体缩放。
- 鼠标步进制（`RolePointerInput.startStep`）按**当前这一步**是走还是跑取步长；步长只管「一步多远」，
  一步的耗时由对应速度决定。
- 自动寻路的到步阈值是「一帧步长」= 该档速度 ÷ 60（#1564 修正：旧代码拿物理单位当像素比）。
- 速度是「走 / 跑」两档口径：鼠标、键盘、摇杆、自动寻路共用；**别为某个输入源单开一套速度**。

## 五之十 A、UI 静态件只在 prefab（#1810 / #2178 用户硬规则）

这条优先于下面所有「怎么拼 UI」的历史做法。**TS 只允许逻辑，不允许改 UI。**

- **绝对禁令**：`client/assets/**/*.ts` 里不出现任何改变 UI 定义的代码 —— `setContentSize` / `setPosition` / `setScale` / `setAnchor` / `.color =` / `.fontSize =` / `.lineHeight =` / `.opacity =`（状态压暗也算）/ `fillColor` / `Graphics.roundRect|rect|circle` / `new Node` / `addComponent(UITransform|Graphics|Sprite|Label|Button|Layout|Mask)` / `instantiate` 非 prefab 模板的 UI 节点。改样式一律改 prefab 或生成器。
- **TS 只做四件事**：写**动态**文本（带数据插值的 `label.string` / `setText`）、切状态（`node.active` / 组件的 `setSelected`、`setInteractable` 这类数据接口）、播动画/换帧、绑事件（`onTap` / `bindPointerAction`）。调用组件接口时传的是**业务数据**，不是几何/颜色。
- 固定存在的 `getText("label_*")` / `texts.xxx` 写入同样违规：它不是「数据」，是 prefab 应该烘死的界面文字。判据见「五之十 C」。
- **白名单作废**：`LIB_DRAWERS` / `repaint()` 里按 `@property` 画自己同样属于「TS 改 UI」，按 #2293 用户强制口径零豁免。圆角底板、描边、圆点、图标、进度填充等必须烘成 prefab 静态件（或由 prefab 静态图片 + 数据着色实现），组件不持有 Graphics 绘制指令。历史白名单段落全部作废，不得再引用。
- **素材适配也烘进 prefab**：帧图与原图尺寸不一致时用 `Sprite._sizeMode = SCALE_TO_FIT(3)`（或 prefab 内固定 scale），**不许**在动画回调里 `node.setScale(...)`。本机已踩过：战魂立绘曾靠 TS 等比缩放，现在改为 `addSpriteSlot({ sizeMode: 3 })`。
- **状态样式靠 prefab 多套节点 + active 切换**，不是靠 TS 改 Label.color / UIOpacity。选中 / 已获得 / 未获得三态各烘一份，运行时只切 `active`。
- **跨 prefab 拿组件**：宿主 `@property({type: Node}) xxxNode` + getter `get xxx() { return xxxNode.getComponent(Xxx) }`；`@property({type: 组件类})` 指不到实例内部组件。
- **进度条**：做一枚 `lib/RatioBar.prefab`（烘 Graphics + 组件），外部实例只 override 几何/颜色，代码只调 `setRatio`。不要运行时 `setContentSize` 收窄填充条。
- **生成器是唯一来源**：`gen-role-info-prefab.cjs` / `gen-growth-dialog-prefabs.cjs` 等重生成会换嵌套实例 fileId（大 diff 是既有现象，不是回归）；手写 prefab 的（如 `RoleInfoBar.prefab`）用 lib 实例追加，结构由单测锁定。
- **守点**：`audit-ui-prefab-only.cjs` 的 ratchet 只作历史回潮信号，**不构成合规证据**。按 #2293 口径，全量扫描所有客户端 TS 的样式 API 命中，目标为零；任何白名单文件、ratchet 基线、动态判据都不再是豁免理由。

## 五之十 B、prefab「打开即所见即所得」：固定内容必须烘进去（#2179）

用户判据不是「运行时能显示」，而是**单独打开 prefab 能看到什么**。以下症状一律算缺陷：
列表容器是空的、中间内容区是空的、只有外壳和几个槽位、文案全靠 TS 填、徽记/卡片靠 `makeXxx()` 运行时 new 出来。
这与 `editor_preview` 不同 —— 不是再画一份示意，而是**把运行时真正的静态件放进 prefab**。

- **固定档位 / 固定枚举**（贵族 6 档、页签、状态三态、入口矩阵）必须**全量烘进 prefab**，附一份示例数据；
  运行时只写 `Label.string` 与切 `active`。真·变长列表才允许「一枚样板行 + 运行时实例化」，而且样板行也要在 prefab 里看得见。
- **两态样式要烘两套节点**（如 `noble_tier_plate_N` / `noble_tier_plate_selected_N`），运行时只切 `active`；
  严禁 `Label.color` / `UIOpacity` / `setContentSize` 在 TS 里算状态。
- **事件只绑一次**：开窗时给静态行绑 `TOUCH_END`，用 `WeakSet<Node>` 去重；`refresh()` 里绝不 `clearChildren(container)` 再重建。
- **真·变长列表的静态首屏**：运行时按数据重建的列表允许 `clearChildren` 后重建，但 prefab 里必须留一枚可见样例（`*_static_*`）；如果容器运行时**不清空**（商城卡片/页签、区服行、仓库格、自动回收/用药、世界地图、角色展示、队伍小结），开窗时调 `utils/node/NodeTree.hideStaticPreview(container)` 把样例 `active=false`，避免样例与真实内容叠两份。样例名字统一含 `_static_`，由 `tools/gen-static-previews.cjs` 烘入、`tools/test-static-previews.cjs` 守点。
- **样板行/固定展示位的文本位不许留空串（#2180）**：打开 prefab 看不到「这一行长什么样」同样是缺陷。
  `name/level/meta/info_*` 这类固定信息位、聊天/榜单/列表的样板行、引导/地图的展示位，prefab 里要烘示例文本，
  运行时照旧 `Label.string` 覆盖。**样例值必须跟运行出口同口径**（`roleLevelText` / 文案模板 / 同族已烘样例）——
  贵族 `noble_tier_value` 曾因运行时写「贵族1级」而 prefab 写「0」被要求统一，先对口径再填。
  批量填充走 `tools/migrate-empty-label-samples.cjs`（映射表 SPECS + 按 `节点._prefab → PrefabInfo → PrefabInstance.propertyOverrides` 链路定位节点名，
  因为嵌套 TextLabel 实例的 `targetInfo.localID` 全都相同，按数组顺序猜会填错）；守点 `tools/test-empty-label-samples.cjs`。
- **删掉运行时装饰件时要斩草除根**：删 prefab 槽位 + `@property` + 契约项 + `makeBadge()` + 布局配置 + 文案 key + 单测断言，
  不能只删节点留一堆死代码（贵族「贵」字框就是这么清的）。

**JSON 级迁移范式**（无生成器或生成器代价大时，样板 `client/tools/migrate-noble-static-preview.cjs`）：
0. 在**既有** prefab 上追加静态首屏用 `tools/lib/prefab-patch.cjs`：它复用 `PrefabBuilder` 的 node/text/glassPanel API，但只给新增节点/组件补 PrefabInfo/CompPrefabInfo 与根 `nestedPrefabInstanceRoots`，不重烘整份 prefab；嵌套实例占位节点下的样例走 `mountChildren`。
1. 幂等入口：目标静态行已在位且旧槽位已无 → 直接退出；
2. 先解析嵌套实例区间（stub → PrefabInfo → PrefabInstance → `propertyOverrides.length × 2`），克隆文本/底板模板；
3. 删旧槽位时收集它的 UITransform / CompPrefabInfo / PrefabInfo，移除父 `children` 与组件字段引用，再统一重映射 `__id__`；
4. 克隆块要重写 `PrefabInstance.fileId`（按名字 + 下标哈希，别用随机数）、`_name` override、`_lpos` / `_contentSize` / 文案 override；
   新占位节点必须同时写进父 `_children` 与**根** PrefabInfo 的 `nestedPrefabInstanceRoots`；纯节点模板的 `PrefabInfo.root` 要改指新节点；
5. 守点必须反证：静态节点名 / 示例文案在位、旧槽位与 `makeXxx` 零命中、运行时无 `clearChildren(container)`；
   再跑 `test-prefab-no-dup-children.cjs` 与 `test-prefab-overrides.cjs` 确认没有 dangling / 重复子节点。

## 五之十 C、静态文案的唯一真相在 prefab / scene（2026-12-16 用户最终口径）

这条是对「五之十 A/B」的收口，优先于下文所有「配置化」历史做法。用户判据：**「如果是静态元素，文字什么的全部放在 prefab 就行了，不要动态写入；除了必须是动态的文字，那就运行时写入。」**

### 1. 什么叫静态 / 动态

| 类别 | 判定 | 唯一真相 | 运行时 |
|---|---|---|---|
| 静态文字 | 界面上固定存在、不随服务端数据或玩家操作变化：窗口标题、页签名与顺序、按钮文字、提示行、空态文案、状态字（领取 / 已领取 / 未达成）、图例、固定键值（是 / 否 / 无） | prefab / scene 的 `TextLabel` / `ToneButton` / `TabItem` 序列化值 | **零写入**；改样式只改 prefab |
| 动态文字 | 带 `{变量}` 插值、或一次性由操作结果产生：未读 N、页码、结果飘字、删除 / 退出确认正文、服务端 message 兜底 | `configs/texts.ts` 的 key + 模板 | 允许 `getText(key, params)` → `label.string` / `createTip` |
| 固定枚举 / 多态 | 档位、页签、已领 / 未领、选中 / 未选中 | prefab 里**各烘一套节点** | 只切 `active` / 调 `setActive`，不改 `Label.color` / `fontSize` / `opacity` |
| 静态几何 / 颜色 | 窗口尺寸、栏位坐标、间距、字号、配色 | prefab / scene 的 `UITransform` / 组件 `@property` | 零 `setContentSize` / `setPosition` / `color=` 等全部样式 API；**无任何白名单或动态判据豁免** |

**关键反例**：把静态中文从 `configs/mail.ts` 挪到 `configs/texts.ts` 仍然是错的——运行时照样覆盖 prefab，编辑器改了不生效，等于两套真相。邮件窗的最终形态是 `MailDialog.prefab` 烘死全部固定文字与 4 行两态行池，`MailDialog.ts` 只写数据（提交 `aee3233f`）。

### 2. `configs/` 与 `texts.ts` 的剩余职责

- `configs/texts.ts`：**只允许**动态模板与一次性提示（含 `{param}` 的模板、飘字、确认正文、网络兜底）。`label_*`、`*_title`、`*_tab`、`skill_detail_field_*`、`noble_dialog_*`、`login_*` 这类常驻标签属于 prefab，不应继续当运行时真相；存量清单见 `docs/38-配置样式可视化违规清单.md`。
- `configs/*.ts`：只放玩法数据、行为 key、服务端快照映射、动态模板。static UI 文案 / 页签顺序 / 档位文字 / 几何 / 颜色不得作为 TS 运行时写入源。
- 生成器（`.cjs`）可以读 `configs` 或从服务端快照抄一份常量来烘 prefab，但这是**生成期快照**：生成后 prefab 是唯一真相，TS 不得再读同一份配置去覆盖节点。旧段落里「configs 是唯一真相、组件读它 set 到节点」的说法一律作废。

### 3. 弹窗壳：不要再传 title / size

- 标准弹窗用 `createStaticDialogHost(name)` 建零像素空宿主 + 实例化本体 prefab + `mountShellBody(node, host)`。标题、尺寸、眉题、关闭键全在**本体 prefab 内嵌的 `DialogFrame` 实例 override** 里。
- `openFrame(config)` / `GameUiHelper.createDialog(name, title, pos, size)` / `bindNestedShell(config)` 仍会 `setTitle` / `setSize` / `setContentSize`，属于待迁移旧路径；新代码禁止使用，存量按 `docs/38-配置样式可视化违规清单.md` 逐窗迁移。
- 全屏自绘弹窗（确认 / 死亡 / 举报等）没有外壳，标题与按钮文字同样烘进自己的 prefab，不走工厂传参。

### 4. 排查口径

1. 打开 prefab / scene 看：标题、页签、按钮、状态字、空态是否都看得见；容器是否只有空槽。
2. `grep -R 'getText("label_\\|openFrame\\|createDialog(' client/assets/ui` 找运行时写静态文案 / 壳尺寸。
3. 全量扫描 `client/**/*.ts`（含 assets/configs/types/tools）的样式 API；命中即违规，逐项清零。**不再按白名单判定，也不再有动态内容豁免。**`audit-ui-prefab-only.cjs` PASS 仅表示 ratchet 没回潮，不等于合规。
4. 单测只守逻辑，不读 prefab JSON 断言节点 / 坐标 / 文案；本节靠编辑器可视验收 + 文档清单推进。

## 五之十一、弹窗本体 prefab 化（#1490 / #1517 / #1572 / #1578 / #1582 / #1586 / #1593 / #1599 / #1603）

先判断这个弹窗属于**哪种形状**，三种形状的规则不一样：

| 形状 | 例子 | 界面在哪 | 外壳 |
|---|---|---|---|
| **壳内本体**（外壳由 `DialogFrame` 提供） | `MapPreviewDialog` / `RoleInfoDialog` / `WorldMapDialog` / `SettingsDialog` / `MapTeleportDialog` | 本体 prefab 只装内容层，壳不在里面 | 运行时 `createDialog` 建（prefab 里 0 枚） |
| **整块弹窗**（面板自己画，盖全屏） | `ConfirmDialog` / `DeathDialog` / `AnnouncementNoticeDialog` / `ZoneSelectDialog` / `ChannelSelectDialog` / `ReportDialog` | 遮罩 + 面板 + 文案 + 按钮**全在这一份 prefab** | 不用外壳 |
| **自绘浮层**（面板自己画，但不盖全屏、位置随锚点） | `HoverTipDialog` | 面板 + 内容全在 prefab，根挂 `VectorPlate` + `Layout` | 不用外壳 |

**#1689 起 `editor_preview` 三种形状都不要了**（全仓零命中）—— 打开 prefab 看到的就是运行时那套静态件。

**自绘浮层的根锚点恒为 0.5/0.5**（#1746）：`VectorPlate` 按节点原点为中心画、纵向 `Layout` 的排版框却按锚点算，动锚点 = 底板不动、文字偏半个面板高（左上角状态图标的悬停提示就是这么错的）。要「往上 / 往下长」补 `± 高度/2` 到位置里，内容撑开后按根节点 `SIZE_CHANGED` 用真实高度复摆一次。

壳内本体用的三层分工（**别把壳复制第二份**）：

| 层 | 谁提供 | 说明 |
|---|---|---|
| 外壳（底板 / 标题 / 眉题 / 关闭键 / 拖拽柄） | `DialogFrame.prefab` + `DialogFrame` 组件 | `GameUiHelper.createDialog` 实例化，代码只写文案与尺寸 |
| **本体（该弹窗独有的内容层）** | `<弹窗>.prefab` + `<弹窗>Body` 组件 | 静态件是实体节点，代码只填数据 |

固定范式（先例：#1490 `MapPreviewBody`、#1517 `RoleInfoBody`、#1572 `WorldMapBody`、
#1578 `Confirm/Death/AnnouncementNoticeBody`）：

- 组件：`private static prefab` + `setPrefab/getPrefab`（**场景 start 注入，不走 resources.load**）+
  `@property` 引用 + `isComplete()`（缺一件就退回旧路径，不许半残 prefab 打开后缺件）。
  **改 `@property` 字段名必须同步 prefab 序列化字段**（#2202 回归）：Cocos 反序列化按字段名匹配，
  TS 把 `claimAll` 改成 `claimAllNode` 而 prefab 还是老名 → `isComplete()` 恒 false → 退手拼 →
  手拼节点没有内嵌 DialogFrame → `bindNestedShell()` 抛「本体 prefab 未内嵌 DialogFrame」。
  编辑器预览必现、旧打包不复现（打包早于改动）。守点 `tools/test-dialog-body-props.cjs`
  全仓比对 `*Body.ts` 的 `@property public x:` 与对应 prefab 组件字段；改名前先改 prefab 或用
  `migrate-mailbody-props.cjs` 同款幂等迁移。Getter（`get claimAll()`）不算 `@property`，别写反。
- **注入点是「谁会开这个弹窗」的场景**，不是一律 `Game`：游戏内弹窗挂 `Game.scene`；
  登录页的公告提醒挂 `Login.scene`、选角页的删角色确认框挂 `RoleSelector.scene`
  （`Game` 在这两个场景里根本不在场）。场景里那个 `@property` 没绑也不会崩 —— 退回旧路径。
- **`editor_preview` 已整体退役**（#1689）：全仓 38 份弹窗 prefab 里一块都不许有，`preview_*` /
  `*_foot` 也一并清零。理由：它是给编辑器看的「示意」，与根下的真实静态件是两份东西 —— 改真件时
  预览那份不跟着变，而且运行时还得 `onLoad` 整块隐藏。**打开 prefab 看到的就是运行时那套静态件**，
  静态内容不需要再 mock 第二份。
  守点：`tools/audit-dialog-static.cjs`（`editor_preview` / `preview_*` / `*_foot` 零命中）。
- **标准弹窗统一「本体 prefab 内嵌 DialogFrame」（#1717 → #2202 收口）**：壳只有一份定义
  （`DialogFrame.prefab`），烘在每份本体 prefab 的 root 第一个子节点（底板垫最下），编辑器打开
  prefab 即完整弹窗。运行时 `GameUiHelper.createDialog` 只实例化空宿主 `DialogHost.prefab`
  （无像素），`bindNestedShell()` 把那枚内嵌壳绑成整窗根；**不再有「先建外层壳、再拆外层壳」的
  双壳时序**（那个时序会让快捷键打开时整块壳消失，#2202）。自绘整块弹窗（确认 / 死亡 / 举报 /
  公告提醒 / 物品详情 / 悬停提示等）本来就不走 DialogFrame，保持不动。
  新标准弹窗必须先登记 `client/tools/lib/prefab-shell-assert.cjs` 的 `NESTED_SHELL_PREFABS`，
  再烘壳（生成器用 `addNestedShell()`，存量用 `migrate-leaderboard-shell.cjs` 同款迁移）。
  **#1673 起页脚整体退役**：要提示写进 layout 的说明行（`hint`），别再加回页脚。
- **列表区只留静态视口，滚动框里放一枚行实例**（#1667 → #1689）：`ScrollView.content` 里要么空
  （行 prefab 还没建，登在 `client/tools/lib/prefab-content.cjs` 的 `CONTENT_SAMPLES` 或直接留空），
  要么**恰好一枚**行 prefab 实例 —— 运行时先 `destroyAllChildren` 再按数据重建。放第二枚就是第二份
  复制，改行 prefab 时不跟着变。样板行的 override 只覆盖**行数据 + 来自 configs 的列几何**
  （构造走 `listRowOverrides()` / `baseOverrides()`），配色与内件结构归行 prefab。
  两条硬约束：① 嵌套实例的**占位节点不能挂 children**，动作区（按钮 / 角标）必须作**兄弟节点**
  摆在绝对坐标上（`ListRow` 刻意不含动作区）；② 占位节点在 JSON 里**没有 `_name`**，
  名字只能靠 `_name` override，断言也只能按 override 找 —— 按节点名找永远是空。
- **分组型内容：prefab 里就是运行时那一份，不受「恰好一枚」约束**（#1788，传送弹窗
  `map_teleport_content`）：这类内容天生是「若干分组 × 若干格」，只有一枚行 prefab 摆不出分组观感。
  登记位是 `lib/prefab-content.cjs` 的 `GROUPED_CONTENTS`（`titlePrefix / gridPrefix / cellPrefix /
  types / cellParts`），`groupedContentErrors()` 逐条校验：子节点成对（标题 + 网格）、标题是
  `TextLabel` 实例、网格是 GRID `Layout`、每格 `<cellPrefix><id>` 且两态四件齐全。
  内容由生成器**按 `server/data/config-sync.sql` 现读**（`lib/config-seed.cjs`；分组顺序与标题镜像
  `server/src/common/constants/map-config.ts`），所以「运营加了图」= 重导快照 + 重跑生成器。
  两态（常态 / 锁定态）**各摆一套件、运行时只切 `active`** —— 用 `UIOpacity` 压暗、改 `Label.color`
  或算 `cellSize / buttonY` 都是「代码决定效果」，`audit-dialog-static` 的 `TELEPORT_STYLE_FREE` 拦。
- **prefab 一律拼出来**（#1795 总口径）：除根与纯布局容器，每个节点必须是别的 prefab 的实例，
  守点 `tools/audit-prefab-composition.cjs` + `client/tools/lib/prefab-composition-baseline.json`
  （内联手画数只许降不许升，`--write` 也只下调）。分层与域的登记在 `client/tools/lib/prefab-catalog.cjs`；
  引用只走 `client/tools/lib/lib-parts.cjs`（不拼路径字符串）。细节见 `docs/11-客户端.md` §十四。
  **收尾批补齐四枚基础件**（`gen-lib-extra-prefabs.cjs`）：`RoundPlate` / `Circle` /
  `SpriteSlot` / `SpriteButton`，替掉生成器里现场画的 `b.roundRect` / `b.fillCircle` / 裸
  `cc.Sprite`；`addRoundPlate` / `addCircle` / `addSpriteSlot` / `addSpriteButton` 都收
  `name/x/y/w/h/active/index` 这套公共几何参数。视口（`Mask` + `ScrollView`）按「不产生
  像素」归入布局容器，不算内联（文件头写了待办与重开条件）；`DialogFrame` / `WardrobeFrame`
  的标题 / 眉题 / 关闭键因 `addNestedShell` 按 `Title|cc.Label` 打 override，登记 DRAWN
  **不许实例化**。无生成器的老 prefab 走 `client/tools/migrate-legacy-prefab-instances.cjs`
  就地迁移（保 `__id__` 稳定 + `compact()` 消 null 洞 + `mountedChildren` + nestedRoots 重算），
  单测读展开视图用 `lib/prefab-instance-assert.cjs` 的 `expandInstances(flattenText(...))`。
- **内容件抽成共用 prefab 时的三条硬约束**（#1791 → #1793 → #1795，传送弹窗三件套先例）：
  ① **实例可以当容器，但只能走 `mountedChildren`** —— 占位节点没有 `_children`，把子节点写进
  `_children` 会在展开时被目标 prefab 的子树覆盖掉。子节点用 `b.mountChildren(stub, () => …)` 挂上去：
  引擎 `applyMountedChildren()` 按 `targetInfo.localID` 找宿主再 addChild 回来。**挂到实例内部的节点**
  （如 `ScrollArea` 的 `ScrollAreaContent`）要写**两段** localID：`{ into, rel }`，
  `mountInScrollArea()` 已经包好。挂上去的节点**也要**登记根 `nestedPrefabInstanceRoots` ——
  实测 Cocos 3.8.7 保存含 `mountedChildren` 的 prefab 后就是这个形态，生成器不同构的话
  用户每存一次盘就多一批无意义 diff（`audit-prefab-nesting` 按 1~2 段 + 必须登记校验）。
  ② **实例的名字写在占位节点上**（`b.instance(parent, { name })`），别写 `_name` propertyOverride ——
  编辑器保存时会把这条当非法路径丢掉，连带清空节点名，「运行时按名取」全线失效。
  ③ **跨层 override 是可行的**（3.8.7 实测）：`cc.TargetInfo.localID` 支持多段（宿主 → 实例 → 内部子节点），
  用户在编辑器里给格子实例改 `_contentSize` 时写出的是三段。`appendPrefabInstance` 的 `override.localID`
  收数组；`MapTeleportGrid` 的样板格文案就是这么打进 prefab 内部的。旧结论「宿主改不到嵌套实例内部」
  已作废 —— `audit-text-label.cjs` 里 DialogFrame 的 ALLOW 现在只剩「还没改」这一个理由（#1795 登记为后续批次）。
  `b.toneButton()` 返回 `{ node }`、`b.text()` 返回 id：给组件序列化前先归一成 id。
- **代码用 Graphics 现画的东西（圆 / 线 / 圆角矩形）烘进 prefab 必然消失** → 换成组件载体：
  `FillRect`（矩形 / 全屏遮罩）/ `FillCircle`（圆）/ `RoundRect`（圆角 + 描边；`lineWidth: 0` 只填充、
  填充透明 + `lineWidth > 0` 只描边）/ `VectorPlate`（底板）/ `ToneButton`（按钮）/ `GlassPanel`
  （「先填边框色、再内缩 1px 填主体色」）/ `TabItem`（两态页签 / 分类按钮）。默认值取 `T` token。
- **`createRoundedPanel` / `createGlassPlate` 那一族要用 `GlassPanel`，不能用 `RoundRect`**（#1586）：
  前者是「填边框色 + 内缩 1px 填底」（1px 描边实机不渲染），`RoundRect` 是 fill + stroke —— 换错就丢边框。
  `GlassPanel` 的 `fill` / `border` / `radius` 都是 @property，运行时改完调 `repaint()` 即可换色
  （列表行的「可进入 / 维护中 × 当前 / 非当前」四态就是这么做的）。
- **选中 / 未选中两态的按钮用 `TabItem`**（#1586 举报的类别按钮）：`activeFill / activeText / idleFill /
  idleText / idleBorder / radius / fontSize` 全部序列化，运行时 `setActive(bool)`。它自带 `onTap`
  （同 `ToneButton.onTap`）。守点要断言**两态配色确实不同**（抄成同一份 = 选中态没有视觉反馈）。
  **一整条页签栏不要手摆一串 `TabItem`** —— 用 `TabsAnchor` 静态锚点，见下条。
- **页签条 / 圆点 / 四色按钮：库件三件套（#1681；2026-12-15 用户改定 TabsAnchor 口径）**
  - **弹窗页签一律用 `TabsAnchor` 静态件**：锚点是普通节点（`b.group`），下面直接摆 **N 颗静态页签**
    （N = 该窗真实页签数，每颗是 `b.tabItem()` 生成的普通节点 + `TextLabel` 实例），文案烘进 prefab；
    锚点自身挂 `TabStrip` 组件、`slots` 指这 N 颗。样板是 `ChatBox.prefab` 的 `TabsAnchor`。
    生成器只用 `client/tools/lib/tab-bar-part.cjs` 的 `addTabsAnchor(b,parent,{name,x,y,itemWidth,
    itemHeight,gap,fontSize,texts,dot?})`；四个几何**必须显式传**，缺参 / 非数字直接抛。
    `addTabBar` 是兼容别名，同样走静态锚点。
  - **为什么不再用 `lib/TabBar.prefab` 嵌套实例**：它固定 6 槽、运行时才把多余 4 槽 `active=false`，
    编辑器打开 prefab 就看到 6 个「页签」；而且在宿主 prefab 里删不掉（Cocos 报
    "prefab child of prefabInstance, not allowed to delete"）。用户明确要求「移除，不是隐藏」。
    `lib/TabBar.prefab` 已于 2026-12-15 **全站删除**：原先动态建条的 `LotteryDialog`
    （5 池）/ `LeaderboardDialog`（3 榜）也改成静态锚点，TS 不再 `instantiate` 任何页签。
    后台奖池数量增加时要重新烘 `LotteryDialog.prefab`（`migrate-dynamic-tabs-to-static.cjs`）。
  - **固定页签一律 `bar.bindStatic({active,onSelect})`（2026-12-16 全局静态化第二批）**：业务键烘在 prefab 的
    `TabStrip.keys`（迁移脚本 `client/tools/migrate-static-tab-keys.cjs`，守点 `client/tools/audit-static-tab-keys.cjs`），
    文案 / 顺序 / 摆位只读 prefab。带「·N」角标时用 `TabStrip.bakedText(key)` 取 prefab 原文案再拼数字，
    **不许再读 `configs` 里的静态中文**（`socialTexts.tabs` / `chatTexts.tabs` / `achievementTexts.tabs` /
    `reportTexts.categories` 已删）。`paint(key)` 重画选中态，`setDot(key,text|null)` / `clearDots()` 管角标，
    `itemAt(i)` 按条内顺序取。
  - 只有**真·动态页签**（抽奖奖池名来自服务端、衣柜「全部 N / 已拥有 M」随数据变）才保留
    `bar.setup({keys,texts,...})`；这类 `texts` 是带数据插值的动态内容，不属于静态文案第二真相。
  - 槽位点击由 `TabStrip.wireSlot()` 每人只登记**一次**转发闭包（`__tabStripWired`），
    **绝不 `off(TOUCH_END)`** —— 那会把 `SoundManager.bindClick` 的去重集合搞坏，点击音再也绑不回来。
  - 断言走 `client/tools/lib/tab-bar-assert.cjs` 的 `tabsAnchorErrors(prefab,{name,x,y,itemWidth,
    itemHeight,gap,fontSize,count,texts})`（旧名 `tabBarErrors` 同义）：找锚点 + TabStrip → 核摆位 / 几何 →
    展开文字核逐颗文案与数量 → 再核「没有 TabBar 嵌套实例」。
  - 存量 prefab 的迁移脚本：`client/tools/migrate-tabbar-to-tabsanchor.cjs`（9 份弹窗）、
    `client/tools/migrate-dynamic-tabs-to-static.cjs`（抽奖 / 排行榜两个动态调用方）。均幂等。
  - `lib/Dot.prefab` = 提示圆点（16×16，`Dot.ts` 的 `tone: ember|gold|jade|muted` + 可选数字，
    直径取 `min(width,height)`）。别再往 prefab 里塞裸 `FillCircle` 当红点。
  - 按钮色板（`configs/layout/sizes.ts` 的 `buttonTone`）：六档**暗底彩字**（`primary/normal/gold/danger/
    ghost/disabled`）+ 四档**实底语义色** `solidJade`（绿·确认领取）/ `solidEmber`（红·删除危险）/
    `solidGold`（黄·警示花费）/ `solidStone`（灰·次要取消），实底组 `fillTopRatio` 压到 0.35。
    同一排按钮并排时靠字色区分远看全一个颜色 → 需要「一眼认出语义」就用实底组。
    `ToneButton.onTap` 在 `interactable === false` 时**不触发**回调（禁用态别再用空回调糊）。
  - **静态摆的按钮也是 `lib/ToneButton.prefab` 的实例**（#1689）：生成器用 `b.toneButton(parent, name, opts)`，
    它落的是实例 + 6 条 override（`_name` / `_lpos` / `_contentSize` / `tone` / `fontSize` / `text`）。
    以前这里照着库件现场搭一份「节点 + cc.Button + Graphics + Label」，改库件的圆角 / 边框那些一颗都不跟着变。
    **文案与字号必须收成组件 props**：实例只能 override 组件字段，碰不到内部 `TextLabel` 子件（第二层嵌套），
    所以 `ToneButton.onLoad` 把 `text` / `fontSize` 写到 Label 上。
    宿主 `@property` 一律 `xxxButtonNode: Node` + `get xxxButton(): ToneButton`。
  - **运行时建的按钮走 `ToneButton.create()`，底板只画一次**（#1697）：`createToneButton` / `createBigButton` /
    `createMiddleButton` / `createSmallButtion` 现在都只是转调它（旧的 `createPlateButton` 已删）。三条路径
    ——prefab 实例、`getPrefab()` + instantiate、`create()` 纯代码组装——外观都走 `paintTonePlate()`。
    以前这份「底色 + 亮带 + 四条 1px 边」在组件 / 工厂 / 聊天框各写一遍，改圆角要同时改三处。
    **档位参数是 `ToneKey`（`"ghost"`），不是色板对象**（`buttonTone.ghost`）—— 组件字段就是键，传对象等于两套口径。
    点击音与拦穿透在组件 `start()` 里接线，工厂 / 调用点**别再自己绑**（重复 = 点一次响两声）。
    页签那种「玻璃底 + 文字」用 `createGlassPlate` + `Button` + `blockClickThrough`，别借 ghost 按钮再重描底板。
  - 守点 `tools/audit-ui-library.cjs`：`dialogs/` 下不许裸 `TabItem`、`dialogs/` + `hud/` 下不许裸
    `ToneButton`；每枚 lib prefab 必须被 ≥1 处 prefab / 场景引用（死件等于「以为在用、其实别处画了第二份」）；
    按钮底板只许在 `ToneButton.ts` 的 `paintTonePlate()` 里画（文件级判据：`roundRect` + `fillTopRatio` + ≥4 次 `.rect(`）。
    `tone` 必须在 `buttonTone` 白名单（组件字段与**实例 override** 都扫 —— 写错一个字母运行时只回落默认色，
    界面上少一个绿按钮，没人会发现）。
- **UI 文字只有一个来源：`ui/prefabs/lib/TextLabel.prefab` 的嵌套实例**（#1676）。本体把 `_font`
  烘成 `resources/font/global.ttf`（换字体只覆盖那一个 ttf），文案 / 字号 / 行高 / 颜色 / 对齐 /
  尺寸 / 位置全走 `propertyOverrides`。**不许再有裸 `cc.Label` 节点**：有生成器的用
  `b.text(parent, name, opts)`（自建 builder 的老生成器调 `lib/prefab-builder.cjs` 的
  `appendTextInstance`，或在 `finish()` 里调 `convertTextNodes`），手建 prefab 跑
  `client/tools/migrate-text-instances.cjs`（逐字段比对，值不一致就不落盘）。
  配套的 `@property` 一律写 `xxxNode: Node` + `get xxx(): Label` —— 嵌套实例里的组件**引用不到**，
  能存的只有节点。守点 `tools/audit-text-label.cjs`：裸 `cc.Label`、实例缺 `_string` / `_fontSize`
  override、本体 `_font` 不指向 global.ttf 全红。`DialogFrame` 的 `Title` / `Eyebrow` 由运行时 `createDialog` 写，
  属于零豁免口径下的待清零违规，不再作为守点豁免；标题必须烘进本体 prefab 的 override。
  单测读文字一律走 `lib/prefab-text-assert.cjs` 的 `flattenText()`（做运行时那件事：把实例展开成
  实体节点 + Label，读的就是盘上 override），**别在单测里手写过滤规则**。
- 按钮一律用 `ToneButton` 组件 + `button.onTap(handler, target)`：`onTap` 里显式
  `blockClickThrough`（幂等）再听 `TOUCH_END`。**别直接写 `x.node.on(TOUCH_END)`** ——
  静态审计 `audit-ui-click-through` 看不到 prefab 节点上的登记，会判成「会穿透」。
- 数据驱动的列表项**不进 prefab**，但可以放一个 **inactive 模板节点**（世界地图的
  `zone_card_city` / `zone_card`、公告提醒的 `announcement_notice_item`）：运行时
  `instantiate(template)` + 填文案 + `active = true`。条目里的段落 Label 用
  `overflow: RESIZE_HEIGHT` + `enableWrapText`，外层 `cc.Layout` 纵向 `CONTAINER` 自动撑高。
- 滚动区（`Mask` + `ScrollView` + 内容容器）**可以进 prefab**（#1582 大陆传送官）：用
  `prefab-builder.cjs` 的 `scrollView(nodeId, contentId)`，字段照 `library/**` 里引擎实际落盘的
  样本写（`_content` / `_horizontalScrollBar` / `_verticalScrollBar` + 行为开关），**别按 `.d.ts` 猜**。
  `blockClickThrough` 放 Body 的 `onLoad`（prefab 里放不了代码，漏了区内点击会穿透到世界）。
- **页脚已整体退役**（#1673 定稿，取代 #1669 的「并进外壳」）：底部那两行操作提示连节点带 1px 分隔线都不要。
  `DialogFrame` 只剩头部五件（拖拽柄 / 眉题 / 关闭键 / 标题 / 短金线），组件上不再有 `foot*` 字段与
  `setFootTexts()`；`createDialog` 回到 5 参，`openFrame` 只认 `name/title/eyebrow/size`。
  **别再以「统一管理」为名加回来** —— 操作提示属于各窗自己的说明行（`hint`），
  外壳不该知道业务文案。守点是反向的：`DialogFrame.prefab` 不许有 `Foot*` 节点、`DialogFrame.ts`
  不许出现 `foot`、外壳实例上不许有孤儿 override、根下不许有实体 `*_foot`。
- **滚动内容必须挂在 `content` 上，不是视口**（#1593 仓库）：`ScrollView` 只滚 `_content`，挂在视口上的
  网格会一动不动、还只能看到视口那几行。两件套一起给：`scroll`（拦穿透）+ `content`（挂数据）。
- **不是每个弹窗都有滚动区**（#1599 背包）：7 行 × 11 列正好一屏，别为套模板硬加 `ScrollView`。
  这类窗给一个**挂载槽位**就行；**槽位必须 (0,0)** —— `BagGridView` 在构造函数里自己
  `applyColumnStyle(..., bagGridLayout.position)` 把位置设成 (0,6)，槽位再摆 (0,6) 就叠两次偏移
  （守点里可以直接断言槽位 y === 0，并且「背包 prefab 不该有 ScrollView」）。
- prefab 里刻意隐藏的静态件（比如编辑器里与示意内容重叠的「你在」条）：prefab 存 inactive，
  运行时 `onLoad` 显形，并在注释里写清为什么。
- **`EditBox` 不进 prefab**（#1586 举报的补充说明）：3.x 的 EditBox 由引擎自建 `TEXT_LABEL` /
  `PLACEHOLDER_LABEL`，Web 端还有 DOM 覆盖层的既有坑（`UiHelper.keepLabelVisibleWhileEditing`）。
  prefab 只给一个同尺寸的槽位节点，运行时 `UiHelper.createInputBox(...)` 建进去（同一个工厂 = 观感零变化）。
- **输入框打开时全局快捷键必须让路**（#2041）：引擎键盘绑在 `#GameCanvas` 上，焦点一旦漏回 canvas，
  打字就会放技能 / 开面板。新增输入框别只建节点 —— 编辑态由 `ui/utils/input/TextInputState.ts`
  按实例跟踪（`trackTextInput`），登记点只有两处：`UiHelper.createInputBox` 与 `InputField.onLoad`；
  任何新增的全局 `KEY_DOWN` 消费方都要先 `if (isTextEditing()) return;`，且不要「看到 activeElement
  是 body 就 `canvas.focus()`」（点击输入框时 canvas 先失焦，抢焦点 = 把输入框的焦点抢掉）。
- **DOM 覆盖层（光标）落位也要自己算**（#2043）：引擎 `EditBox` 的 `_updateMatrix`（世界矩阵 × 相机
  RT × 视口 / dpr）在「UILayer 跟着主角搬 + 相机跟随」下会偏到框下方几十像素。`TextInputState`
  的 BEGAN 会调 `ui/utils/input/DomInputOverlay`：相机 `worldToScreen` + `canvas` 的 CSS/像素尺寸
  换算成视口矩形，几何样式全部 `!important`（压过引擎的普通行内样式）、`position: fixed`、
  `line-height = 高度`；`display` 不要覆盖（结束编辑靠引擎隐藏）。
- **两条路径共用一段填充循环**（#1586 选服 / 选线 `fillRows`、#1582 传送官 `fillContent`）：
  把「行怎么造、点击怎么接」抽成生产方（`makeRow`），遍历 / 状态判断只写一份 —— 否则 prefab 与
  legacy 各写一遍，改一处漏一处。行对象按小接口收口（`{ node, setName, paint, addTag, onTap }`）。
- 弹窗 `mount()` / `create()` 里 `instantiate` + `getComponent` + `isComplete`，
  失败 `console.warn`（前缀 `[xxx]`）后走 `buildLegacy` / `createLegacy`。
- **prefab 化之后别再 `dialog.getChildByName(...)` 取内容**（#1599 自动回收）：prefab 根是弹窗的
  子节点，里面的滚动区 / 内容容器**不是弹窗的直属子节点**，按名字取会拿到 null（而且只在 prefab
  路径失效，手拼路径照常 —— 最难查的那类）。做法：`build()` 里把 Body 的引用记到字段
  （`this.listContent = view.content`），两条路径共用同一个字段。
- **自动回收勾选只存部位列表**（#2139）：`auto_bag_prefs:<roleId>` 的 `recycle.slots` 是勾中的
  部位 key 数组，勾选即回收该部位全部等级；写回用 `{ ...blob, recycle: { slots } }` 保住同 blob
  的 `use` / `autoRecycle`。旧档「部位 → 等级段下界数组」读时迁移（勾过任意段 = 勾中），
  不要求玩家重勾。等级区间字段与输入框暂时放置，重开条件：若恢复按等级筛选，输入框 /
  偏好回显 / 收集判定 / 守点必须同批改，且要保留旧档迁移路径（#2045 旧口径）。
- **改按钮文案要认按钮的形态**（#1599）：prefab 路径的按钮是 `ToneButton`（label 子件叫
  `ButtonLabel`，只能 `tone.setText(...)`）；手拼路径是旧工厂（label 子件叫 `<按钮名>_label`）。
  两套子件名不一样，别用一个「按名字找子件」的 helper 混着用 —— 抽一个 `setXxxText(text)`
  在内部按 `prefabTone` 是否存在分流。
- **小装饰走 prefab 静态件，不在 TS 里补画**：`drawVectorIcon` 是 Graphics 现画，prefab 烘不进去，
  所以这类「勾 + 一行字」的提示行连同载体组件在 #2181 整条线删除（`lib/ShowLine.prefab` /
  `common/ShowLine.ts` / 各窗实例与 `Body.showline` / `layout.showline` 文案全部清掉）。
  现在的口径：要给别人看的说明行就烘成 prefab 里的静态 `TextLabel`，运行时只写文本、不画几何；
  **不许再以「统一管理」为名把这类装饰做成公共组件实例挂回各窗**。历史做法（`soul_showline_check`
  空槽 + `Body.onLoad` 补画、或 `ShowLine.onLoad` 现画金勾）已作废，别照着旧记录加回来。
- **同构多窗：一份生成器 + 一张差异表 + 每窗一份 Body / 契约**（#1603 战魂 / 称号 / 军衔）：
  三窗的容器、消耗行、按钮几何全部同源（`growth.ts` 的私有常量），生成器只写一张 `KINDS`
  （节点名前缀 / 中栏槽位 / 文案），几何常量 `GEOM` 共用。契约仍**每窗一份** `export const`
  （守点按导出名正则解析，别为了省行写成「工厂 + 赋值」）；Body 也每窗一份（静态 `prefab` 槽
  一个类只有一个，共用类就没法分别注入）。差异只在「中栏槽位」这类名字上时，守点要反证
  「A 窗不该出现 B 窗的槽位名」—— 复制粘贴最容易漏的就是这一处。
- **`class Xxx extends Node` 的弹窗要改门面**再 prefab 化（#1582 `HoverTipDialog`）：
  prefab 实例化出来的是 `Node`，内容挂在它上面的组件里，类继承拿不到那个实例。门面持有
  `readonly node` + Body 组件，对外保留原来的方法（`placeByAnchor` / `updateDynamicText` /
  `isValidNode` / `destroy`），调用方把 `addToUILayer(x)` 改成 `addToUILayer(x.node)`。
  高频路径（悬停 / 拖拽）的缺件警告要做「只报一次」，否则每帧一条冲掉控制台。
- 生成器：`client/tools/gen-*-prefab.cjs`，公共件在 **`client/tools/lib/prefab-builder.cjs`**
  （`PrefabBuilder` 自动接 `_children` / `_components`，并自带 dangling / 唯一宿主 / 根排第一的自检；
  新生成器直接 require 它，别再抄一份内联版）。现成的便利方法：
  `TOKENS`（令牌镜像，**别在生成器里再抄一遍配色**）/ `shellPreview` / `glassPanel` /
  `roundRect` / `fillRect` / `vectorPlate` / `toneButton` / `tabItem` / `layout`（含 `type: "grid"`）/
  `scrollView` / `compIdOf`（**`@property({type: Label})` 要给组件 id，给节点 id 编辑器里显示 Type Error**）。
- 守点（`client/tools/test-*-prefab.cjs`）：根节点是数组第一个 `cc.Node`、`cc.Prefab.data` 与所有
  `PrefabInfo.root` 指向它、节点 `_prefab` / 组件 `__prefab` 唯一宿主、**没有任何 `editor_preview`**
  （#1689）、契约节点名（configs 里的 `xxxPrefab.nodes` 是单一真相，键是**逻辑名**、`@property` 侧
  才带 `Node` 后缀）、组件 @property 全绑、场景 uuid == meta。**不锁颜色 / 字号 / 坐标精确值**（外观归 prefab）。

已完成：`NpcDialog` / `MapPreviewDialog` / `RoleInfoDialog` / `WardrobeFrame` / `LeaderboardFrame`+
`LeaderboardRow` / `WorldMapDialog` / `ConfirmDialog` / `DeathDialog` / `AnnouncementNoticeDialog` /
`SettingsDialog` / `MapTeleportDialog` / `HoverTipDialog` / `ZoneSelectDialog` / `ChannelSelectDialog` /
`ReportDialog` / `SkillListDialog` / `SkillShortcutSettingDialog` / `AutoUseDialog` / `WarehouseDialog` /
`BagDialog` / `FashionDialog` / `AutoRecycleDialog` / `WarSoulDialog` / `TitleUpgradeDialog` / `RankUpgradeDialog` /
`RebirthDialog`（#1787：转生窗与军衔窗同源，右栏两行 kv 换成「消耗等级 / 当前等级」，**没有**代码手拼兜底）。
其余弹窗的分批清单见 issue #1573。

### 五之十一·补零：行 prefab（#1651 技能行）

列表行要不要做成 prefab、怎么做，`SkillRow` 是样板（`LeaderboardRow` 同范式）：

- **嵌套 prefab 实例（`cc.PrefabInstance`）已打通（#1659）**：序列化形状照抄 Cocos 3.8.7 编辑器
  自己写出来的样本，之后由 `client/tools/lib/prefab-builder.cjs` 的 `b.instance(parent, { rel, overrides })`
  生成，一行挂一个。编辑器里它就是目标 prefab 本体（底板/子节点/组件都是真的），改标题/位置/尺寸
  只落一条 `propertyOverride` —— 这才是「Web 组件库」那种引用，`#1655` 的字段引用只是「一个能点开的槽」。
  - 占位节点只有 `__type__/_objFlags/_parent/_prefab/__editorExtras__`，**没有** `_name`/`_children`/
    `_components`/`_lpos`；名字与摆位来自目标 prefab，要改就写 override（有 `_name` 就是被展开了的复制）
  - `cc.PrefabInfo { root: 占位节点, asset: {__uuid__}, fileId: **目标 prefab 根节点的 fileId**, instance }`
    —— 这个 `fileId` 不是随机值，override 的 `localID` 也用目标 prefab 内部那一套
  - `cc.PrefabInstance { fileId: 随机, prefabRootNode: {__id__: 本 prefab 根节点}, propertyOverrides,
    mountedChildren: [], mountedComponents: [], removedComponents: [] }`
  - **根 PrefabInfo 的 `nestedPrefabInstanceRoots` 必须列出每个占位节点**，否则编辑器按普通空节点处理。
    而且必须写在**根节点 `_prefab` 指向的那一份**上 —— 引擎展开只有一条路
    （`expandNestedPrefabInstanceNode(node)` → `node.prefab.nestedPrefabInstanceRoots`，`node` = 根节点），
    写到别的 PrefabInfo 上（尤其是某个占位节点自己那份）= 引擎当没有实例，`instantiate()` 后占位节点仍是空壳，
    `getComponent(Label)` 一律 null：HUD 文字整片消失、`MessageLog.render()` 抛异常把 `Game.start` 打断（#1686）。
    断言也别写 `some(o => o.nestedPrefabInstanceRoots.length === n)`（「某一份有」就过，恰好漏掉错位），
    要写成「根那份的集合 == 全部占位节点」—— `tools/audit-prefab-nesting.cjs` 守这一条，
    数据修补脚本是 `client/tools/fix-nested-roots.cjs`（幂等，`--write` 才落盘）
  - override = `CCPropertyOverrideInfo { targetInfo: cc.TargetInfo { localID: [fileId] }, propertyPath, value }`；
    覆盖 `_contentSize` 这类会触发 relayout 的属性（`DialogFrame.onLoad/update` 按 UITransform 重排）
    在编辑器里就能得到正确摆位 —— prefab 默认尺寸与弹窗尺寸不同时必须覆盖。
- **编辑器「保存全部」会静默丢节点**（#1659 实测，代价最大的一条）：批量重存 7 个 dialog prefab 后
  `BagDialog` 少了页脚两端字（#1673 已把这条彻底删了，这里只当历史教训读）、`AttrAllocateDialog`
  少了 `attr_rows`（`Body.rows` = null）、`AchievementDialog` / `AutoRecycleDialog` 的节点位置被 Layout
  重算（出现 `-141.223` / `210.257` 这种小数）。表现是 prefab 单测红；修法是
  `git checkout <重存提交>~1 -- <那个 prefab>`，**别跟着改测试的期望值**。
- **标准弹窗 prefab 恰好一枚 DialogFrame 实例**（#2202 统一口径）：清单内 root 第一子节点必须是真壳，
  清单外不许有；运行时只建空宿主，`bindNestedShell()` 绑定的就是这枚实例，不再另建壳。
  守点 `tools/audit-dialog-shell.cjs` + `tools/test-nested-shell-dialog.cjs` 扫全部
  `ui/prefabs/dialogs/*.prefab` 的结构；`tools/audit-dialog-static.cjs` 另查 `editor_preview` 清零与
  「每个滚动框恰好一枚行实例」。手工在编辑器里把实例「展开」或断链会立刻红。
  #1673 起**页脚已整体删除**：守点还会拦回潮 —— 已删的 `DialogFoot.prefab` 实例又出现、
  根下又有实体 `*_foot`、`DialogFrame.prefab` 或 `.ts` 里又长出 `Foot` / `foot`。
- **列表样板行按清单登记**（#1667 → #1689）：`lib/prefab-content.cjs` 的 `CONTENT_SAMPLES` 是「哪份弹窗的
  哪个 content 引用哪份行 prefab、样板行叫什么、必须有哪些 override」，`tools/audit-dialog-static.cjs` 按它全量扫；
  还没行 prefab 的 content **留空**（空着是登记待办，不是画第二份复制）。
  判据只有一条：**打开 prefab 看到的就是运行时那一块** —— 行结构与配色由目标 prefab 决定，
  只有「这一行是什么数据」写在生成器里。
- **行 prefab 的引用挂在本体 prefab 的字段上，不在场景里**（#1655，`TabStrip.tabItemPrefab` 同款）：
  `SkillListBody` 上 `@property({type: Prefab}) rowPrefab`，生成器把 `SkillRow.prefab.meta` 的 uuid
  现读出来写成 `{__uuid__, __expectedType__: "cc.Prefab"}` 塞进组件的序列化。效果是：打开
  `SkillListDialog.prefab` 选中根节点，**右侧属性面板直接看到「技能行 Prefab」并点它跳过去**。
  同一件事只许一处 —— 场景上的 `Game.skillRowPrefab` 静态注入已删，守点会拒绝场景里再出现该字段。
  两种引用各管一段：**字段引用**决定「运行时实例化哪份 prefab」（`createRow` 用），**嵌套实例**决定
  「编辑器里看到什么」（content 里那一枚样板行）。前者手写进组件序列化，后者由 `b.instance()` 生成。
- **几何只能常量快照，就必须有人守**：生成器是 `.cjs`，读不了 TS 的 `configs`，`SKILL_ROW` 是
  `skillListDialogLayout.row` 的抄本。改 configs 忘了同步 → 编辑器里看到的尺寸与真机不一致，而
  任何其它测试都不会红。守点逐 key 比对（改完 configs 先改快照，再跑两个生成器）。
- **生成器不写 `.meta`**：新 prefab 的 `xxx.prefab.meta` 要手写（`importer: "prefab"`、`files: [".json"]`、
  `userData.syncNodeName` = 根节点名），uuid 用 `uuidgen` 生成；漏了 meta 编辑器会当新资源重发 uuid，
  场景里的引用就断了。
- **重跑 `gen-*-prefabs.cjs` 会连无关 prefab 一起重写**（`fileId` 是随机生成的）：只
  `git add` 目标那个文件，其余 `git checkout --` 还原，否则一个改动带出三个「不明所以的 churn」。
- **行高不是 prefab 能编出来的**：说明按宽度换行 2~4 行，`apply()` 现算高度再重摆子件；
  prefab 里的坐标只是编辑器里的示意（`previewHeight` 按两行摆），别把它当契约去断言。
- **`@property` 的缺省值不是第二份几何**：运行时 `apply()` 一律按 configs 整套覆写，prefab 里的值
  只决定「打开编辑器时摆得对不对」。

### 五之十一·补：HUD 固定件 prefab 化（#1632）

弹窗之外，HUD 里「代码拼、外观固定」的件也走同一套。已做（批 1）：`AutoFightButton`（挂机开关）、
`AutoBattleTip`（「自动战斗中 / 自动寻路中」胶囊）、`RouteLine`（路线绘制层）。剩余批次见 issue #1632。

三条与弹窗不同的地方：

- **没有 `editor_preview`、也没有 DialogFrame**：这些件本来就是完整的一小块，根就是全部；路线点线这类每帧变化的数据绘制也必须由 prefab 上的组件载体按 `@property` 绘制，TS 只喂点线数据，不在 TS 里 clear + 画 Graphics。
- **矢量图标 / 进度填充**一律烘成 prefab 静态件或 prefab 静态图片 + 数据着色，不留「空槽位 + 组件 onLoad 现画」；`executeInEditMode` 现画也不构成豁免。
- **控制器是门面（`extends Node` 的 `AutoFightButton`）或静态单例（`AutoBattleTips` / `RouteIndicator`）**：
  `setPrefab` 由 `Game.start` 注入（`Game.scene` 绑 uuid），缺注入 / 缺件直接 fail-fast，不再走旧工厂兜底，
  点击仍由门面接（`blockClickThrough` 两条路都要登记）。

守点 `client/tools/test-hud-auto-battle-prefabs.cjs`：结构七件套 + 契约节点 + @property 全绑 +
场景三处 uuid == meta + 控制器「prefab 优先 / 警告 / 兜底」三段源码断言。生成器
`client/tools/gen-hud-auto-battle-prefabs.cjs`（几何抄 `configs/hudLayout`，不另起一套数字）。

批 2（`BottomNavButton` / `ShortcutKeySlot` / `RoleExpBar` / `RoleOrb`）另踩到两条，后面照做：

- **一份 prefab 多处用**（`RoleOrb` 血球蓝球只差液面两端色与「生命 / 法力」）时，差异必须走
  **`@property` + 挂载前赋值**：`mountRoleOrb` 里 `view.setColors(...)` / `view.setCaption(...)`
  必须排在 `host.addChild(instance)` **之前** —— 进了场景就 `onLoad` 画球了，之后再改色不会重画。
- **门面构造函数里就 `setValues` 一次**（`new RoleHpOrb(role)` 立刻 `update(role)`），那时节点还没
  进场景、槽位里的条/球还没画 —— 进度要**先记进 `pendingRate`**，`paint()` 画的时候用它起手，
  否则血蓝球停在满格、经验条停在 100%，直到下一次数据变化才跳回来。

批 3（`Joystick` / `MonsterInfoPanel` / `StatusIconBar` / `MonsterSelectIndicator`）：

- **贴图（resources 路径）一律空 Sprite + `onLoad` 填帧**：`UiHelper.loadSprite(路径, cb)`，prefab 里
  `_spriteFrame: null`。图集帧动画的节点**名字就是动画名**（`playLoopWithFrames(name, ...)` 首参），
  `MonsterSelectIndicator` 的 `monster_select_effect` 改名要同步门面。
- **prefab 静态件与「清空重建」互斥**：`MonsterInfoPanel.select` 原来把非底板子节点全 destroy，
  换成 prefab 后必须留一个 keep 集合（底板 + `this.view.node`），否则换目标的瞬间面板就空了。
- 顺手修的坑：`Joystick` 旧代码 `createImage` 出手柄却**没 `addChild`**，手机端摇杆根本没手柄
  （摇杆只在 `sys.isMobile` 时创建，桌面上永远看不见这个 bug）。
- **「只有一层容器」的件别再单独出一份 prefab**（#1760）：`StatusIconBar` 原来为了 prefab 化，
  在 `RoleInfoBar/StatusIcons` 下面套了「门面节点 + prefab 根」两层**只有 UITransform** 的壳，
  真正干活的还是里面那行。现在图标直接挂 `RoleInfoBar.prefab` 的 `StatusIcons`
  （它自己带 `cc.Layout`：网格 / 起始轴水平 / 约束 NONE / 间距 4 / 锚点 x=0 / 高 3 行 = 86），
  `StatusIconBar` 退化成「往给定节点里重建图标」的控制器（不再 `extends Node`、不再 `setPrefab`）。
  判据：**一份 prefab 只值一层容器** —— 内容是运行时生成的，就挂到宿主 prefab 已有的锚点节点上。
  注意 GRID + `constraint = FIXED_ROW` **不是**「最多 N 行」：引擎按 `ceil(条数 / 行数)` 算列数，
  2 个图标会竖着排成 2 行；要「从左往右、满了换行」必须 `constraint = NONE` + 固定容器宽度。

批 4（`QuestTracker`；`MessageLog` 早在 #1224 就是 prefab，本批不动）：

- **「整块清空重建」的件要改成「清动态、留静态」**：`render()` 原来 `clearChildren(this)`，
  标题行进 prefab 后必须改成按 keep 集合清（`this.view?.node`），否则每次任务变化标题行就没了。
- 标题行的「详」按钮点击**只在挂载时接一次**（`mount` 里 `view.detail.on(...)`）——放进 `render()`
  会随重画重复注册，点一下开多次弹窗。

## 五之十二、全局字体：静态烘进 prefab，绝不运行时注入（#1679 / #1907）

**字体烘在 prefab 里，不在 TS 里注入。** `TextLabel.prefab` 本体及全仓所有
`cc.Label` 的 `_font` 都指向 `resources/font/global.ttf`（uuid `621fa594-…`、`_isSystemFontUsed: false`），
引擎随 prefab 加载字体，编辑器 / 运行时 / 原生包所见即所得。
`uiImages.defaultFont = "font/global"` 只作**资源审计锚点 / 换字体文档**，运行时代码不读它。

**为什么不能有运行时注入（#1907 血泪）**：旧版 `UiHelper.applyDefaultFont` 用异步
`resources.load` 拿回 Font 再写 `label.font`，覆盖掉 prefab 烘好的字体。编辑器里时序对、看着正常，
**原生包里异步拿回的对象类型不对 / 时序错位，全屏文字静默退回系统字体**（无报错、资源还在包里，
极难定位）。根治 = 删掉 `applyDefaultFont` / `applyDefaultFontTree` / `watchDefaultFont`
及全部 40+ 调用点（`LayerManager` / 三场景 `start()` / 各弹窗整树刷）。
现只剩 `UiHelper.getGlobalFont()`：**同步**从 `assetManager.assets.get(uuid)` 取字体，
只服务少数 `addComponent(Label)` 的运行时节点（createLabel / 聊天气泡 / 诊断行）。

- 新增 / 编辑器回写产生的 Label 若忘了烘字体，会退回系统字体 → 重跑
  `node client/tools/migrate-static-font.cjs`（幂等）。守点 `tools/test-static-font.cjs` 校验
  所有 Label 的 `_font` + TS 无注入调用；改完必跑。

**换字体：覆盖文件 + 重跑迁移**（#1907 起的口径）

```bash
# 1) 覆盖这一个文件（名字固定，不许改）
cp 新字体.ttf client/assets/resources/font/global.ttf
# 2) 同步 prefab 里的字体 uuid（换字体若换了 meta uuid 才需要；同名覆盖可跳过）
node client/tools/migrate-static-font.cjs
# 3) 查缺字（字符串字面量、注释不算；见下面的补字说明）
# 4) 【原生 Windows 必做】把字体内部 face name 改成文件名 global：
node client/tools/migrate-font-facename.cjs
# 5) 编辑器「刷新」一次，预览 + 原生包都目检
```

- **原生 Windows 字体的 face name 必须等于文件名 `global`（#2211，最容易漏）**：
  Cocos 3.8 原生 `CanvasRenderingContext2DDelegate::updateFont()` 把
  `LOGFONT.lfFaceName` 设成「字体文件名去掉扩展名」= `global`，再 `AddFontResource`
  + `CreateFontIndirectA`。字体内部 nameID 1/4 若不是 `global`（比如「荆南麦圆体」），
  GDI 找不到 → 静默回退系统字体。**编辑器 / Web 走 `@font-face` 别名，不看内部名，
  所以预览正常、只有原生包错**。换字体后必须跑 `migrate-font-facename.cjs`（幂等，
  用 fontTools 重建 name table 的 nameID 1/4，字形 / cmap 不动）；守点
  `tools/test-native-font-facename.cjs` 校验 nameID 1/4 全是 `global` 且中文未丢。
- 路径 `font/global` 是**角色名不是文件名**：同名覆盖时 meta uuid（`621fa594-…`）不变、
  prefab 引用不断。**只有真换 uuid**（删了旧文件重新导入）才需要跑迁移脚本改 prefab 的 `_font`。
- `.gitignore` 对 `client/assets/resources/*` 只放行 `font/` 目录（#1641）：字体**随仓库入库**，
  新克隆 / 换机器 / 打包机都拿得到；其余素材照旧不入库。
- `audit-resource-refs` 能守「`defaultFont` 指向的文件不存在」（resources 目录不存在时整体跳过，
  所以 CI runner 上它守不住这条，别指望）。
- 换字体后**必须重做缺字补齐**：只覆盖 GB2312（6763 字）的字体，`·×→…【】「」±▾▴©` 这类符号
  很可能没有，而它们是真会显示的（`金创药 ×3`、`等级 1 → 2`、`【王者】`、聊天折叠按钮、版权行）。
  用 fontTools 扫 `client/assets/**/*.ts` 的**字符串字面量**（注释不算）求差集再补 ——
  #1636 从旧 `msyh.ttf` 按 upem 比例缩放复制了 9 个字符字形，`▾▴©` 用 `TTGlyphPen` 手绘
  （`glyf.setGlyphOrder` 与 `font.setGlyphOrder` 两个都要调，否则保存时 maxp 断言会炸）。
  缺字的表现是**那个字符位置空着**，不是豆腐块，很容易被当成「排版问题」漏掉。
- 覆盖同名文件时 meta 不用动；真要把字体改名，才需要同步 `.meta` 的 `files` 与
  `library/<xx>/<uuid>.json` 的 `_native`（uuid 保持，引用才不断）。
- 验证只能靠编辑器预览 + 样张渲染 —— 类型检查和单测都看不出「这行字是什么字体」。

### 原生重激活：Graphics 绘制组件必须在 `onEnable` 重画（#2204）

**缓存复用弹窗第一次有背景、之后再开背景消失**的根因（个人信息 / 背包 / 商城这类
`retainDialogOnClose = true` 的窗口；技能 / 好友等 `false` 的每次销毁重建，所以始终正常）：
关闭只 `dialog.active = false`、重开只 `active = true`，不重新 `instantiate`。底板由
`VectorPlate`/格子 `Slot`/按钮 `ToneButton` 等用 `Graphics` 现画，而它们原本只在 `onLoad`
和「尺寸变化时的 `update`」里 `repaint()`。节点 `active=false→true` 时 `onLoad` 不重跑、
尺寸没变 `update` 也不触发；**原生 JSB 的 `Graphics.onEnable` 只换材质、不重建几何渲染数据**
（编辑器 / web 不暴露），于是底板 / 描边整块消失 —— 和 #1907 字体一样是原生时序坑。

- 修复：所有 Graphics 绘制组件（`VectorPlate` / `FillRect` / `VerticalRule` / `FillCircle` /
  `RoundRect` / `GlassPanel` / `Card` / `Badge` / `Dot` / `Slot` / `ListRow` / `ToneButton` /
  `GuideBubbleBg` / `HudBackdrop`）统一加 `protected onEnable() { this.repaint(); }`。
  `repaint()` 本身先 `clear()` 再按当前尺寸 / 配色重画，幂等，首次 `onLoad` + `onEnable`
  各画一次不冲突。**新增 Graphics 绘制组件必须照此加 onEnable**，否则缓存弹窗复用后丢外观。
- 守点：`tools/test-graphics-repaint-on-enable.cjs` 扫这 14 个组件都保留该重绘路径。
- 这类 bug 类型检查 / 单测都看不出（逻辑没错、只是原生渲染数据没重建），只能靠真机原生包目检。

## 五之十三、自动战斗（挂机）的出手技能：按冷却 / 蓝量轮转（#2049）

挂机的候选技能 = **本职业视图**（`oeccupationSkills.get(role.occupation)`）+ 已学 + `can_auto`
（`SkillManager.autoSkillEntries`）。排序与「挑一个」是纯函数 `ui/core/skill-rotation.ts`：

- `orderAutoSkillCandidates`：**主动技能（含状态）在前，基础攻击最后**。普攻冷却通常只有 1 秒、
  且 `can_auto` 恒为 1（#1748）—— 排在前面就是「永远就绪」，其它技能一辈子轮不到；
- `pickReadyAutoSkill`：排序后第一个「不在冷却 **且** 蓝够」的，全不可用返回 `null`。

`AutoBattle.tick` 每帧现算（`findReadyAutoSkill`），所以某个技能冷却结束的下一帧就轮到它；
**拿不到技能时挂机原地等**（保留目标、不清挂机开关），快速攻击仍用玩家按下的那个技能。

三条判据别搞混：

| 问题 | 入口 | 口径 |
|---|---|---|
| 能不能开挂机 | `SkillManager.findAutoSkill()` | 存在已学 + `canAuto` 的技能即可（蓝空 / 全在冷却也能开） |
| 此刻放哪个 | `SkillManager.findReadyAutoSkill()` | 候选里第一个就绪的（冷却 + 蓝量两把闸） |
| 普攻为什么不在快捷栏 | `changeShortcutKey` 拦 `is_basic_attack`（#1743） | 普攻是左键那一发，参与挂机靠 `can_auto`，与快捷栏无关 |

冷却表**只写服务端给来的值**（`noteServerCooldown` / `applyServerCooldowns` / `alignCooldown`），
轮转时不要为了「防连放」在本地起钟 —— 拿不到就绪状态时按服务端口径等，别新开一把尺子。
守点：`client/tools/test-auto-battle-skill.cjs`（真编译纯函数 + 轮转时间线 + 反证）。

## 七、沙箱单测（不启动 Cocos 也能测请求层）

- `client/tools/lib/net-sandbox.cjs`：把 `configs/network` + `types/common` + `ui/utils/net/*` 编成 CommonJS 塞进沙箱，**`XMLHttpRequest` 由测试注入**，返回 `{ Api, HttpError, Session, RoleSync, ApiRoutes, ApiErrorTextKey, RELOGIN_BIZ_CODES, ROLE_SYNC_BIZ_CODES, getText, sys }`。
- `client/tools/test-client-net.cjs`：行为断言 + **源码接线断言**（正则匹配关键调用形态）。改请求层签名后要同步这里，否则会假失败。
- 沙箱加文件时**要同步 `net-sandbox.cjs` 的 `FILES` 清单**；`storage-sandbox.cjs` 更敏感 —— **改 `StorageManager` 的 import 就要同步它的 `STUB_IMPORTS`**，否则 7 套 storage 系单测一起挂。
- 沙箱库的 `PROJECT_ROOT = __dirname/../..` 自动指向 **`client/`**（因为脚本已住进 `client/tools/`），所以脚本里的 `PROJECT_ROOT/assets/...` 一律不用加前缀。
- 单测沙箱的通用做法见 skill `cocos-node-sandbox-test`。

## 八、验证闭环

> 仓库根有 Makefile：`make client-check` / `make client-test` / `make client-test-one T=xxx` /
> `make client-gen-monster` / `make client-clean-frames` / `make audit` 一条命令等价；`make help` 列全部。

客户端脚本住在 **`client/tools/`**（自带 `lib/` 沙箱），**在 `client/` 下跑**；跨端审计脚本住在**仓库根 `tools/`**，**在仓库根跑**：

**铁律：测试只检验逻辑，不检验 UI 和数据**（本轮基线红清理定下）。
- **禁止**在 `test-*.cjs` 里读 `.prefab` / `.scene` / `.meta` 的 JSON 去断言节点存在、几何坐标/尺寸、组件类型、`__id__`/uuid/fileId、`propertyPath` override、`_active`、`_string` 文案值、颜色、`nestedPrefabInstanceRoots` —— UI 形状由编辑器「打开即所见即所得」保证，不需要脚本复验。
- **禁止**断言文案 key 在 `texts.ts` 是否登记、配置项的**具体数值**（这是数据，改数据不该让测试红）。
- **允许**且鼓励：编译运行纯函数验证行为（落表/算档/进度/冷却/换算）；读源码断言**逻辑结构**（方法体里有无某调用、`retainDialogOnClose`、分页 `slice`、服务端回执为准、`clearChildren` 是否该有/不该有、`import` 关系、throw 兜底、一次绑定）；不依赖 UI 的反证。
- 契约字段「有没有」若确需守，守在**逻辑接线**（谁读谁写），不守 prefab 里的节点/数值。

编译型逻辑测试要现场把 `.ts` 编成 `.js`，Windows 开发机没有 Cocos 自带 tsc。**统一用 runner 注入 TSC**，不要在单个脚本里硬编码机器路径：

```bash
# ① 在 client/ 下：类型检查 + 单测（runner 自动探测 tsc 并注入 TSC 环境变量）
cd client
# 配置随仓库提交：client/tools/tsconfig.check.json（types 指 ../temp/declarations/cc，只开 noUnusedLocals）
node /Applications/Cocos/Creator/3.8.7/CocosCreator.app/Contents/Resources/app.asar.unpacked/node_modules/typescript/bin/tsc -p tools/tsconfig.check.json
node tools/run-tests.cjs              # 跑全部 test-*.cjs，自动注入 TSC；按子串过滤：node tools/run-tests.cjs level-gate cooldown
# 等价旧写法（逐个跑）：先 export TSC=/path/to/tsc，再 for t in tools/test-*.cjs; do node "$t" || exit 1; done

# ② 在仓库根：跨端审计（它们同时扫客户端 / 服务端 / 管理端）
cd ..
node tools/audit-api-hardcode.cjs       # 地址 / 请求 / 路径唯一来源
node tools/audit-api-generated.cjs      # 生成物与文档一致
node tools/audit-config-leak.cjs        # 可配置项有没有外泄
node tools/audit-ui-click-through.cjs   # UI 点击会不会穿透到世界
node tools/audit-world-authority.cjs    # 客户端不许本地刷怪 / 本地抽掉落 / 本地入包（#581）
```

> 放在 `/tmp` 下的 tsconfig 在本机读写出过怪问题（`TS5058` 路径不存在 / `cp` ENOENT），所以用**随仓库提交的** `client/tools/tsconfig.check.json`（不是 `temp/`，temp 会被 Cocos 重建且不进版本库）。

本机（WorkBuddy 环境）跑 Node 子进程相关脚本，必要时清掉注入的环境变量：`env -u NODE_OPTIONS node tools/xxx.cjs`。
另：本机 Bash 的 `grep` 对 `client/assets/` 恒返回空（假阴性），检索该目录**一律用 Grep 工具**。

## 八之二、帧动画的坑：销毁前必须自己停状态（#560）

**症状**：进游戏后控制台一帧一条刷 `[PreviewInEditor] Cannot read properties of null (reading '_uiProps')`，
栈是 `AnimationState._sampleCurves → TrackEvalStatus.evaluate → Sprite.set spriteFrame → Sprite._applySpriteFrame → _applySpriteSize`。
典型触发：打怪 / 换图 / 关弹窗之后开始刷，**重启才停**。

**原因**（Cocos 3.8.7 的坑，官方论坛同栈确认）：带循环片段的节点 `destroy()` 后，引擎不保证把
`AnimationState` 从**全局** `AnimationManager` 摘干净 —— `Animation.onDestroy` 走 `AnimationState.destroy()`，
后者只在「正在播」时才 `removeAnimation`；组件若没过 `onLoad` 连 `onDestroy` 都不走。
残留状态每帧往**已销毁**的 Sprite 写 `spriteFrame` → `self.node` 是 null → 炸 `_uiProps`，永不停歇。

**做法**（`ui/helpers/AnimationHelper.ts`）：
- `useAnimation(node)` 顺手 `guardDestroy(node)`：在 `NODE_DESTROYED`（引擎**先**发这个事件、**再**销毁子节点与组件）
  上挂一次性钩子 → `stopTree(node)` 递归取 `getComponentsInChildren(Animation)` → 逐个 `state.stop()`。
- 必须**逐个 state.stop()**，不能只 `animate.stop()`（那只停 cross-fade 的权重，状态还在全局管理器里）；
  片段是缓存共享的，只停状态、别碰 clips。
- 起动画的入口一律先过 `animatable(node)` = `isValid(node, true)`：`destroy()` 之后同帧内
  `isValid(node)` **仍是 true**（只是进了 `ToDestroy` 队列），不拦就会在将死的节点上起一个没人停的状态。
- 一次性播放（Normal）用 `animate.once(FINISHED, cb, node)`，别用裸 `on`：组件会被后续播放复用，
  堆着的监听会在「别人播完」时误销毁节点。
- 守点：`client/tools/test-animation-destroy.cjs`（最小 cc 垫片照抄引擎语义：`Animation.stop()` 故意不动状态，
  判据就是「全局管理器里还剩几个在播的状态」；把 guard 删掉立刻红 5 条）。

## 九、提交纪律（强制）

**每处理完一个问题，就按功能提交一次代码 —— 不要攒着。**

- 一个功能一个 commit，**改完立刻提交**；不要把多个不相关改动混在一次提交里（这样「哪次改动引入了回归」永远能二分出来）。
- 提交前把该跑的验证跑绿（见上一节），**全绿才提交**。
- 提交信息用 `feat|fix|refactor|docs|test|chore(端): 一句话说清做了什么`（`chore` 用于构建 / 工具 / 依赖），正文列关键改动与验证结果。端取 `client` / `server` / `admin`，跨端的用 `repo` 或省略。
- 按目录边界拆分提交最省事（`git add client` / `server` / `admin`）；涉及多个端的同一功能，拆成「服务端 / 客户端 / 管理端 / docs」几个提交，顺序按依赖（服务端先）。

```bash
cd /Users/tz/workspace/olua
git add client && git commit -F - <<'EOF'
feat(client): 被管理员下线时只清在线标记并回选角界面

- RoleSync.onKicked 自愈链第 5 条：只清在线标记，绝不 deleteRole
- 验证：tsc 0 错；test-client-net / test-role-delete / test-texts 全绿
EOF
```

## 十、相关

- **纯客户端玩法约定**（装备 15 变体与素材 trim 三规则 / 帧号基准 / 成长线同构 / `hpRecover` / 军衔头顶红字 / 弹窗置顶 / 摇杆 / 怪物生成器 / 掉落与伤害 / 单测沙箱表）：本技能内的 `references/gameplay-conventions.md`
- 契约从哪来（`operationId` / 装饰器 / 生成器 / 守卫）：skill `olua-server` 的 `references/contract-pipeline.md`
- 服务端怎么补接口与权限：skill `olua-server`
- 管理端怎么消费同一份生成物：skill `olua-admin`
- 在 node 里跑 Cocos 核心代码的沙箱做法：skill `cocos-node-sandbox-test`
- 可配置项收敛约定：skill `cocos-ui-layout-config`
