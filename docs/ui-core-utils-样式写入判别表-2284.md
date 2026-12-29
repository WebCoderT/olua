# ui/core + ui/utils 样式写入判别表（#2284）

> 本表是 #2284 的第一份交付物：对 `client/assets/ui/core/` 与 `client/assets/ui/utils/` 下
> **所有**命中样式 API 正则的代码行逐条甄别（去注释后扫描），给出「合法 / 需收敛 / 待定」与理由。
> 判据来自 #2213 的用户硬规则（TS 只写逻辑与数据，不改 UI 外观）与 #2284 的分类口径：
> 数学与网格坐标、DTO 字段、数据驱动状态色、逻辑层角色/特效位移合法；常量几何/颜色/字号要收敛。

## 一、口径与计数说明

- 扫描正则覆盖 #2282 的样式 API 全族：`new Vec2/Vec3/Size/Color`、`Graphics` 绘制族与
  `fillColor/strokeColor/lineWidth`、`fontSize/lineHeight/align/overflow`、
  `addComponent/new Node`、`setPosition/setContentSize/setScale/setSiblingIndex`、
  `spriteFrame/sizeMode`、`cellSize/spacing/padding`、`.color/.fontSize/.layer/...=`。
- **计数对账**：issue 正文标题写「162 处 / 28 文件」，但其自带的按文件明细只列了 core 12 文件 63 处、
  utils 13 文件 81 处（合计 144），utils 段又说「16 文件 99 处」——正文自身不一致。本表按
  **逐行穷尽**（不是照抄 issue 的行数），覆盖 core 22 文件 89 行 + utils 17 文件 94 行 = **183 行命中**，
  是 issue 口径的超集，「无遗漏」；多出来的行绝大多数是正则把 `Set.clear()` / `socket.close()` /
  `this.anchor=` / `Uint8Array.fill()` 等误判成样式 API，表内逐条标为「合法·误报」并写明理由。
- 归类统计（按行）：**合法 138、合法·误报 27、需收敛·已收敛 10、待定 8**。
  去掉误报后，真正需要动作的只有 NetDiagnostics 一处（10 行）；LayerManager 的 8 个空容器 `new Node` 列为待定。

## 二、四个重点项的结论

| 重点项 | 结论 | 理由 |
|---|---|---|
| `CursorPainter` 的 Graphics 绘制 | **合法** | 用的是浏览器 `document.createElement("canvas")` 的 **Canvas2D** API（`moveTo/lineTo/arc/fill/stroke/lineWidth`）把光标画成 PNG data URI 供 CSS `cursor:url(...)` 用；不是 Cocos `Graphics` 组件、不是 UI 节点，没有可烘的 prefab，颜色/尺寸来自 `configs/cursor`。 |
| `DomInputOverlay` 的 fontSize | **合法** | 是浏览器引擎自建 DOM `<input>` 覆盖层的 `style.setProperty("font-size", ...)`，由 `editBox.textLabel.fontSize × 世界缩放` 换算而来；`Vec3` 是 `transformMat4` 坐标换算。非 Cocos UI 节点，无 prefab 可烘。 |
| `NetDiagnostics` 的 addComponent | **需收敛·已收敛** | `mount()` 运行时 `new Node` + `addComponent(UITransform/Label)` + 写死 `fontSize 18 / lineHeight 22 / color / setPosition`，是货真价实的 TS 拼 UI。已烘 `NetDiagnostics.prefab`（坐标/字号/行高/字色全在 prefab），缺件 fail-fast，TS 只写动态 `label.string`。 |
| `LayerManager` 的 new Node | **待定（保留）** | 8 处都是**空节点容器**（map/drop/game/monster/effect/effect_under/ui_layer），没有 UITransform/颜色/字号任何样式，仅承载 `layer` 位掩码与子节点分组，且随场景销毁必须每次重建。技术上可烘进 `Game.scene`，但要新增 7 个 @property 注入 + 注入点接线，收益低、回归面大（#2276 整份重烘教训），本轮不动、说明理由。 |

## 三、逐条判别（core）

```文字
core：22 文件 / 89 行；合法 59、误报 22、待定 8、需收敛 0
```

#### `AutoBattle.ts`

| 行 | API | 原文片段 | 归类 | 理由 |
|---|---|---|---|---|
| L173 | new Vec2/Vec3/Size/Color | `this.pendingPoint = new Vec2(point.x, point.y);` | **合法** | 自动战斗/A* 寻路的世界坐标与路径点 Vec2、网格 cellSize，逻辑坐标，非 UI 节点 |
| L209 | new Vec2/Vec3/Size/Color | `this.interactNear = new Vec2(nearWorld.x, nearWorld.y);` | **合法** | 自动战斗/A* 寻路的世界坐标与路径点 Vec2、网格 cellSize，逻辑坐标，非 UI 节点 |
| L230 | new Vec2/Vec3/Size/Color | `points.push(new Vec2(this.displayRoute[i].x, this.displayRoute[i].y));` | **合法** | 自动战斗/A* 寻路的世界坐标与路径点 Vec2、网格 cellSize，逻辑坐标，非 UI 节点 |
| L237 | new Vec2/Vec3/Size/Color | `for (let i = from; i < this.path.length; i++) points.push(new Vec2(this.path[i].` | **合法** | 自动战斗/A* 寻路的世界坐标与路径点 Vec2、网格 cellSize，逻辑坐标，非 UI 节点 |
| L246 | new Vec2/Vec3/Size/Color | `if (point) return new Vec2(point.x, point.y);` | **合法** | 自动战斗/A* 寻路的世界坐标与路径点 Vec2、网格 cellSize，逻辑坐标，非 UI 节点 |
| L250 | new Vec2/Vec3/Size/Color | `return new Vec2(position.x, position.y);` | **合法** | 自动战斗/A* 寻路的世界坐标与路径点 Vec2、网格 cellSize，逻辑坐标，非 UI 节点 |
| L361 | new Vec2/Vec3/Size/Color | `return new Vec2(to.x, to.y);` | **合法** | 自动战斗/A* 寻路的世界坐标与路径点 Vec2、网格 cellSize，逻辑坐标，非 UI 节点 |
| L377 | Graphics/fill/stroke/lineWidth | `this.banned.clear();` | **合法·误报** | 集合/连接/自身方法调用（Set/Map.clear、WebSocket.close、类方法 clear()），非 Graphics 绘制；正则误报 |
| L473 | layout cellSize/spacing/padding | `return Math.max(autoBattle.arriveTolerance, (autoBattle.cellSize * Math.SQRT2) /` | **合法** | 自动战斗/A* 寻路的世界坐标与路径点 Vec2、网格 cellSize，逻辑坐标，非 UI 节点 |
| L502 | new Vec2/Vec3/Size/Color | `this.lastStuckWaypoint = new Vec2(stuckWaypoint.x, stuckWaypoint.y);` | **合法** | 自动战斗/A* 寻路的世界坐标与路径点 Vec2、网格 cellSize，逻辑坐标，非 UI 节点 |
| L524 | new Vec2/Vec3/Size/Color | `const direction = new Vec2();` | **合法** | 自动战斗/A* 寻路的世界坐标与路径点 Vec2、网格 cellSize，逻辑坐标，非 UI 节点 |
| L549 | new Vec2/Vec3/Size/Color | `this.path = [new Vec2(to.x, to.y)];` | **合法** | 自动战斗/A* 寻路的世界坐标与路径点 Vec2、网格 cellSize，逻辑坐标，非 UI 节点 |
| L560 | new Vec2/Vec3/Size/Color | `const path = grid.findPath(new Vec2(from.x, from.y), new Vec2(to.x, to.y));` | **合法** | 自动战斗/A* 寻路的世界坐标与路径点 Vec2、网格 cellSize，逻辑坐标，非 UI 节点 |
| L567 | new Vec2/Vec3/Size/Color | `this.path = [center ?? new Vec2(to.x, to.y)];` | **合法** | 自动战斗/A* 寻路的世界坐标与路径点 Vec2、网格 cellSize，逻辑坐标，非 UI 节点 |
| L571 | new Vec2/Vec3/Size/Color | `this.prunePassedWaypoints(new Vec2(from.x, from.y));` | **合法** | 自动战斗/A* 寻路的世界坐标与路径点 Vec2、网格 cellSize，逻辑坐标，非 UI 节点 |
| L607 | new Vec2/Vec3/Size/Color | `this.displayRoute = this.displayIndices.map((index) => new Vec2(this.path[index]` | **合法** | 自动战斗/A* 寻路的世界坐标与路径点 Vec2、网格 cellSize，逻辑坐标，非 UI 节点 |
| L660 | new Vec2/Vec3/Size/Color | `frame.points.some((point) => npcRects.some((rect) => rect.contains(new Vec2(poin` | **合法** | 自动战斗/A* 寻路的世界坐标与路径点 Vec2、网格 cellSize，逻辑坐标，非 UI 节点 |
| L664 | new Vec2/Vec3/Size/Color | `this.path = frame.points.map((point) => new Vec2(point.x, point.y));` | **合法** | 自动战斗/A* 寻路的世界坐标与路径点 Vec2、网格 cellSize，逻辑坐标，非 UI 节点 |
| L669 | new Vec2/Vec3/Size/Color | `if (position) this.prunePassedWaypoints(new Vec2(position.x, position.y));` | **合法** | 自动战斗/A* 寻路的世界坐标与路径点 Vec2、网格 cellSize，逻辑坐标，非 UI 节点 |
| L702 | layout cellSize/spacing/padding | `this.grid = new PathGrid(bounds, autoBattle.cellSize, autoBattle.clearance, obst` | **合法** | 自动战斗/A* 寻路的世界坐标与路径点 Vec2、网格 cellSize，逻辑坐标，非 UI 节点 |

