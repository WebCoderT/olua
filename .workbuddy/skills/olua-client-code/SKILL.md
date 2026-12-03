---
name: olua-client-code
description: olua 项目客户端（Cocos Creator 3.8.7 + TypeScript，工程在 client/，脚本在 client/assets/ui）**写代码的做法**：界面像素归场景/prefab、ts 只接线（@property(Node) 引用 + private getter + public setXxx 数据接口 + 事件），数据归服务端或 configs，组件不请求、不造数、不写中文可见文案、不改样式。涵盖：落笔三问（像素归谁 / 数据哪来 / 这个类活多久）、文件落点（四份场景脚本 / components 的 hud·dialogs·common / core·helpers·utils / configs·types）、数据接口组件模板（xxxNode 字段 + getter 现取 + setter 只收值，RoleCard 9 字段 / InputField 5 字段样板）、场景控制器形态（Login 22 字段 / RoleSelector 19 字段：start 里 bindStaticView、//#region 静态件引用、ScrollView.content 只能经组件交出、列表 instantiate prefab + getComponent 喂数据）、extends Node 门面三种挂载（整树 setParent / 收养 children.slice 后销毁壳 / 单件 addChild，Game.ts 的 Prefab→Node 迁移）、数据与文案口径（格式化在调用方、getText、服务端权威、拿不到就隐藏）、事件与防连点（bindClick = SoundManager.bindClick + blockClickThrough + TOUCH_END、ToneButton.setText、删除走 ConfirmDialog、Node 子类先加 UITransform）、生命周期与清理（onDestroy 关弹窗/摘回调置 null/flush）、命名与 .meta（缺 meta 编辑器重生成随机 uuid 直接断链）、验证闭环（make client-check / client-test-one / client-test / audit；单测结构断言 + 反证、负向正则防误中）、#1815/#1819/#1826/#1829 登录与选角落地样板与踩坑速查。触发场景：用户说"写/改客户端脚本""加个界面逻辑""改控制器""把这段运行时拼装改成 prefab 接线""新组件怎么接""客户端报错/类型检查不过""prefab 字段对不上""场景里改了代码没反应""客户端单测/审计红"。
agent_created: true
---

# olua 客户端代码编写（Cocos Creator 3.8.7 + TypeScript）

本技能只管「ts 怎么落笔」。界面几何与生成器看 `olua-scene-ui`；网络 / 存档 / 进游戏流程看 `olua-client`；渲染 / 输入 / 资源看 `cocos-*`。

## 〇、落笔前先答三问

1. **这个像素归谁？** 能预先知道有几个、摆在哪 → 场景或 prefab（生成器是唯一来源）；只有运行时才知道（列表行数、帧动画、开关式内容）→ 代码建，但优先做成 prefab 实例，不在代码里拼静态节点。
2. **这份数据从哪来？** 服务端（角色 / 背包 / 战斗，权威）或 `configs/`（布局 / 文案 / 数值表）。两边都没有 → 先补配置；不在代码里造默认值，也不「本地先算一份」。
3. **这个类活多久？** 场景级（跟场景同生共死，如 Login / RoleSelector）/ prefab 级（跟着实例走，如 RoleCard / InputField）/ 门面（`new` 出来的控制器，如 BottomBar）/ 纯函数（不 import cc，可被 node 单测直接跑）。

答错第一问 = 后面全部返工（#1815 之前登录页就是这么长出来的）。

## 〇之二、今天定下的五条口径（优先级高于历史做法）

1. **常驻界面直接建进场景，不再套一层 View prefab**（#1819 用户口径；`LoginView.prefab` 已退役，登录页现在就是 `Login.scene` 里的静态树 + 根上的 Login 组件）。
2. **能拆的交互件拆成公用件**：输入框 = `InputField`（图标是组件内置槽位，edit 区自动让位），消费方只传 frame / 文案，不散置 icon 节点。
3. **重复单元做成「prefab + 数据接口组件」**：RoleCard（壳 + 两态 + 9 个引用字段），列表只 `instantiate` + `setXxx`，不在 `RoleSelector` 里 `new Node` 拼卡片。
4. **HUD 常驻件直接住 Game 场景**（#1829）：控制器构造收节点（`new BottomBar(role, this.bottomBarNode!, ...)`），不再运行时 `instantiate(barPrefab)`。
5. **ts 只接线**：文案 / 显隐 / 两态 / 事件；拼装方法要删干净（`buildTopbar` / `paintCard` / `createBadge` 不许回流），单测会按方法名钉死。

