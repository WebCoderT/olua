---
name: olua-scene-ui
description: olua 项目「常驻界面直接建进 Cocos 场景 + Web UI 库式封装」的完整做法（#1815→#1828 登录页、选角页两轮沉淀）。核心口径：静态件（节点/位置/尺寸/颜色/字号/底板）只在场景/prefab 里，由 client/tools/gen-*-scene.cjs 生成器现编 configs 产出（打开场景即所见即所得）；ts 组件只留逻辑（@property(Node) 引用 + getter + 数据回填 + 事件），禁 new Node / create* 拼静态件；动态弹窗与数据驱动内容（卡片列表/chips/帧动画/确认框）仍归 ts 运行时。涵盖：生成器六步场景手术（幂等清理→重映射→背景 cover 节点→搬树 refBase=treeOffset-1→nestedPrefabInstanceRoots 登记→SceneAsset 回填）、lib-parts 唯一引用入口（addScrim/addPanel/addGlassPanel/addScrollArea/addInputField/addCircle/ToneButton 实例）、引擎序列化口径坑（EditBox 按 TEXT_LABEL/PLACEHOLDER_LABEL 名字复用 + label anchor 必须 (0,1) + _maxLength 0=输入即清空要用 -1、Layout GRID=3/CONTAINER=1、实例占位节点没有 _children 必须「容器+实例」双层、实例名写占位不写 _name override、跨 prefab 节点引用只能经组件交出如 ScrollView.content、TargetInfo.localID 可多段）、InputField Web 库式 prefix/suffix 图标槽封装、守点与测试模式（audit-ui-prefab-only 基线只降不升 + LIB_DRAWERS 豁免要带 client/ 前缀、audit-prefab-composition、test-*-scene.cjs 结构断言+反证）。触发场景：用户说"把界面建进场景""打开场景就能看到""不要代码生成 UI""像 Web 的 UI 库那样封装""输入框带图标""选角/加载/Game 等场景静态化""改场景生成器""prefab 实例在场景里不显示""输入框显示 Label/无法输入/错位"。
agent_created: true
---

# olua 场景化 UI：常驻界面直接建进场景（Web UI 库式封装）

两轮实战沉淀：#1815/#1819/#1826 登录页整版、选角页（gen-role-selector-scene）。
样板生成器：`client/tools/gen-login-scene.cjs`、`client/tools/gen-role-selector-scene.cjs`。

## 一、口径（用户定，先背下来）

1. **常驻界面 = 场景里的静态件，不是运行时拼的。** 用户在编辑器打开场景要「所见即所得」、可完全可视化修改。ts 只留逻辑：`@property(Node)` 引用场景节点 + Label getter + 文案/显隐回填 + 事件绑定。
2. **动态的东西归 ts：** 弹窗（点开才出现，`instantiate(prefab)` 或现场拼）、数据驱动内容（角色卡列表、属性 chips、帧动画立绘）、开关式内容（空状态替换、管理模式按钮）。静态**容器**进场景，ts 只往容器里填动态内容。
3. **数值零手抄。** 几何/配色/文案 key 全部来自 `configs/layout/scenes.ts` + `configs/texts.ts`：生成器里用 tsc 现编（cc 垫片 + `node_modules/cc` 假包，照抄 gen-login-scene 的 compileConfigs），**不在生成器里写任何像素值**。颜色用 `prefab-builder` 的 `TOKENS` 镜像（configs 编译产物里的 Color 可能是 hex 字符串形态，不能直接当序列化值）。
4. **配置里缺的字段补进配置，不硬编码。** 例：空状态说明行高原先是 ts 里裸 22 → 已挪进 `roleSelectorLayout.empty.subLineHeight`。

## 二、生成器六步场景手术（照抄 gen-login-scene / gen-role-selector-scene）