#### `ChatBubbles.ts`

| 行 | API | 原文片段 | 归类 | 理由 |
|---|---|---|---|---|
| L88 | Graphics/fill/stroke/lineWidth | `this.timers.clear();` | **合法·误报** | 集合/连接/自身方法调用（Set/Map.clear、WebSocket.close、类方法 clear()），非 Graphics 绘制；正则误报 |

#### `ChatStore.ts`

| 行 | API | 原文片段 | 归类 | 理由 |
|---|---|---|---|---|
| L53 | Graphics/fill/stroke/lineWidth | `this.messages.clear();` | **合法·误报** | 集合/连接/自身方法调用（Set/Map.clear、WebSocket.close、类方法 clear()），非 Graphics 绘制；正则误报 |
| L54 | Graphics/fill/stroke/lineWidth | `this.unread.clear();` | **合法·误报** | clear()/close() 非 Graphics 绘制；正则误报 |

#### `CursorManager.ts`

| 行 | API | 原文片段 | 归类 | 理由 |
|---|---|---|---|---|
| L33 | new Vec2/Vec3/Size/Color | `private static location = new Vec2();` | **合法** | 保存鼠标屏幕坐标的 new Vec2()，命中检测状态，非 UI 节点 |
| L50 | Graphics/fill/stroke/lineWidth | `this.targets.clear();` | **合法·误报** | clear()/close() 非 Graphics 绘制；正则误报 |
| L74 | Graphics/fill/stroke/lineWidth | `this.targets.clear();` | **合法·误报** | clear()/close() 非 Graphics 绘制；正则误报 |

#### `DropManager.ts`

| 行 | API | 原文片段 | 归类 | 理由 |
|---|---|---|---|---|
| L153 | Graphics/fill/stroke/lineWidth | `this.items.clear();` | **合法·误报** | 集合/连接/自身方法调用（Set/Map.clear、WebSocket.close、类方法 clear()），非 Graphics 绘制；正则误报 |
| L154 | Graphics/fill/stroke/lineWidth | `this.pendingPicks.clear();` | **合法·误报** | clear()/close() 非 Graphics 绘制；正则误报 |

#### `EffectManager.ts`

| 行 | API | 原文片段 | 归类 | 理由 |
|---|---|---|---|---|
| L136 | direct style assign | `if (record.layer === "under") LayerManager.addToEffectUnderLayer(node);` | **合法** | 特效/状态的世界坐标偏移与 setScale(record.scale) 均来自配置记录（数据驱动），.layer 是渲染层位掩码；逻辑层特效位移，非 UI 样式 |
| L144 | transform set* | `node.setScale(record.scale, record.scale, 1);` | **合法** | 特效/状态的世界坐标偏移与 setScale(record.scale) 均来自配置记录（数据驱动），.layer 是渲染层位掩码；逻辑层特效位移，非 UI 样式 |

#### `GameHelper.ts`

| 行 | API | 原文片段 | 归类 | 理由 |
|---|---|---|---|---|
| L33 | new Vec2/Vec3/Size/Color | `const worldPos = new Vec3();` | **合法** | screenToWorld 坐标换算的 new Vec3，数学，非 UI 节点 |

#### `HoverTipManager.ts`

| 行 | API | 原文片段 | 归类 | 理由 |
|---|---|---|---|---|
| L93 | direct style assign | `this.anchor = null;` | **合法·误报** | this.anchor 是持有 Node 引用的字段赋值，非 node.anchor 锚点样式；正则误报 |
| L136 | direct style assign | `this.anchor = anchor;` | **合法·误报** | this.anchor 是持有 Node 引用的字段赋值，非 node.anchor 锚点样式；正则误报 |

#### `LayerManager.ts`

| 行 | API | 原文片段 | 归类 | 理由 |
|---|---|---|---|---|
| L36 | addComponent/new Node | `static MapLayer: Node = new Node("map_layer");` | **待定** | 渲染层容器空节点（map/drop/game/monster/effect/effect_under/ui_layer），无 UITransform/颜色/字号等任何样式，仅承载 layer 位掩码与分组；可烘进 Game.scene 但需 7 个 @property 引用 + 随场景重建，收益低、风险高（#2276 教训），本轮保留 |
| L38 | addComponent/new Node | `static DropLayer: Node = new Node("drop_layer");` | **待定** | 渲染层容器空节点（map/drop/game/monster/effect/effect_under/ui_layer），无 UITransform/颜色/字号等任何样式，仅承载 layer 位掩码与分组；可烘进 Game.scene 但需 7 个 @property 引用 + 随场景重建，收益低、风险高（#2276 教训），本轮保留 |
| L40 | addComponent/new Node | `static GameLayer: Node = new Node("game_layer");` | **待定** | 渲染层容器空节点（map/drop/game/monster/effect/effect_under/ui_layer），无 UITransform/颜色/字号等任何样式，仅承载 layer 位掩码与分组；可烘进 Game.scene 但需 7 个 @property 引用 + 随场景重建，收益低、风险高（#2276 教训），本轮保留 |
| L42 | addComponent/new Node | `static MonsterLayer: Node = new Node("monster_layer");` | **待定** | 渲染层容器空节点（map/drop/game/monster/effect/effect_under/ui_layer），无 UITransform/颜色/字号等任何样式，仅承载 layer 位掩码与分组；可烘进 Game.scene 但需 7 个 @property 引用 + 随场景重建，收益低、风险高（#2276 教训），本轮保留 |
| L44 | addComponent/new Node | `static EffectLayer: Node = new Node("effect_layer");` | **待定** | 渲染层容器空节点（map/drop/game/monster/effect/effect_under/ui_layer），无 UITransform/颜色/字号等任何样式，仅承载 layer 位掩码与分组；可烘进 Game.scene 但需 7 个 @property 引用 + 随场景重建，收益低、风险高（#2276 教训），本轮保留 |
| L46 | addComponent/new Node | `static EffectUnderLayer: Node = new Node("effect_under_layer");` | **待定** | 渲染层容器空节点（map/drop/game/monster/effect/effect_under/ui_layer），无 UITransform/颜色/字号等任何样式，仅承载 layer 位掩码与分组；可烘进 Game.scene 但需 7 个 @property 引用 + 随场景重建，收益低、风险高（#2276 教训），本轮保留 |
| L48 | addComponent/new Node | `static UILayer: Node = new Node("ui_layer");` | **待定** | 渲染层容器空节点（map/drop/game/monster/effect/effect_under/ui_layer），无 UITransform/颜色/字号等任何样式，仅承载 layer 位掩码与分组；可烘进 Game.scene 但需 7 个 @property 引用 + 随场景重建，收益低、风险高（#2276 教训），本轮保留 |
| L57 | direct style assign | `node.layer = layer;` | **合法** | node.layer 是渲染层位掩码（相机可见性）逻辑，非颜色/字号等视觉样式 |
| L120 | addComponent/new Node | `const node = new Node(name);` | **待定** | 渲染层容器空节点（map/drop/game/monster/effect/effect_under/ui_layer），无 UITransform/颜色/字号等任何样式，仅承载 layer 位掩码与分组；可烘进 Game.scene 但需 7 个 @property 引用 + 随场景重建，收益低、风险高（#2276 教训），本轮保留 |
| L239 | transform set* | `dialog.setSiblingIndex(topIndex);` | **合法** | 弹窗/浮层点击置顶的兄弟序号（z 序）逻辑，非静态几何样式 |
| L257 | transform set* | `if (node.getSiblingIndex() !== last) node.setSiblingIndex(last);` | **合法** | 弹窗/浮层点击置顶的兄弟序号（z 序）逻辑，非静态几何样式 |
| L351 | new Vec2/Vec3/Size/Color | `const screenPoint = camera.worldToScreen(new Vec3(position.x, position.y, positi` | **合法** | worldToScreen 坐标换算的 Vec3，数学，非 UI 节点 |