## 一、文件放哪

| 位置 | 放什么 | 形态 |
|---|---|---|
| `assets/ui/Login.ts` `Loading.ts` `RoleSelector.ts` `Game.ts` | 四个场景脚本 | `extends Component`，挂场景树根 |
| `ui/components/hud/` | HUD 复合件 | 数据接口组件（BottomBarView）或 `extends Node` 门面（BottomBar） |
| `ui/components/dialogs/` | 弹窗 | Body 收数据 + Dialog 管开关与层级 |
| `ui/components/common/` | 通用件 | RoleCard / InputField / ToneButton / RatioBar，全部组件 + prefab |
| `ui/core/` | Manager / Store | 管状态，不碰像素 |
| `ui/helpers/` | GameUiHelper / UiHelper | 只放「运行时才有」的动态件与格式化 |
| `ui/utils/` | net / input / animation … | 不许 import 场景与弹窗 |
| `configs/` `types/` | 布局 / 文案 / 数值 / 类型 | **不许 import 组件或渲染类**，要能被 node 单测 require |

- 一个文件一个主类，**类名 = 文件名**，`@ccclass("Xxx")` 与类名一致。
- `configs` 与 `types` 不引 UI 组件这条不变量，是 `client/tools/test-*.cjs` 能脱离引擎跑的前提。

## 二、数据接口组件（最常写的一类）

照 `RoleCard.ts` / `InputField.ts` 抄：

```ts
@ccclass("RoleCard")
export default class RoleCard extends Component {
  /** 未选中底板（暗褐 + 弱金线） */
  @property({ type: Node })
  plateNormalNode: Node | null = null;
  /** 角色名（左对齐） */
  @property({ type: Node })
  nameLabelNode: Node | null = null;

  private get nameLabel(): Label | null { return this.nameLabelNode?.getComponent(Label) ?? null; }

  /** 角色名（只收值，不认 Role 实体） */
  public setName(value: string): void {
    if (this.nameLabel) this.nameLabel.string = value;
  }

  /** 选中两态：切 active，运行时零重画 */
  public setSelected(selected: boolean): void {
    if (this.plateNormalNode) this.plateNormalNode.active = !selected;
    if (this.plateSelectedNode) this.plateSelectedNode.active = selected;
  }
}
```

七条规矩：

1. 节点字段一律 `xxxNode` + `@property({ type: Node })` + `= null`；数组用 `@property([Node])`。
2. **内部组件不写 `@property(Label)` / `@property(EditBox)`**：跨 prefab 指不到实例内部，编辑器回写还会断链 —— 一律 private getter 现取。
3. setter 只收**值**（string / number / Color / boolean），不收节点、不收 Role 实体；格式化留在调用方（`setLevel("Lv.12")` 而不是传 12 再拼）。
4. 每次 `getComponent` 都可能 null：`?.` / `??`；异步回填后再用的引用加 `isValid(node, true)`。
5. **不改样式**：`setContentSize` / `setPosition` / `.color =` / `.fontSize =` 在 prefab 化文件里是审计红线（`tools/audit-ui-prefab-only.cjs`，基线只降不升、新文件零容忍）。两态 = 两枚节点切 `active`；换图 = 换 `spriteFrame`（算数据）。
6. 唯一例外：组件**自身**的布局算法（`InputField.applyLayout` 按图标槽显隐算 edit 宽度，内部 setContentSize 并写明理由）。判据：几何由配置 / 槽位算出、可重算、不读外部节点。
7. `get name()` 撞 `Component.name`（编译报错），getter 叫 `nameLabel` 这类名字。

## 三、场景控制器（Login.ts / RoleSelector.ts）

界面本体在场景里，控制器只做四件事：**接线、回填、请求、持有弹窗**。

- `start()` 顺序：全局接线（`installNetwork()`）→ `bindStaticView()`（文案 + 事件 + 动态容器就位）→ 拉数据 → 字体监听（`UiHelper.watchDefaultFont(this.node)`）。
- 静态件引用按域分块 `//#region 场景静态件引用`；字段名 = 生成器 `b.custom` 的键，**少一个就是编辑器里丢引用**（单测盯「prefab/场景序列化字段 ↔ ts @property 一一对应」）。
- 跨 prefab 的容器只能经组件交出：`this.roleScrollViewNode?.getComponent(ScrollView)?.content ?? null`，不要 `getChildByName("ScrollAreaContent")`。
- 列表：`instantiate(this.roleCardPrefab)` → `getComponent(RoleCard)` → `setXxx`；节点名带业务 id（`role_cell_<id>`）便于排查。
- 允许：instantiate 动态件、`addChild`、销毁自己建的节点、`label.string` / `node.active`。
- 不允许：`new Node` 拼静态件、`UiHelper.create*` 造常驻界面、给静态件设位置 / 尺寸 / 颜色 / 字号。