```js
const b = new PrefabBuilder("XxxUI");
const root = b.node("xxx_ui", null);          // 树根，_parent 为 null
b.ui(root, L.stageSize.width, L.stageSize.height);
b.custom(scriptType("ui/Xxx.ts.meta"), root, { /* @property 字段名 → {__id__} */ });
// ……静态件……
// 1. 幂等清理：Canvas 下除 Camera 外整棵删掉（collectTree 收引用闭包，起点不预 add；walk 跳过 _parent）
// 2. 重映射：keepOld → old2new，objs[0] 留给 SceneAsset
// 3. 背景普通节点：Sprite CUSTOM + cover 尺寸（JPEG 尺寸现扫 SOFn 段；scale = max(1920/w, 1080/h)）
// 4. 搬树：refBase = treeOffset - 1（builder objs[0] 是 null 占位，引用从 1 起！偏移错 = 280 条 override
//    全指错位且类型对齐自检看不出）；普通节点补随机 _id（编辑器按 id 索引）、组件补 _id；
//    PrefabInstance.prefabRootNode 置 null；树根挂 Canvas
// 5. 自检：builder↔场景逐对象 __type__ 对齐 + 引用越界检查
// 6. Scene._prefab 的 PrefabInfo 登记全部实例占位根（nestedPrefabInstanceRoots）；SceneAsset 回填 objs[0]；
//    Canvas._children = [Camera, 背景, 树根]（渲染顺序 = children 顺序）
```

## 三、引擎序列化口径（全是实测踩过的坑）

- **实例占位节点没有 `_children`** → 「底板 + 内容」一律**容器 + 实例双层**，不往实例里挂节点。
- **实例名写占位**（`b.instance({name})` / `b.group(name,…)`），不写 `_name` propertyOverride（编辑器保存会丢并清节点名）。
- **跨 prefab 的节点引用只能经组件交出**：宿主 `@property(Node)` 指不到实例内部节点 → 拿实例根再 `getComponent(ScrollView)?.content` 这样取。
- **TargetInfo.localID 可多段**（宿主→实例→内部节点）；对实例内部组件打 override 用 `节点名|cc.Xxx` 键（如 `edit|cc.EditBox`、`ScrollAreaContent|cc.Layout`），comp fileId 直接当一段 localID。
- **`b.component` 无 merge**：同一节点两次调用 = 两份组件，一次写全。
- **引擎 EditBox**（逐字段对照官方模板 `Cocos/Creator/3.8.7/.../default_prefab/ui/EditBox.prefab`）：
  - label 复用按**名字**：`TEXT_LABEL` / `PLACEHOLDER_LABEL` 子节点，名字错一个字母 = 懒建默认 "Label"；
  - label anchor 必须 **(0,1)** 左上（`_updateLabelPosition` 按左上角摆），(0.5,0.5) = 文字错位；
  - `_maxLength: 0` = **最多 0 个字符，输入即清空**；不限制用 **-1**；
  - EditBox 监听自身节点 SIZE_CHANGED → 改 edit 区几何 label 自动重摆。
- **Layout 枚举**（引擎源码现查过）：`GRID=3`（不是 2！）、`CONTAINER=1`、`HORIZONTAL=0`、`TOP_TO_BOTTOM=1`、`LEFT_TO_RIGHT=0`；序列化字段名 `_layoutType/_resizeMode/_startAxis/_paddingLeft/…/_spacingX/_verticalDirection/_horizontalDirection`。

## 四、lib 基础件（唯一引用入口 `client/tools/lib/lib-parts.cjs`）

禁拼路径字符串，全部走 `addScrim / addPanel / addDivider / addGlassPanel / addScrollArea / mountInScrollArea / addRoundPlate / addCircle / addSpriteSlot / addSpriteButton / addInputField`；按钮用 `b.toneButton`（返回 `{node}`，换文案走组件 `ToneButton.setText`，不 getChildByName 找 label）。
缺能力时**扩 lib-parts**（如 addScrollArea 的 `opt.layout` 任意 Layout 字段 override——选角网格就是这条路烘进实例的），不要在生成器里绕开它直接 `b.instance` 拼 LIB_PARTS 路径。
图形近似：Graphics 没有的形状用实例叠 —— 底光 = N 枚同色半透明 `addCircle`（alpha 叠加同数学）；椭圆环 ≈ 两枚透明底 `addGlassPanel` 胶囊描边；1px 级 stroke 实机不渲染，一律「填外框→内缩填主体」。

**InputField（Web UI 库式封装，#1826）**：图标是组件内置槽位 —— `addInputField(b, host, { prefixFrame, suffixFrame, editWidth, placeholder, password })`；槽 active 才占位，edit 区宽度按两侧槽自动让位（引擎 SIZE_CHANGED 重摆 label）；消费方 `@property(Node)` 指实例根，`getComponent(InputField)` 拿 `editBox / suffixNode / setPrefix / setSuffix`。新输入框一律这样封装，别再散置 icon 节点。

## 五、ts 组件纯逻辑化（RoleSelector 样板）