#### `LeaderboardStore.ts`

| 行 | API | 原文片段 | 归类 | 理由 |
|---|---|---|---|---|
| L66 | Graphics/fill/stroke/lineWidth | `this.states.clear();` | **合法·误报** | 集合/连接/自身方法调用（Set/Map.clear、WebSocket.close、类方法 clear()），非 Graphics 绘制；正则误报 |

#### `MonsterAI.ts`

| 行 | API | 原文片段 | 归类 | 理由 |
|---|---|---|---|---|
| L134 | new Vec2/Vec3/Size/Color | `const direction = Math.abs(offsetX) + Math.abs(offsetY) > 0.5 ? getDirectionByVe` | **合法** | 按位移算朝向的 Vec2 方向向量，数学，非 UI 节点 |

#### `MonsterManager.ts`

| 行 | API | 原文片段 | 归类 | 理由 |
|---|---|---|---|---|
| L149 | Graphics/fill/stroke/lineWidth | `this.monsterMap.clear();` | **合法·误报** | 集合/连接/自身方法调用（Set/Map.clear、WebSocket.close、类方法 clear()），非 Graphics 绘制；正则误报 |
| L150 | Graphics/fill/stroke/lineWidth | `this.instanceIndex.clear();` | **合法·误报** | clear()/close() 非 Graphics 绘制；正则误报 |
| L151 | Graphics/fill/stroke/lineWidth | `this.pendingSpawns.clear();` | **合法·误报** | clear()/close() 非 Graphics 绘制；正则误报 |
| L154 | Graphics/fill/stroke/lineWidth | `this.statusEffects.clear();` | **合法·误报** | clear()/close() 非 Graphics 绘制；正则误报 |
| L428 | transform set* | `effectNode.setScale(scale, scale, 1);` | **合法** | 特效/状态的世界坐标偏移与 setScale(record.scale) 均来自配置记录（数据驱动），.layer 是渲染层位掩码；逻辑层特效位移，非 UI 样式 |
| L457 | transform set* | `effectNode.setPosition(` | **合法** | 特效/状态的世界坐标偏移与 setScale(record.scale) 均来自配置记录（数据驱动），.layer 是渲染层位掩码；逻辑层特效位移，非 UI 样式 |
| L600 | new Vec2/Vec3/Size/Color | `this.enqueueSpawn(entry.monsterKey, new Vec3(entry.x, entry.y), entry.instanceId` | **合法** | 特效/状态的世界坐标偏移与 setScale(record.scale) 均来自配置记录（数据驱动），.layer 是渲染层位掩码；逻辑层特效位移，非 UI 样式 |
| L628 | new Vec2/Vec3/Size/Color | `this.enqueueSpawn(entry.monsterKey, new Vec3(entry.x, entry.y), entry.instanceId` | **合法** | 特效/状态的世界坐标偏移与 setScale(record.scale) 均来自配置记录（数据驱动），.layer 是渲染层位掩码；逻辑层特效位移，非 UI 样式 |

#### `OtherPlayerManager.ts`

| 行 | API | 原文片段 | 归类 | 理由 |
|---|---|---|---|---|
| L374 | direct style assign | `if (label) label.color = getRelationColor(relation);` | **合法** | getRelationColor(relation) 数据驱动的关系名色（队友金/敌人红等），合法的数据驱动状态色 |
| L404 | transform set* | `if (dx !== 0 \|\| dy !== 0) view.node.setPosition(sampled.x, sampled.y, current.z)` | **合法** | 远端玩家插值世界坐标 setPosition、朝向 Vec2、出手落点 Vec3，逻辑层坐标，非 UI 节点 |
| L416 | new Vec2/Vec3/Size/Color | `const direction = getDirectionByVector(new Vec2(dx, dy));` | **合法** | 远端玩家插值世界坐标 setPosition、朝向 Vec2、出手落点 Vec3，逻辑层坐标，非 UI 节点 |
| L539 | new Vec2/Vec3/Size/Color | `direction = getDirectionByVector(new Vec2(to.x - from.x, to.y - from.y));` | **合法** | 远端玩家插值世界坐标 setPosition、朝向 Vec2、出手落点 Vec3，逻辑层坐标，非 UI 节点 |
| L588 | new Vec2/Vec3/Size/Color | `return new Vec3(action.x, action.y, 0);` | **合法** | 远端玩家插值世界坐标 setPosition、朝向 Vec2、出手落点 Vec3，逻辑层坐标，非 UI 节点 |
| L737 | transform set* | `node.setPosition(entry.x, entry.y);` | **合法** | 远端玩家插值世界坐标 setPosition、朝向 Vec2、出手落点 Vec3，逻辑层坐标，非 UI 节点 |
| L740 | addComponent/new Node | `const collider = node.addComponent(CircleCollider2D);` | **合法** | CircleCollider2D 物理命中盒（PVP 攻击距离判定），非 UI 组件 |
| L852 | direct style assign | `if (label) label.color = getRelationColor(relation);` | **合法** | getRelationColor(relation) 数据驱动的关系名色（队友金/敌人红等），合法的数据驱动状态色 |

#### `QuestNpcMarks.ts`

| 行 | API | 原文片段 | 归类 | 理由 |
|---|---|---|---|---|
| L9 | new Vec2/Vec3/Size/Color | `offset: new Vec2(0, 181),` | **合法** | NPC 头顶标记的世界坐标偏移 Vec2/Vec3；字号/两态色/文本框已烘 QuestNpcMark.prefab，逻辑坐标，非 UI 节点 |
| L51 | new Vec2/Vec3/Size/Color | `node.setWorldPosition(new Vec3(origin.x + MARK.offset.x, origin.y + MARK.offset.` | **合法** | NPC 头顶标记的世界坐标偏移 Vec2/Vec3；字号/两态色/文本框已烘 QuestNpcMark.prefab，逻辑坐标，非 UI 节点 |

#### `QuestStore.ts`