历史遗留别当样板：Login.selectClass 里还有 `getChildByName(...).getComponent(Label).color =`（基线存量）。新写一律两态节点切 `active`，不写颜色。

## 四、`extends Node` 门面（HUD 复合件）

`new BottomBar(role, this.bottomBarNode!, ...)`：构造收**场景节点**，不再 instantiate 静态壳。三种挂载形态：

| 形态 | 判据 | 做法 | 样板 |
|---|---|---|---|
| 整树挂载 | prefab 根就是容器 | `barNode.setParent(this)` | BottomBar |
| 收养子件 | prefab 根只是壳，子件才是内容 | 拷 UITransform 尺寸 → `children.slice()` 逐个 `setParent(this)` → 取壳 `position` 定位 → `barNode.destroy()` | RoleInfoBar / SmallMap / MessageLog |
| 单件挂载 | 一个功能一个节点 | `host.addChild(node)`，删掉旧 `setPrefab` 静态注入 | QuestTracker / Joystick |

- 条件件（Joystick 只在移动端）场景实例缺省隐藏（生成器 override `_active:false`，**override 的 node 键是 prefab 内部根名**），控制器点亮。
- `Game.ts`：6 个常驻件 `@property(Prefab)` → `@property(Node)`；按需实例化的弹窗 / 聊天行 / 怪物面板**仍留 Prefab**。
- 门面只把子实例交给对应控制器、传数据、绑事件；几何全在 prefab，门面不再设尺寸 / 挪位置。

## 五、数据与文案

- 请求只在场景控制器 / 门面；组件层零请求、零缓存。
- 文案一律 `getText("key", { ... })`，key 在 `configs/texts.ts`；**代码里不出现中文可见文案**（注释可以中文）。
- 布局 / 几何 / 配色来自 `configs/layout/*`；代码里不写字面量坐标。
- 拿不到数据：隐藏或空态（`node.active = false` / `rosterEmptyNode.active = true`），不回落出厂值、不在本地补一份。
- 服务端返回什么就抄什么（bag / equipments / combat / revision 整份抄回），别只抄一半导致战力停旧值。

## 六、事件与交互

```ts
/** 统一接线：点击音 + 防穿透 + TOUCH_END（登录页样板） */
private bindClick(node: Node | null, onPress: () => void): void {
  if (!node || !isValid(node, true)) return;
  SoundManager.bindClick(node);
  blockClickThrough(node);
  node.on(Node.EventType.TOUCH_END, onPress, this);
}
```

- 事件绑在 `start` / `bindStaticView`，不在生成器、不在构造函数里绑（重进场景会重复绑）。
- 防连点：`submitting` / `busy` 标记，进入前置 true，`finally` 复位。
- 删除 / 破坏性操作走 `ConfirmDialog`；登录、选角场景没有 Game，自己 `ConfirmDialogBody.setPrefab(...)`。
- 换按钮文案用 `ToneButton.setText`，不 `getChildByName` 找 label。
- `Node` 子类自己 `on(TOUCH_*)`：先 `addComponent(UITransform)` 再 `blockClickThrough`，否则 `audit-ui-click-through` 判红。

## 七、生命周期与清理

| 时机 | 放什么 |
|---|---|
| `onLoad` | 兜底布局（InputField.applyLayout）、缓存自身组件引用 |
| `start` | 接线 + 拉数据 + 动态容器就位 |
| `onEnable` / `onDisable` | 订阅 / 退订（成对） |
| `onDestroy` | 关闭还开着的弹窗、回调置 null、停动画与定时器、`RoleSync.flush()` |
| `update` | 只放每帧必需（拖拽高亮 / 朝向），不塞业务 |

回调带 `this` 绑定；销毁前 `off` 或置 null，否则切场景后还会打到已销毁节点（Game.onDestroy 就是把五个同步回调全部置 null 的样板）。

## 八、新增 / 改动一个脚本的完整路径