```ts
@property({ type: Node }) heroNameNode: Node | null = null;   // 生成器 b.custom 按字段名接线
private get heroName(): Label | null { return this.heroNameNode?.getComponent(Label) ?? null; }
start() { …bindStaticView(); }   // 文案回填 + 事件绑定 + 动态容器就位（ScrollView.content 等）
```

- 场景组件字段与 ts `@property` **一一对应**（少一个 = 编辑器丢引用）；prefab 引用字段保持 `@property({ type: Prefab })` 格式（overlay 测试按正则盯）。
- 事件绑在 `start`/`bindStaticView`，不在生成器里绑。
- 删拼装方法要删干净（buildTopbar/buildRoster/…），滚动几何（`Layout.Type.GRID`、`createScrollView`）不许回流。
- 保留的运行时自绘要**点名豁免理由**（如返回按钮箭头：没有直线/折线 lib 零件）。

## 六、守点与验证

- `tools/audit-ui-prefab-only.cjs`：基线 ratchet **只降不升**；`LIB_DRAWERS` 豁免条目必须带 `client/` 前缀（walk 是相对路径形态——曾 12 条豁免因此从未生效）。手拼正则连 `GameUiHelper.create*` 一起算。
- `tools/audit-prefab-composition.cjs` / `audit-text-label.cjs`：场景里不许内联 Graphics / 裸 Label（文字一律 `b.text` → TextLabel 实例）。
- 测试样板 `client/tools/test-role-selector-scene.cjs`：断言**结构与字段名**（接线落点是真节点/带 Label/ToneButton 实例、网格 override 在位、开关件 `_active=false`、override 引用全有效、无孤儿对象），**不锁**颜色字号位置（外观归场景，编辑器随便改）；**必须带反证**（对改坏副本跑同一断言必须红）。新 `test-*.cjs` 自动被 `make client-test` 收编。
- 流程：改 configs → 跑生成器 → 改 ts → `make client-check`（tsc）→ `make client-test` → `make audit`（主仓 `audit-resource-refs` 读 dev 库会误报，CI 形态才算数）。
- **生成器幂等**：重跑不叠加（第一步整树重建）；用户在编辑器手工调过的场景会被生成器覆盖——先确认改动已进 configs 或可重生成，再跑。

## 七、常驻 HUD 搬进游戏主场景（Game 场景样板，#1829）

登录/选角页是「静态件建进场景」；游戏主场景的 HUD 壳早已在 prefab 里（历轮 prefab 化），
只差「实例化还在运行时」。搬进场景 = 新生成器把 **prefab 实例**烘进场景 + 控制器改收场景节点：

- **生成器**（`gen-game-scene.cjs`）：builder 建一棵 `game_ui` 树（纯容器 + 6 枚 `b.instance`，
  rel 指 `hud/*.prefab`），走 gen-role-selector-scene 同款六步场景手术（搬树引用基
  `treeOffset-1`、`Scene._prefab.nestedPrefabInstanceRoots` 登记实例根）；同时把 Game 组件的
  旧 `xxxPrefab` uuid 字段换成 `xxxNode: {__id__}`（旧键 delete）。
- **控制器改法**（保持 `extends Node` 门面 + wrapper，最小 diff）：
  - 整树挂载型（BottomBar）：`barNode.setParent(this)`；
  - **收养子件型**（RoleInfoBar/SmallMap/MessageLog）：拷 UITransform 尺寸 →
    `barNode.children.slice()` 逐个 `setParent(this)` → 取 `barNode.position` 定位 →
    `barNode.destroy()`（壳体收养完即销毁，场景文件不变）；
  - 单件挂载型（QuestTracker/Joystick）：`host.addChild(场景节点)`，删 `setPrefab` 静态注入；
  - 条件件（Joystick 只在 `sys.isMobile` 建）：场景实例**缺省隐藏**（生成器 override
    `_active:false`，注意 override 的 `node` 键是 **prefab 内部根名**，不是实例名），控制器点亮。
- **Game.ts**：6 个 `@property(Prefab)` → `@property(Node)`；按需实例化的件（弹窗、聊天行、
  怪物面板、自动战斗提示、路线层、rail 按钮）**保持** prefab 注入不动。
- **测试契约重写**：场景断言从「uuid 正则」换成「comp.field → stub 节点 → PrefabInfo.asset ==
  prefab meta uuid」；控制器断言从 `instantiate(prefab)` 正则换成收养/挂载正则。