| 行 | API | 原文片段 | 归类 | 理由 |
|---|---|---|---|---|
| L54 | Graphics/fill/stroke/lineWidth | `this.states.clear();` | **合法·误报** | 集合/连接/自身方法调用（Set/Map.clear、WebSocket.close、类方法 clear()），非 Graphics 绘制；正则误报 |

#### `RouteIndicator.ts`

| 行 | API | 原文片段 | 归类 | 理由 |
|---|---|---|---|---|
| L1 | Graphics/fill/stroke/lineWidth | `import { Graphics, instantiate, isValid, Node, Prefab, UITransform, Vec2, Vec3 }` | **合法** | 世界→地图本地坐标换算 Vec2/Vec3 + 动态路线绘制层（RouteLine.prefab 承载）；点线随数据现算，非静态样式 |
| L25 | Graphics/fill/stroke/lineWidth | `private static graphics: Graphics \| null = null;` | **合法** | 世界→地图本地坐标换算 Vec2/Vec3 + 动态路线绘制层（RouteLine.prefab 承载）；点线随数据现算，非静态样式 |
| L41 | Graphics/fill/stroke/lineWidth | `this.clear();` | **合法·误报** | 集合/连接/自身方法调用（Set/Map.clear、WebSocket.close、类方法 clear()），非 Graphics 绘制；正则误报 |
| L50 | new Vec2/Vec3/Size/Color | `const worldPoints: Vec2[] = [new Vec2(position.x, position.y), ...route];` | **合法** | 世界→地图本地坐标换算 Vec2/Vec3 + 动态路线绘制层（RouteLine.prefab 承载）；点线随数据现算，非静态样式 |
| L74 | Graphics/fill/stroke/lineWidth | `private static ensureGraphics(map: Node): Graphics {` | **合法** | 世界→地图本地坐标换算 Vec2/Vec3 + 动态路线绘制层（RouteLine.prefab 承载）；点线随数据现算，非静态样式 |
| L87 | Graphics/fill/stroke/lineWidth | `private static mountPrefab(map: Node): Graphics {` | **合法** | 世界→地图本地坐标换算 Vec2/Vec3 + 动态路线绘制层（RouteLine.prefab 承载）；点线随数据现算，非静态样式 |
| L94 | Graphics/fill/stroke/lineWidth | `const graphics = node.getComponent(Graphics);` | **合法** | 世界→地图本地坐标换算 Vec2/Vec3 + 动态路线绘制层（RouteLine.prefab 承载）；点线随数据现算，非静态样式 |
| L95 | Graphics/fill/stroke/lineWidth | `if (!graphics) throw new Error("[route-indicator] RouteLine.prefab 缺 Graphics 组件` | **合法** | 世界→地图本地坐标换算 Vec2/Vec3 + 动态路线绘制层（RouteLine.prefab 承载）；点线随数据现算，非静态样式 |
| L103 | Graphics/fill/stroke/lineWidth | `if (graphics && isValid(graphics.node)) graphics.clear();` | **合法** | Graphics.clear() 清空动态路线绘制层（RouteLine.prefab 承载，点线随数据现算），非静态样式 |
| L114 | new Vec2/Vec3/Size/Color | `const local = transform.convertToNodeSpaceAR(new Vec3(point.x, point.y, 0), new ` | **合法** | 世界→地图本地坐标换算 Vec2/Vec3 + 动态路线绘制层（RouteLine.prefab 承载）；点线随数据现算，非静态样式 |
| L115 | new Vec2/Vec3/Size/Color | `return new Vec2(local.x, local.y);` | **合法** | 世界→地图本地坐标换算 Vec2/Vec3 + 动态路线绘制层（RouteLine.prefab 承载）；点线随数据现算，非静态样式 |
| L118 | new Vec2/Vec3/Size/Color | `return new Vec2(point.x - origin.x, point.y - origin.y);` | **合法** | 世界→地图本地坐标换算 Vec2/Vec3 + 动态路线绘制层（RouteLine.prefab 承载）；点线随数据现算，非静态样式 |

#### `SoundManager.ts`

| 行 | API | 原文片段 | 归类 | 理由 |
|---|---|---|---|---|
| L206 | addComponent/new Node | `const node = new Node("sound_manager");` | **合法** | 常驻 AudioSource 载体的 new Node + addComponent(AudioSource)，音频逻辑节点，非 UI 样式 |
| L210 | addComponent/new Node | `this.music = node.addComponent(AudioSource);` | **合法** | 常驻 AudioSource 载体的 new Node + addComponent(AudioSource)，音频逻辑节点，非 UI 样式 |
| L214 | addComponent/new Node | `this.loop = node.addComponent(AudioSource);` | **合法** | 常驻 AudioSource 载体的 new Node + addComponent(AudioSource)，音频逻辑节点，非 UI 样式 |
| L218 | addComponent/new Node | `this.sfx = node.addComponent(AudioSource);` | **合法** | 常驻 AudioSource 载体的 new Node + addComponent(AudioSource)，音频逻辑节点，非 UI 样式 |

#### `StatusEffectLayer.ts`

| 行 | API | 原文片段 | 归类 | 理由 |
|---|---|---|---|---|
| L70 | direct style assign | `if (record.layer === "under") LayerManager.addToEffectUnderLayer(node);` | **合法** | 特效/状态的世界坐标偏移与 setScale(record.scale) 均来自配置记录（数据驱动），.layer 是渲染层位掩码；逻辑层特效位移，非 UI 样式 |
| L73 | transform set* | `node.setScale(scale, scale, 1);` | **合法** | 特效/状态的世界坐标偏移与 setScale(record.scale) 均来自配置记录（数据驱动），.layer 是渲染层位掩码；逻辑层特效位移，非 UI 样式 |

#### `StatusManager.ts`

| 行 | API | 原文片段 | 归类 | 理由 |
|---|---|---|---|---|
| L198 | Graphics/fill/stroke/lineWidth | `this.expireAt.clear();` | **合法·误报** | 集合/连接/自身方法调用（Set/Map.clear、WebSocket.close、类方法 clear()），非 Graphics 绘制；正则误报 |

#### `StorageManager.ts`

| 行 | API | 原文片段 | 归类 | 理由 |
|---|---|---|---|---|
| L52 | Graphics/fill/stroke/lineWidth | `static clear() { RoleCache.clear(); }` | **合法·误报** | 集合/连接/自身方法调用（Set/Map.clear、WebSocket.close、类方法 clear()），非 Graphics 绘制；正则误报 |

#### `storage/item-cooldown.ts`

| 行 | API | 原文片段 | 归类 | 理由 |
|---|---|---|---|---|
| L50 | Graphics/fill/stroke/lineWidth | `ItemCooldowns.until.clear();` | **合法·误报** | clear()/close() 非 Graphics 绘制；正则误报 |

#### `storage/role-cache.ts`

| 行 | API | 原文片段 | 归类 | 理由 |
|---|---|---|---|---|
| L62 | Graphics/fill/stroke/lineWidth | `ItemCooldowns.clear();` | **合法·误报** | clear()/close() 非 Graphics 绘制；正则误报 |
| L189 | Graphics/fill/stroke/lineWidth | `Session.clear();` | **合法·误报** | 集合/连接/自身方法调用（Set/Map.clear、WebSocket.close、类方法 clear()），非 Graphics 绘制；正则误报 |

## 四、逐条判别（utils）

```文字
utils：17 文件 / 94 行；合法 79、误报 5、需收敛·已收敛 10、待定 0
```

#### `battle/BattleMath.ts`

| 行 | API | 原文片段 | 归类 | 理由 |
|---|---|---|---|---|
| L62 | new Vec2/Vec3/Size/Color | `return new Vec2(Math.cos(angle), Math.sin(angle));` | **合法** | 战斗数学：八方向单位向量/朝向计算的 Vec2，纯函数，非 UI 节点 |
| L73 | new Vec2/Vec3/Size/Color | `return getDirectionByVector(new Vec2(deltaX, deltaY));` | **合法** | 战斗数学：八方向单位向量/朝向计算的 Vec2，纯函数，非 UI 节点 |