1. 判形态（§0）；
2. 需要新静态件 → 改 `configs` → 跑生成器（见 `olua-scene-ui`）；
3. 写 / 改 ts：字段名与生成器 `b.custom` 一致；
4. **新增 `.ts` 必须补 `.ts.meta`**（uuid 固定；缺了编辑器重生成随机 uuid，prefab / 场景引用直接断链）；
5. 重新生成 / 回写场景，编辑器里确认字段都接上；
6. `make client-check`；
7. `make client-test-one T=test-xxx`，再 `make client-test`；
8. `make audit`；
9. 一个功能一个 commit。

## 九、验证与单测

```bash
make client-check                          # Cocos 自带 tsc，0 错才算过
make client-test-one T=test-role-card-prefab
make client-test                           # client/tools/test-*.cjs 全跑
make audit                                 # 全部跨端审计
```

- 单测是 node 脚本，直接读 prefab / scene JSON 与 ts 源码：断言**结构与字段名**（接线落点是真节点、字段一一对应、缺省 `_active=false`、override 引用有效、无孤儿对象），不锁颜色 / 字号 / 坐标。
- 源码断言用正则要防误中：负向写 `(?<![A-Za-z])UiHelper\.create`，否则 `GameUiHelper.createTip` 也被算上。
- 每条关键断言配**反证**：改坏副本跑同一断言必须红，否则断言没牙齿。
- 新 `test-*.cjs` 自动被 `make client-test` 收编；新 `tools/audit-*.cjs` 自动被 `make audit` 扫。
- 主仓 `audit-resource-refs` 读 dev 库会误报，worktree / CI 形态才是准的。

## 十、今天落地的样板（按需照抄）

| 文件 | 行数 | 看什么 |
|---|---|---|
| `ui/Login.ts` | 629 | 22 个引用字段；只做接线 / 配置双保险 / 回填 / 弹窗四类事 |
| `ui/RoleSelector.ts` | 775 | 19 字段（17 静态件 + 2 prefab）；`bindStaticView`；卡片 instantiate + 喂数据；空态 / 管理态 |
| `ui/components/common/RoleCard.ts` | 93 | 数据接口标准形态：9 字段 + 6 个 setter |
| `ui/components/common/InputField.ts` | 112 | 组件内置槽位 + 自身布局算法（唯一允许 setContentSize 的场合） |
| `ui/Game.ts` | 1324 | 61 个 `@property`；常驻件 `Prefab → Node`，按需件仍 Prefab |

## 十一、踩坑速查

| 症状 | 根因 | 正确做法 |
|---|---|---|
| 编辑器里改了 prefab，运行时没变 | 代码按名字找实例内部节点 / 字段没接 | `@property(Node)` 只指实例根，内部经组件交（`getComponent(ScrollView).content`） |
| 卡片空白 / 两态不切 / 删不掉 | prefab 字段与 ts `@property` 漂了 | 单测钉「两边字段一一对应」 |
| 场景 / prefab 引用突然丢了 | 新脚本没补 `.meta`，uuid 被重生成 | 新增 `.ts` 同批补 `.ts.meta` |
| 审计报 `setContentSize` / `.color =` | 代码在改样式 | 样式归 prefab；两态切 active、换图换 frame |
| 常驻 HUD 首帧闪一下 | 缺省该隐藏的节点 `_active` 没关 | 生成器 override `_active:false`，控制器点亮 |
| 切场景后旧逻辑还在跑 | `onDestroy` 没摘回调 | 回调置 null / `off`，定时器与动画 stop |
| 点按钮穿透到世界 | 没做点击拦截 | `blockClickThrough(node)`；Node 子类先加 UITransform |
| 编译错 `name` 与 Component 冲突 | 用了 `get name()` | 改 `nameLabel` / `nameText` |
| 文案改不动 / 出现中文硬编码 | 直接写了字面量 | 全部走 `getText("key")` |
| 单测负向断言永远绿 | 正则误中（`GameUiHelper.create`） | 加前置边界 `(?<![A-Za-z])`，并跑反证 |

## 十二、提交前 checklist

- [ ] 没有新增 `new Node` / `UiHelper.create*` / 样式赋值（`audit-ui-prefab-only` 新文件零容忍）
- [ ] ts `@property` 与 prefab / 场景序列化字段一一对应
- [ ] 可见文案全部走了 `configs/texts`，没有中文硬编码
- [ ] 新脚本有 `.ts.meta`；新 prefab 已在 `prefab-catalog` 登记
- [ ] `make client-check` 0 错
- [ ] `make client-test` 全过，且关键断言跑过反证
- [ ] `make audit` 全绿（`audit-resource-refs` 在主仓的误报除外）
- [ ] 一个功能一个 commit，提交信息写清改动面与守点