#### `cursor/CursorPainter.ts`

| 行 | API | 原文片段 | 归类 | 理由 |
|---|---|---|---|---|
| L39 | direct style assign | `canvas.width = style.size;` | **合法** | Web Canvas2D（document.createElement('canvas')）按 configs/cursor 生成 CSS cursor PNG；lineWidth/arc/fill/stroke 是 CanvasRenderingContext2D API、canvas.width/height 是 DOM 属性，非 Cocos UI，无 prefab 可烘 |
| L40 | direct style assign | `canvas.height = style.size;` | **合法** | Web Canvas2D（document.createElement('canvas')）按 configs/cursor 生成 CSS cursor PNG；lineWidth/arc/fill/stroke 是 CanvasRenderingContext2D API、canvas.width/height 是 DOM 属性，非 Cocos UI，无 prefab 可烘 |
| L88 | Graphics/fill/stroke/lineWidth | `ctx.lineWidth = ARROW_LINE_WIDTH;` | **合法** | Web Canvas2D（document.createElement('canvas')）按 configs/cursor 生成 CSS cursor PNG；lineWidth/arc/fill/stroke 是 CanvasRenderingContext2D API、canvas.width/height 是 DOM 属性，非 Cocos UI，无 prefab 可烘 |
| L90 | Graphics/fill/stroke/lineWidth | `ctx.moveTo(3, 2);` | **合法** | Web Canvas2D（document.createElement('canvas')）按 configs/cursor 生成 CSS cursor PNG；lineWidth/arc/fill/stroke 是 CanvasRenderingContext2D API、canvas.width/height 是 DOM 属性，非 Cocos UI，无 prefab 可烘 |
| L91 | Graphics/fill/stroke/lineWidth | `ctx.lineTo(3, 24);` | **合法** | Web Canvas2D（document.createElement('canvas')）按 configs/cursor 生成 CSS cursor PNG；lineWidth/arc/fill/stroke 是 CanvasRenderingContext2D API、canvas.width/height 是 DOM 属性，非 Cocos UI，无 prefab 可烘 |
| L92 | Graphics/fill/stroke/lineWidth | `ctx.lineTo(8.5, 19);` | **合法** | Web Canvas2D（document.createElement('canvas')）按 configs/cursor 生成 CSS cursor PNG；lineWidth/arc/fill/stroke 是 CanvasRenderingContext2D API、canvas.width/height 是 DOM 属性，非 Cocos UI，无 prefab 可烘 |
| L93 | Graphics/fill/stroke/lineWidth | `ctx.lineTo(12, 27.5);` | **合法** | Web Canvas2D（document.createElement('canvas')）按 configs/cursor 生成 CSS cursor PNG；lineWidth/arc/fill/stroke 是 CanvasRenderingContext2D API、canvas.width/height 是 DOM 属性，非 Cocos UI，无 prefab 可烘 |
| L94 | Graphics/fill/stroke/lineWidth | `ctx.lineTo(15.5, 26);` | **合法** | Web Canvas2D（document.createElement('canvas')）按 configs/cursor 生成 CSS cursor PNG；lineWidth/arc/fill/stroke 是 CanvasRenderingContext2D API、canvas.width/height 是 DOM 属性，非 Cocos UI，无 prefab 可烘 |
| L95 | Graphics/fill/stroke/lineWidth | `ctx.lineTo(12, 17.6);` | **合法** | Web Canvas2D（document.createElement('canvas')）按 configs/cursor 生成 CSS cursor PNG；lineWidth/arc/fill/stroke 是 CanvasRenderingContext2D API、canvas.width/height 是 DOM 属性，非 Cocos UI，无 prefab 可烘 |
| L96 | Graphics/fill/stroke/lineWidth | `ctx.lineTo(19, 17.6);` | **合法** | Web Canvas2D（document.createElement('canvas')）按 configs/cursor 生成 CSS cursor PNG；lineWidth/arc/fill/stroke 是 CanvasRenderingContext2D API、canvas.width/height 是 DOM 属性，非 Cocos UI，无 prefab 可烘 |
| L98 | Graphics/fill/stroke/lineWidth | `ctx.fill();` | **合法** | Web Canvas2D（document.createElement('canvas')）按 configs/cursor 生成 CSS cursor PNG；lineWidth/arc/fill/stroke 是 CanvasRenderingContext2D API、canvas.width/height 是 DOM 属性，非 Cocos UI，无 prefab 可烘 |
| L99 | Graphics/fill/stroke/lineWidth | `ctx.stroke();` | **合法** | Web Canvas2D（document.createElement('canvas')）按 configs/cursor 生成 CSS cursor PNG；lineWidth/arc/fill/stroke 是 CanvasRenderingContext2D API、canvas.width/height 是 DOM 属性，非 Cocos UI，无 prefab 可烘 |
| L104 | Graphics/fill/stroke/lineWidth | `const lineWidth = Math.max(1.4, radius * 0.4);` | **合法** | Web Canvas2D（document.createElement('canvas')）按 configs/cursor 生成 CSS cursor PNG；lineWidth/arc/fill/stroke 是 CanvasRenderingContext2D API、canvas.width/height 是 DOM 属性，非 Cocos UI，无 prefab 可烘 |
| L105 | Graphics/fill/stroke/lineWidth | `const tickInner = radius + lineWidth * 0.4;` | **合法** | Web Canvas2D（document.createElement('canvas')）按 configs/cursor 生成 CSS cursor PNG；lineWidth/arc/fill/stroke 是 CanvasRenderingContext2D API、canvas.width/height 是 DOM 属性，非 Cocos UI，无 prefab 可烘 |
| L106 | Graphics/fill/stroke/lineWidth | `const tickOuter = radius + lineWidth * 1.6;` | **合法** | Web Canvas2D（document.createElement('canvas')）按 configs/cursor 生成 CSS cursor PNG；lineWidth/arc/fill/stroke 是 CanvasRenderingContext2D API、canvas.width/height 是 DOM 属性，非 Cocos UI，无 prefab 可烘 |
| L107 | Graphics/fill/stroke/lineWidth | `ctx.lineWidth = lineWidth;` | **合法** | Web Canvas2D（document.createElement('canvas')）按 configs/cursor 生成 CSS cursor PNG；lineWidth/arc/fill/stroke 是 CanvasRenderingContext2D API、canvas.width/height 是 DOM 属性，非 Cocos UI，无 prefab 可烘 |
| L110 | Graphics/fill/stroke/lineWidth | `ctx.arc(centerX, centerY, radius, 0, Math.PI * 2);` | **合法** | Web Canvas2D（document.createElement('canvas')）按 configs/cursor 生成 CSS cursor PNG；lineWidth/arc/fill/stroke 是 CanvasRenderingContext2D API、canvas.width/height 是 DOM 属性，非 Cocos UI，无 prefab 可烘 |
| L111 | Graphics/fill/stroke/lineWidth | `ctx.stroke();` | **合法** | Web Canvas2D（document.createElement('canvas')）按 configs/cursor 生成 CSS cursor PNG；lineWidth/arc/fill/stroke 是 CanvasRenderingContext2D API、canvas.width/height 是 DOM 属性，非 Cocos UI，无 prefab 可烘 |
| L121 | Graphics/fill/stroke/lineWidth | `ctx.moveTo(centerX + dx * tickInner, centerY + dy * tickInner);` | **合法** | Web Canvas2D（document.createElement('canvas')）按 configs/cursor 生成 CSS cursor PNG；lineWidth/arc/fill/stroke 是 CanvasRenderingContext2D API、canvas.width/height 是 DOM 属性，非 Cocos UI，无 prefab 可烘 |
| L122 | Graphics/fill/stroke/lineWidth | `ctx.lineTo(centerX + dx * tickOuter, centerY + dy * tickOuter);` | **合法** | Web Canvas2D（document.createElement('canvas')）按 configs/cursor 生成 CSS cursor PNG；lineWidth/arc/fill/stroke 是 CanvasRenderingContext2D API、canvas.width/height 是 DOM 属性，非 Cocos UI，无 prefab 可烘 |
| L124 | Graphics/fill/stroke/lineWidth | `ctx.stroke();` | **合法** | Web Canvas2D（document.createElement('canvas')）按 configs/cursor 生成 CSS cursor PNG；lineWidth/arc/fill/stroke 是 CanvasRenderingContext2D API、canvas.width/height 是 DOM 属性，非 Cocos UI，无 prefab 可烘 |
| L127 | Graphics/fill/stroke/lineWidth | `ctx.arc(centerX, centerY, Math.max(1, radius * 0.3), 0, Math.PI * 2);` | **合法** | Web Canvas2D（document.createElement('canvas')）按 configs/cursor 生成 CSS cursor PNG；lineWidth/arc/fill/stroke 是 CanvasRenderingContext2D API、canvas.width/height 是 DOM 属性，非 Cocos UI，无 prefab 可烘 |
| L128 | Graphics/fill/stroke/lineWidth | `ctx.fill();` | **合法** | Web Canvas2D（document.createElement('canvas')）按 configs/cursor 生成 CSS cursor PNG；lineWidth/arc/fill/stroke 是 CanvasRenderingContext2D API、canvas.width/height 是 DOM 属性，非 Cocos UI，无 prefab 可烘 |

#### `input/DomInputOverlay.ts`

| 行 | API | 原文片段 | 归类 | 理由 |
|---|---|---|---|---|
| L103 | new Vec2/Vec3/Size/Color | `const bottomLeft = Vec3.transformMat4(new Vec3(), new Vec3(-trans.anchorX * widt` | **合法** | 引擎 DOM input 覆盖层的 CSS 定位（style.setProperty 'font-size'/padding 等）+ Vec3.transformMat4 坐标换算，非 Cocos UI 节点，无 prefab 可烘 |
| L104 | new Vec2/Vec3/Size/Color | `const topRight = Vec3.transformMat4(new Vec3(), new Vec3((1 - trans.anchorX) * w` | **合法** | 引擎 DOM input 覆盖层的 CSS 定位（style.setProperty 'font-size'/padding 等）+ Vec3.transformMat4 坐标换算，非 Cocos UI 节点，无 prefab 可烘 |
| L128 | layout cellSize/spacing/padding | `style.setProperty("padding", "0", "important");` | **合法** | 引擎 DOM input 覆盖层的 CSS 定位（style.setProperty 'font-size'/padding 等）+ Vec3.transformMat4 坐标换算，非 Cocos UI 节点，无 prefab 可烘 |
| L142 | font/align/overflow | `const fontSize = Math.max(editBox.textLabel.fontSize * Math.abs(editBox.node.get` | **合法** | 引擎 DOM input 覆盖层的 CSS 定位（style.setProperty 'font-size'/padding 等）+ Vec3.transformMat4 坐标换算，非 Cocos UI 节点，无 prefab 可烘 |
| L143 | font/align/overflow | `style.setProperty("font-size", `${fontSize}px`, "important");` | **合法** | 引擎 DOM input 覆盖层的 CSS 定位（style.setProperty 'font-size'/padding 等）+ Vec3.transformMat4 坐标换算，非 Cocos UI 节点，无 prefab 可烘 |

#### `input/ShortcutSlotDragVisual.ts`

| 行 | API | 原文片段 | 归类 | 理由 |
|---|---|---|---|---|
| L38 | new Vec2/Vec3/Size/Color | `GameUiHelper.followScreenPoint(this.ghost, new Vec3(point.x, point.y, 0));` | **合法** | 把屏幕指针点传给 followScreenPoint 的 Vec3；DYNAMIC_CONTENT 白名单，本类不建 UI、不写尺寸颜色 |

#### `layout/ScreenLayout.ts`

| 行 | API | 原文片段 | 归类 | 理由 |
|---|---|---|---|---|
| L28 | new Vec2/Vec3/Size/Color | `export const designResolution = new Size(1920, 1080);` | **合法** | 设计分辨率常量 new Size 与浮层贴边坐标 new Vec2，纯算术，非 UI 节点 |
| L90 | new Vec2/Vec3/Size/Color | `return new Vec2(x, y);` | **合法** | 设计分辨率常量 new Size 与浮层贴边坐标 new Vec2，纯算术，非 UI 节点 |

#### `layout/npcLabelLayout.ts`

| 行 | API | 原文片段 | 归类 | 理由 |
|---|---|---|---|---|
| L30 | font/align/overflow | `fontSize: number;` | **合法** | fontSize 是纯函数入参接口 NpcLabelStyle 的字段名，非 Label.fontSize 写入 |
| L71 | font/align/overflow | `return Math.min(style.boxWidth, label.length * style.fontSize + style.outlineWid` | **合法** | fontSize 是纯函数入参接口 NpcLabelStyle 的字段名，非 Label.fontSize 写入 |

#### `map/MapPointMath.ts`

| 行 | API | 原文片段 | 归类 | 理由 |
|---|---|---|---|---|
| L31 | new Vec2/Vec3/Size/Color | `return new Size(mapSize.width * tileSize.width, mapSize.height * tileSize.height` | **合法** | 地图像素尺寸计算 new Size，纯函数，非 UI 节点 |

#### `map/PathGrid.ts`

| 行 | API | 原文片段 | 归类 | 理由 |
|---|---|---|---|---|
| L93 | layout cellSize/spacing/padding | `private readonly cellSize: number;` | **合法** | A* 寻路网格：cellSize 字段与网格坐标 Vec2，数学/网格坐标，非 UI 节点 |
| L125 | layout cellSize/spacing/padding | `constructor(bounds: Rect, cellSize: number, clearance: number, staticRects: Rect` | **合法** | A* 寻路网格：cellSize 字段与网格坐标 Vec2，数学/网格坐标，非 UI 节点 |
| L128 | layout cellSize/spacing/padding | `this.cellSize = cellSize;` | **合法** | A* 寻路网格：cellSize 字段与网格坐标 Vec2，数学/网格坐标，非 UI 节点 |
| L129 | layout cellSize/spacing/padding | `this.cols = Math.max(1, Math.ceil(bounds.width / cellSize));` | **合法** | A* 寻路网格：cellSize 字段与网格坐标 Vec2，数学/网格坐标，非 UI 节点 |
| L130 | layout cellSize/spacing/padding | `this.rows = Math.max(1, Math.ceil(bounds.height / cellSize));` | **合法** | A* 寻路网格：cellSize 字段与网格坐标 Vec2，数学/网格坐标，非 UI 节点 |
| L131 | layout cellSize/spacing/padding | `this.losStep = cellSize / 2;` | **合法** | A* 寻路网格：cellSize 字段与网格坐标 Vec2，数学/网格坐标，非 UI 节点 |
| L137 | Graphics/fill/stroke/lineWidth | `this.walkable.fill(1);` | **合法·误报** | Uint8Array.fill(1) 填充可走格数组，非 Graphics.fill 绘制；正则误报 |
| L231 | layout cellSize/spacing/padding | `const startCol = Math.max(0, Math.ceil((rect.x - this.originX) / this.cellSize -` | **合法** | A* 寻路网格：cellSize 字段与网格坐标 Vec2，数学/网格坐标，非 UI 节点 |
| L232 | layout cellSize/spacing/padding | `const endCol = Math.min(this.cols - 1, Math.floor((rect.x + rect.width - this.or` | **合法** | A* 寻路网格：cellSize 字段与网格坐标 Vec2，数学/网格坐标，非 UI 节点 |
| L233 | layout cellSize/spacing/padding | `const startRow = Math.max(0, Math.ceil((rect.y - this.originY) / this.cellSize -` | **合法** | A* 寻路网格：cellSize 字段与网格坐标 Vec2，数学/网格坐标，非 UI 节点 |
| L234 | layout cellSize/spacing/padding | `const endRow = Math.min(this.rows - 1, Math.floor((rect.y + rect.height - this.o` | **合法** | A* 寻路网格：cellSize 字段与网格坐标 Vec2，数学/网格坐标，非 UI 节点 |
| L257 | layout cellSize/spacing/padding | `const startCol = Math.max(0, Math.ceil((minX - this.originX) / this.cellSize - 0` | **合法** | A* 寻路网格：cellSize 字段与网格坐标 Vec2，数学/网格坐标，非 UI 节点 |
| L258 | layout cellSize/spacing/padding | `const endCol = Math.min(this.cols - 1, Math.floor((maxX - this.originX) / this.c` | **合法** | A* 寻路网格：cellSize 字段与网格坐标 Vec2，数学/网格坐标，非 UI 节点 |
| L259 | layout cellSize/spacing/padding | `const startRow = Math.max(0, Math.ceil((minY - this.originY) / this.cellSize - 0` | **合法** | A* 寻路网格：cellSize 字段与网格坐标 Vec2，数学/网格坐标，非 UI 节点 |
| L260 | layout cellSize/spacing/padding | `const endRow = Math.min(this.rows - 1, Math.floor((maxY - this.originY) / this.c` | **合法** | A* 寻路网格：cellSize 字段与网格坐标 Vec2，数学/网格坐标，非 UI 节点 |
| L263 | layout cellSize/spacing/padding | `const cx = this.originX + (col + 0.5) * this.cellSize;` | **合法** | A* 寻路网格：cellSize 字段与网格坐标 Vec2，数学/网格坐标，非 UI 节点 |
| L264 | layout cellSize/spacing/padding | `const cy = this.originY + (row + 0.5) * this.cellSize;` | **合法** | A* 寻路网格：cellSize 字段与网格坐标 Vec2，数学/网格坐标，非 UI 节点 |
| L280 | layout cellSize/spacing/padding | `const col = Math.floor((x - this.originX) / this.cellSize);` | **合法** | A* 寻路网格：cellSize 字段与网格坐标 Vec2，数学/网格坐标，非 UI 节点 |
| L281 | layout cellSize/spacing/padding | `const row = Math.floor((y - this.originY) / this.cellSize);` | **合法** | A* 寻路网格：cellSize 字段与网格坐标 Vec2，数学/网格坐标，非 UI 节点 |
| L288 | new Vec2/Vec3/Size/Color | `return new Vec2(this.originX + (cell.col + 0.5) * this.cellSize, this.originY + ` | **合法** | A* 寻路网格：cellSize 字段与网格坐标 Vec2，数学/网格坐标，非 UI 节点 |
| L288 | layout cellSize/spacing/padding | `return new Vec2(this.originX + (cell.col + 0.5) * this.cellSize, this.originY + ` | **合法** | A* 寻路网格：cellSize 字段与网格坐标 Vec2，数学/网格坐标，非 UI 节点 |

#### `map/teleportAction.ts`

| 行 | API | 原文片段 | 归类 | 理由 |
|---|---|---|---|---|
| L60 | new Vec2/Vec3/Size/Color | `const accepted = AutoBattle.requestMoveToNear(new Vec2(target.wx, target.wy), ne` | **合法** | 传送走近判定的世界坐标 Vec2，逻辑坐标，非 UI 节点 |

#### `net/ApiModels.ts`

| 行 | API | 原文片段 | 归类 | 理由 |
|---|---|---|---|---|
| L3530 | font/align/overflow | `result: "picked" \| "expired" \| "overflow" \| "restart_lost";` | **合法** | 服务端 DTO 镜像字段/联合字面量（cellSize、overflow），生成物，非运行时样式写入 |
| L3616 | font/align/overflow | `result: "picked" \| "expired" \| "overflow" \| "restart_lost";` | **合法** | 服务端 DTO 镜像字段/联合字面量（cellSize、overflow），生成物，非运行时样式写入 |
| L10256 | layout cellSize/spacing/padding | `cellSize: number;` | **合法** | 服务端 DTO 镜像字段/联合字面量（cellSize、overflow），生成物，非运行时样式写入 |
| L10774 | layout cellSize/spacing/padding | `cellSize?: number;` | **合法** | 服务端 DTO 镜像字段/联合字面量（cellSize、overflow），生成物，非运行时样式写入 |
| L11076 | layout cellSize/spacing/padding | `cellSize: number;` | **合法** | 服务端 DTO 镜像字段/联合字面量（cellSize、overflow），生成物，非运行时样式写入 |
| L11095 | layout cellSize/spacing/padding | `cellSize?: number;` | **合法** | 服务端 DTO 镜像字段/联合字面量（cellSize、overflow），生成物，非运行时样式写入 |
| L13062 | font/align/overflow | `overflow: MapSpawnAreaOverflow;` | **合法** | 服务端 DTO 镜像字段/联合字面量（cellSize、overflow），生成物，非运行时样式写入 |
| L15779 | font/align/overflow | `result?: "picked" \| "expired" \| "overflow" \| "restart_lost";` | **合法** | 服务端 DTO 镜像字段/联合字面量（cellSize、overflow），生成物，非运行时样式写入 |

#### `net/CombatChannel.ts`

| 行 | API | 原文片段 | 归类 | 理由 |
|---|---|---|---|---|
| L228 | font/align/overflow | `reason: "picked" \| "expired" \| "overflow";` | **合法** | 帧载荷类型联合字面量 'overflow'，非样式写入 |

#### `net/NetDiagnostics.ts`

| 行 | API | 原文片段 | 归类 | 理由 |
|---|---|---|---|---|
| L84 | addComponent/new Node | `const node = new Node("net_diagnostics");` | **需收敛·已收敛** | 调试 HUD 运行时 new Node + addComponent(UITransform/Label) + 静态 fontSize18/lineHeight22/color/setPosition；#2284 已烘 NetDiagnostics.prefab，缺件 fail-fast，TS 只写动态 label.string |
| L87 | transform set* | `node.setPosition(at.x, at.y, 0);` | **需收敛·已收敛** | 调试 HUD 运行时 new Node + addComponent(UITransform/Label) + 静态 fontSize18/lineHeight22/color/setPosition；#2284 已烘 NetDiagnostics.prefab，缺件 fail-fast，TS 只写动态 label.string |
| L88 | addComponent/new Node | `node.addComponent(UITransform);` | **需收敛·已收敛** | 调试 HUD 运行时 new Node + addComponent(UITransform/Label) + 静态 fontSize18/lineHeight22/color/setPosition；#2284 已烘 NetDiagnostics.prefab，缺件 fail-fast，TS 只写动态 label.string |
| L89 | addComponent/new Node | `const label = node.addComponent(Label);` | **需收敛·已收敛** | 调试 HUD 运行时 new Node + addComponent(UITransform/Label) + 静态 fontSize18/lineHeight22/color/setPosition；#2284 已烘 NetDiagnostics.prefab，缺件 fail-fast，TS 只写动态 label.string |
| L92 | direct style assign | `label.fontSize = 18;` | **需收敛·已收敛** | 调试 HUD 运行时 new Node + addComponent(UITransform/Label) + 静态 fontSize18/lineHeight22/color/setPosition；#2284 已烘 NetDiagnostics.prefab，缺件 fail-fast，TS 只写动态 label.string |
| L92 | font/align/overflow | `label.fontSize = 18;` | **需收敛·已收敛** | 调试 HUD 运行时 new Node + addComponent(UITransform/Label) + 静态 fontSize18/lineHeight22/color/setPosition；#2284 已烘 NetDiagnostics.prefab，缺件 fail-fast，TS 只写动态 label.string |
| L93 | font/align/overflow | `label.lineHeight = 22;` | **需收敛·已收敛** | 调试 HUD 运行时 new Node + addComponent(UITransform/Label) + 静态 fontSize18/lineHeight22/color/setPosition；#2284 已烘 NetDiagnostics.prefab，缺件 fail-fast，TS 只写动态 label.string |
| L94 | direct style assign | `label.color = new Color(120, 200, 255, 230);` | **需收敛·已收敛** | 调试 HUD 运行时 new Node + addComponent(UITransform/Label) + 静态 fontSize18/lineHeight22/color/setPosition；#2284 已烘 NetDiagnostics.prefab，缺件 fail-fast，TS 只写动态 label.string |
| L94 | new Vec2/Vec3/Size/Color | `label.color = new Color(120, 200, 255, 230);` | **需收敛·已收敛** | 调试 HUD 运行时 new Node + addComponent(UITransform/Label) + 静态 fontSize18/lineHeight22/color/setPosition；#2284 已烘 NetDiagnostics.prefab，缺件 fail-fast，TS 只写动态 label.string |
| L119 | new Vec2/Vec3/Size/Color | `return new Vec2(-width / 2 + 12, height / 2 - 16);` | **需收敛·已收敛** | 调试 HUD 运行时 new Node + addComponent(UITransform/Label) + 静态 fontSize18/lineHeight22/color/setPosition；#2284 已烘 NetDiagnostics.prefab，缺件 fail-fast，TS 只写动态 label.string |

#### `net/NetworkSetup.ts`

| 行 | API | 原文片段 | 归类 | 理由 |
|---|---|---|---|---|
| L19 | Graphics/fill/stroke/lineWidth | `Session.clear();` | **合法·误报** | 集合/连接/自身方法调用（Set/Map.clear、WebSocket.close、类方法 clear()），非 Graphics 绘制；正则误报 |

#### `net/RealtimeClient.ts`

| 行 | API | 原文片段 | 归类 | 理由 |
|---|---|---|---|---|
| L315 | Graphics/fill/stroke/lineWidth | `state.socket.close(1000);` | **合法·误报** | 集合/连接/自身方法调用（Set/Map.clear、WebSocket.close、类方法 clear()），非 Graphics 绘制；正则误报 |
| L334 | Graphics/fill/stroke/lineWidth | `socket.close(1000);` | **合法·误报** | 集合/连接/自身方法调用（Set/Map.clear、WebSocket.close、类方法 clear()），非 Graphics 绘制；正则误报 |
| L851 | Graphics/fill/stroke/lineWidth | `socket.close();` | **合法·误报** | 集合/连接/自身方法调用（Set/Map.clear、WebSocket.close、类方法 clear()），非 Graphics 绘制；正则误报 |

#### `physics/MonsterCollider.ts`

| 行 | API | 原文片段 | 归类 | 理由 |
|---|---|---|---|---|
| L19 | addComponent/new Node | `const rigidBody = node.addComponent(RigidBody2D);` | **合法** | RigidBody2D/BoxCollider2D/PolygonCollider2D 物理组件与碰撞盒 Vec2，物理逻辑，非 UI 样式 |
| L21 | addComponent/new Node | `const collider = node.addComponent(BoxCollider2D);` | **合法** | RigidBody2D/BoxCollider2D/PolygonCollider2D 物理组件与碰撞盒 Vec2，物理逻辑，非 UI 样式 |
| L24 | new Vec2/Vec3/Size/Color | `collider.offset = new Vec2(0, size.height / 2);` | **合法** | RigidBody2D/BoxCollider2D/PolygonCollider2D 物理组件与碰撞盒 Vec2，物理逻辑，非 UI 样式 |

#### `physics/MoveBlocking.ts`

| 行 | API | 原文片段 | 归类 | 理由 |
|---|---|---|---|---|
| L53 | new Vec2/Vec3/Size/Color | `const horizontal = new Vec2(delta.x, 0);` | **合法** | 移动阻挡的包围盒/速度 Vec2，物理数学，非 UI 样式 |
| L55 | new Vec2/Vec3/Size/Color | `const vertical = new Vec2(0, delta.y);` | **合法** | 移动阻挡的包围盒/速度 Vec2，物理数学，非 UI 样式 |
| L57 | new Vec2/Vec3/Size/Color | `return new Vec2();` | **合法** | 移动阻挡的包围盒/速度 Vec2，物理数学，非 UI 样式 |
| L75 | new Vec2/Vec3/Size/Color | `const allowed = resolveBlockedMove(self, new Vec2(velocity.x * step, velocity.y ` | **合法** | 移动阻挡的包围盒/速度 Vec2，物理数学，非 UI 样式 |
| L76 | new Vec2/Vec3/Size/Color | `return new Vec2(allowed.x / step, allowed.y / step);` | **合法** | 移动阻挡的包围盒/速度 Vec2，物理数学，非 UI 样式 |

#### `physics/ObstacleCollider.ts`

| 行 | API | 原文片段 | 归类 | 理由 |
|---|---|---|---|---|
| L13 | addComponent/new Node | `const rigidBody = node.addComponent(RigidBody2D);` | **合法** | RigidBody2D/BoxCollider2D/PolygonCollider2D 物理组件与碰撞盒 Vec2，物理逻辑，非 UI 样式 |
| L15 | addComponent/new Node | `const collider = node.addComponent(BoxCollider2D);` | **合法** | RigidBody2D/BoxCollider2D/PolygonCollider2D 物理组件与碰撞盒 Vec2，物理逻辑，非 UI 样式 |
| L17 | new Vec2/Vec3/Size/Color | `collider.offset = offset ?? new Vec2();` | **合法** | RigidBody2D/BoxCollider2D/PolygonCollider2D 物理组件与碰撞盒 Vec2，物理逻辑，非 UI 样式 |
| L29 | addComponent/new Node | `const rigidBody = node.addComponent(RigidBody2D);` | **合法** | RigidBody2D/BoxCollider2D/PolygonCollider2D 物理组件与碰撞盒 Vec2，物理逻辑，非 UI 样式 |
| L31 | addComponent/new Node | `const collider = node.addComponent(PolygonCollider2D);` | **合法** | RigidBody2D/BoxCollider2D/PolygonCollider2D 物理组件与碰撞盒 Vec2，物理逻辑，非 UI 样式 |

## 五、待定项处置建议（不在本轮收敛）

1. **LayerManager 8 个 `new Node`**：若后续要「零 new Node」，正确做法是在 `Game.scene` 的 Canvas 下
   烘 7 个静态图层节点，`Game.ts` 以 @property 注入，`LayerManager.initLayer` 改为绑定注入节点
   而非 `createLayer` 新建；需同步 camera.visibility 与 `setWorldPosition(0,0,0)` 逻辑，单独一刀做。
2. **误报 27 行**：`Set/Map.clear`、`WebSocket.close`、`this.anchor =`（字段赋值）、
   `Uint8Array.fill` 并非样式 API，建议后续复扫脚本收紧正则（`clear/close` 只认 `Graphics`，
   `anchor` 只认 `node.anchor`），避免长期噪音。

## 六、收敛改动（NetDiagnostics）

- 新增 `ui/features/map-world/NetDiagnostics.prefab`（坐标 -948,524；TextLabel 字号 18 / 行高 22 /
  字色 rgba(120,200,255,230)），幂等生成器 `client/tools/gen-net-diagnostics-prefab.cjs`；
- 新增 `ui/features/map-world/NetDiagnosticsView.ts`（只写 `label.string` 的视图组件）；
- `NetDiagnostics.ts` 删掉 `new Node/addComponent/setPosition/fontSize/lineHeight/color/hudPosition`，
  改 `setPrefab` + `instantiate` + 缺件 fail-fast；
- `Game.ts` / `Game.scene` 注入 prefab；catalog / baseline 登记；守点 `test-net-diagnostics-prefab.cjs`。
