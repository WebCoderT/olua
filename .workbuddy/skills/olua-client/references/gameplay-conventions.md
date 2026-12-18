# olua 客户端玩法约定（Cocos 3.8.7）

> 从项目记忆 `.workbuddy/memory/MEMORY.md` 移出的**纯客户端玩法约定**（不涉及三端联动）。
> 这些是「改动时容易踩」的不变量，不是完整设计文档；配合 skill `cocos-*` 系列与 `client/README.md` 看。

## 目录与总约定

- 目录：`configs` / `types` / `entities` / `skills` + `ui/{core,components,helpers,utils}`。
- `configs` / `types` **不依赖 UI**；组件 = `class extends Node`；`core` / `helpers` **全静态**。
- **可配置项唯一去处 = `client/assets/configs`**（布局 / 文案 `texts` / 数值 `growth`）；统一「**数组为源 + 尾部建 Map**」。
  自查：`node client/tools/../..`→ 实际在仓库根跑 `node tools/audit-config-leak.cjs`，文案键覆盖跑 `cd client && node tools/test-texts.cjs`。

## 装备与素材

- **装备**：每件 15 变体（前缀 5 × 后缀 3；基础件 = 普通·人级，`getEquipmentVariantKey` / `getEquipmentBaseKey`）；**遍历前 `getBaseEquipments`**；新 assets **必带 `.meta`**；`getItem` **返回副本**（单测禁比身份）；新角色出生 51 件；背包硬上限 77。
- **素材 trim 三类规则相反**（改动前先确认是哪一类）：
  - `border`（品质边框）：图集未裁剪但 offset≠0 → **trim=true**，挂图标子节点，`playLoopAtlas`；
  - `background`（详情背景）：真裁剪 + offset≠0 → **trim=false**，换弹窗自身精灵帧，`playLoopDir`；
  - `light`（掉落光柱）：同背景 trim=false；光柱在图标**之前** addChild = 下层；前缀 5 档 → `light-1`~`light-5`，`light-6` 留 `customEquipmentLightData`。**#634 起摆位 / 缩放 / 旋转 / 时长 / 开关归服务端 `ui_effects` 的 `light-1…light-6`**（`dropLightEffectConfig(key)`，偏移相对掉落物图标中心；时长 = 一轮总时长，出厂 = 帧数 × 100ms）；「哪档用哪张光柱」仍在 `configs/light.ts`。
  - 均 10fps 口径（状态 / 选中光圈读 `frameRate`；光柱改由 `durationMs` 表达）、进图 `PreloadManager` 预载。
- **素材扩展名必须等于真实格式**（role/{1,2} 曾混 368 个「.png 壳 + BMP 芯」→ Cocos 刷屏报错，工具 `client/tools/clean-role-empty-frames.cjs`）。**`resources/` 不被 git 追踪，删前必备份**。
- **帧号基准 `configs/animation.animationFrameBases`**（role/2 = role/1 + 600）：按动作表切割的素材若与别目录连号**必登记**，`buildClips` 匹配前先减；**不减则片段全空且静默**。整包循环播放的（光柱等）不需要。
- **默认外观按性别**：`configs/role.roleDefaultCloths: Map<SEX,…>`（BOY→role/1、GRIL→role/2，未登记回落男性）；字段用 `types/good.OutTransform`；`RoleAppearance` 穿衣用装备变换、裸衣用默认身体，同一套 `applyOutTransform`。守卫 `test-role-default-cloth.cjs`。

## 成长线与属性

- **等级按需求值（#786）**：快照 `levelCurves` 段只给 4 条曲线 × 6 段的参数，`levelConfigOf(level)`
  现算（段内 `start + perLevel×k + accel×k(k-1)/2`，超出末段外推），带 memo 封顶 4096。
  **客户端一个数字都不存** —— 100 万级既不可能整表下发（250MB），也不可能塞进内存。
  `applyLevelCurves()` 整表重建时顺带清 memo；四条曲线里任一缺这一级就返回 `null`（半截属性比「没配」更难查）。
  `HpHelper` / `MpHelper` / 经验条全部走这个入口，`levelMap` 已随逐级表删除。
- **三条成长线同构**（战魂 `soul` 37 阶 / 称号 `title` 34 阶 / 军衔 `rank` 100 阶 = 10 大段 × 10 阶）：
  都 = 「等效等级裸属性 × rate × 系列/大段 factor」（rate 0.5 / 0.3 / 0.35）；都消耗**绑定元宝**、出厂价 = `priceBase × N²`（300 / 200 / 30，管理端成长列表可改）；都计 `GameHelper.combatCalc`、都要 `StorageManager.ensureRoleDefaults` 补 0；升级都走 `StorageManager.upgradeXxx()` → 服务端 `upgradeGrowth`（扣费 / 落阶 / 属性重算全在服务端，客户端只报 `targetLevel`）。
- **升级路径 = 后台配的成长链**（#635）：称号链**只含 `acquire_channel = upgrade` 的行**，战魂 37 阶全量，军衔按阶；
  顺序取 `upgrade_order`（称号/战魂可拖动，军衔没有这一列）→ 客户端 `titleUpgradeChain` / `soulUpgradeChain` / `nextXxxUpgrade`。
  **弹窗列表只列链上的档、下一档取链上下一个（禁 `level + 1`）**；`growthStepOf` 分四态 next / maxed / locked / closed，
  满级 / 断链（当前档被移出链）/ 未开放（链空）**不许互相冒充**（提示与按钮文案各不相同）。守卫 `test-growth-chain.cjs`。
  `getTitleLevel` 等仍按存档里的值读全表（头顶名牌 / 当前称号不看链序）；**称号那边按 `config.id` 查**（#1727
  起称号没有等级号，行身份 = `id`），战魂/军衔仍按 `level`。链上匹配一律走 `growthStepOf(chain, current, keyOf)`
  的第三参（`TitleWardrobeDialog` / `SoulWardrobeDialog` 各自把 `keyOf` 塞进 `GrowthWardrobeConfig`），
  写死 `item.level` 在称号上会读出 `undefined` → 全部判成未拥有。
- **`hpRecover`（点/秒）**：单值属性（**不进 `attributeKeys` 区间循环**）。五来源 = 等级（`maxHp × hpRecoverRate`，默认 0.01）+ **防御装备**（衣 40% / 头 20% / 腰带 20% / 鞋 20%，**不保底 1**）+ 战魂 / 称号 / 军衔。汇总在 `combatCalc`、结算 `HpHelper.recover`（`hp<=0` 不回、攒余数）、与 `MpHelper` 共用一次落盘。**不计战斗力**、怪物恒 0。守卫 `test-hp-recover.cjs`。

## 显示与交互

- **军衔外显 = 头顶红字（无素材）**：`GameUiHelper.createHead(name, hp, maxHp, rank)`（**签名里已无 label**），按名字取 `role_hp_bar` / `role_hp_text` / `role_rank`，**禁用下标**；文案 `label_rank_head:"【{rank}】"`，rank=0 留空。
- **角色名称在人物区域正中间**（与 `createMonsterName` 同口径）：`roleBody.size.height / 2`，零件 `GameUiHelper.createRoleName(role)` 挂 `RoleDisplay.createBody`，**不进头顶信息栏 `role_head`**。
- **飘字挂载点**：`LayerManager.UILayer` 只在游戏场景存在。飘字一律走 `GameUiHelper.createTip / createErrorTip / createTipText / createErrorTipText`；**禁业务层直接 `addToUILayer(tip)`**。
- **弹窗层级 = 点击置顶**：挂载统一走 `LayerManager.addDialogToUILayer`（登记 `dialogNodes`），`raiseDialog(node)` 可传弹窗内任意节点（沿祖先 `findDialog` 定位）；事件绑 `GameUiHelper.bindDialogRaiseOnPress`（TOUCH_START + MOUSE_DOWN，**禁注册 MOUSE_MOVE**）。自有底图的弹窗（MallDialog）与收住触摸的手势容器（BagGridView）各自补挂。**临时层 / HUD / 飘字 / 悬停详情 / 死亡遮罩 / 升级特效仍走 `addToUILayer`**。
- **长列表弹窗别重建**（建节点才是卡顿根因）：100 阶军衔列表只在打开时建一次，切换选中只改两张卡的颜色/描边；滚动定位先 `Layout.updateLayout(true)` 强制排版，再按卡片实际 y 算偏移（CONTAINER 尺寸下一帧才有，直接 scroll 会被夹在顶部）。
- 角色信息弹窗三入口竖排相邻（几何全来自 `roleInfoDialogLayout`：`titleButton` / `soulButton` / `rankButton`）；商城卡片网格分页（3 列 × 2 行/页，**不用 ScrollView**，翻页先 `removeFromParent()` 再 `destroy()`）；全屏模态必须两路独占输入（`blockClickThrough` + 四个 TOUCH_* `propagationStopped`）。
- **`isValid` 不查「待销毁」** → 失效判据要叠数据判据（`isValid(value)` 的 strictMode 没有默认值）。
- 悬浮详情摆位走 `ScreenLayout.getPopupPosition`（屏幕中心系），**禁 `worldToScreen` 减设计分辨率**；只 `setPosition` 禁改锚点。
- **拖动手势走 TOUCH 通道**（节点禁注册 MOUSE_MOVE）；子手势容器四个 TOUCH_* `propagationStopped`；事件坐标向量跨事件必须 clone。

## 操作输入

- **摇杆已整体删除（#1857）**：原先 `components/hud/Joystick` + `components/input/RoleJoystickInput` + `utils/input/Joystick` + `configs` 的 `joystickLayout`/`joystickMove` + `Game.scene` 的 joystickNode 实例 + `Joystick.prefab` 已全部移除。移动只剩**键盘（RoleKeyboardInput）/ 鼠标（RolePointerInput）**两条输入（`RoleDisplay.getMoveIntent` 优先级键盘 > 鼠标）。触屏设备改走鼠标点地 / 按住走路路径（`ScreenClickInput`），不再有虚拟摇杆。`GUIDE_SPOT.JOYSTICK` 枚举值保留作数据契约（引导取不到节点会退化为纯气泡），但 `resolveGuideSpot` 不再处理它。要恢复摇杆得整组加回，别只加 prefab。
- **拖动手势走 TOUCH 通道**（节点禁注册 MOUSE_MOVE）：引擎在 mouse-down 后把 mouse-move/up 模拟成 touch-move/end，混注册会派发两次，且 MOUSE_MOVE 注册在节点上会吞掉指针追踪与按住走路。
- **世界点击要看「按压起点」**：`Pointer.isUiPressOnUiElement()`（= pressTarget 非空）供 `ScreenClickInput` 跳过「起点在界面元素上」的那次抬起。

## 怪物 / 战斗 / 掉落

- **怪物数据客户端为零（#588）**：数值与表现都由 `GET /game-config` 快照下发，落进 `configs/game-config.ts` 区 16 的两张运行时表（`monsterResource` / `monsterRuntime`）；同文件区 15 现在只剩 `monsterDefaultSpeedRate`（动作帧率，纯演出）—— 行为参数（出手间隔 / 攻击距离 / 施法硬直 / 游走半径 / 击退时长）已随 **#670 怪物 AI 整体上移服务端**搬进 `runtime_params.monster_ai`，客户端留一份就等于默许本地再长出第二套 AI。资源表现来自库里 `monster_presentation` 表（`client/tools/gen-monster-config.cjs` 从图集 plist 基准帧实测后写它的几何列：contentSize = spriteSize、outOffset = -spriteOffset）；数值逐只配在 `monsters` 表（管理端可改）。快照缺数值行 → 名字 = key、攻防 [0,0]、warn 一次；缺资源行 → spawn 直接跳过。消费点一律 `monsterResourceOf` / `monsterStatsOrDefault` / `monsterLabelOf`，**禁止自己兜一份怪物数据**（守卫：`audit-world-authority.cjs` 第五节 + `test-monster-config.cjs`）。
- **怪物节点锚点在脚底（#1758）**：与角色 / NPC / 传送点同口径 —— 服务端下发的落点是**地面点**，所以外观节点按 `outOffset + contentSize.height / 2` 抬半高（`GameUiHelper.createMonsterBody`，`monsterBodyLift` 是半高的唯一来源）；头顶血条按**整高** + 14、名称在身体中心（半高）、碰撞盒 `offset.y = 半高`（从脚下铺到头顶）、选中光圈 `selectIndicator.offset = (0, 0)`。别再加「按体型凑」的写死偏移（旧的 -40 只对 80 高的怪成立）。守点 `client/tools/test-monster-anchor.cjs`（三处锚点一起钉，防单边漂移）。
- **掉落链（#581 之后）**：**抽表与入包都在服务端** —— `combat-settlement` 读库里的 `monster_drops` / `drop_tables` 抽掉落直接写背包，`roles/pickDrop` 管「地上这件归谁」；客户端 `DropManager.spawnResults(results, position, castId)` 只演散落（`DropScatter`），点击只发 pick 帧等 `applyPickResult`。客户端**没有**抽表能力（`configs/drop.ts` 只剩 `dropRuntime` 手感参数 —— 掉落表 #603 起全部搬到服务端 `drop-seed.ts` / `monster-drop-seed.ts`），`DropRoller` / `resolveDropTable` / `MonsterManager.hurt` 已删。**地面掉落名三段着色走 `getEquipmentNameParts`**（禁另写色表），各段 `Label.Overflow.NONE`（CLAMP 会压成 0）。
- TiledMap 必关裁剪（`enableCulling=false`）；**伤害唯一入口 = 技能系统**（普攻 = 该职业的**基础攻击技能**，`is_basic_attack=1` 那行，由 `basicAttackSkillOf(occupation)` 解析：该职业 → 全职业(4) → 回落 `"1000"`；**不再写死 1000**，#1743）；伤害 `max(0, 攻 - 防)`；**角色是 JSON 禁挂方法**。
- 基础攻击也能绑快捷栏（#2125 放开 #1743 的「左键专用、不占键位」）：拖拽 / 数字键都通，按键走 `SkillManager.release` → `tryCast`，与左键同一条施法路径（有选中打选中 → 无目标找最近怪 → `canAuto` 自动接近）；挂机轮转仍把它排最后兜底（#2049）。守点 `test-basic-attack-shortcut`。
- **快捷栏技能取不出 / 换位**：设键是「技能列表图标 → 槽位」（`SkillRow`），反向从槽位拖出由 `ShortcutKeySlot` 的四件套手势处理 —— 越过阈值才拖，松手落回自己 / 栏外走 `changeShortcutKey(index, null)`（**移除**，服务端 `ShortcutKeySlotDto.skillId` 本就允许 null），落到别的槽走 `moveShortcutKey(from, to)`（**一次请求交换两格**，不能拆两次 —— 第二次撞 revision 乐观锁且中间态两格同技能）。落点解析由 `ShortcutKeyBar` 注入闭包（`ShortcutKeySlot` 不 import bar，避免成环）；拖拽幽灵 / 高亮封装在 `ShortcutSlotDragVisual`（动态内容白名单，松手即毁），槽位自身不建 UI。未越阈值仍是原点击释放（#2129 口径不变）。**换位 / 移除后源槽旧图标遗留（切图就好）**：`ShortcutKeySlot.updateIcon` 空 `spriteSrc` 分支原先直接 return，图标节点留着旧 SpriteFrame —— 只在打开占位字，旧图盖在上面。修法：清帧与换帧统一走 `GameUiHelper.updateNodeIcon(node, src)`（空 src 时 `sprite.spriteFrame = null`，`updateIcon` 的清帧调用必须放在 `if (!spriteSrc) return` **之前**）；`updateNodeIcon` 的异步回调带 WeakMap 换图序号闸，防止在途旧帧盖回已清空的槽。守点 `test-shortcut-drag-out`（含八条反证）。
- **战斗力两端各算各的（2026-12-15）**：服务端**不再推 combat** —— `roleUpdate` 帧删 `combat`、补 `critDamage` 算力输入，`RoleDto.data` 不再塞 combat；服务端自己的那份仍现算供排行榜 / 成就。客户端按「帧下发的 11 项属性（含 critRate/critDamage）+ 快照权重表 `game-config.combatCalc`」本地现算，纯公式在 `configs/combat-power.computeWithWeights`（零依赖、权重注入，与服务端 `computeCombatPower` 同公式：单值直乘 / 区间两端和 / floor / 未知键跳过），业务出口 `computeLocalCombat(role)` 给 HUD（`RoleInfoBar`）与角色面板（`RoleInfoBody`）显示；显示出口一律不读 `role.combat`，所有 HTTP 应答也不再照搬它。排行榜 `LeaderboardDialog` 仍读榜单 combat（服务端权威）。守点 `test-local-combat`（真编译公式行为 + 服务端不推 / 客户端不照搬 / 显示出口现算 + 反证）。
- `findOnlineRole()` 每次返回新对象（**长命视图别缓存**）；`deleteRole` 必清 `selectedRole`。

## 单测（`client/tools/test-*.cjs`）

#1518 起依赖配置快照的测试基座（`configs-sandbox.cjs` / `storage-sandbox.cjs` /
`layer-sandbox.cjs` / `net-sandbox.cjs` / `factory-data.cjs`）已全部删除，相关单测一并移除。
现 **41 套** `client/tools/test-*.cjs` + **15 套** `tools/audit-*.cjs`（审计在仓库根）。
保留的测试均为纯源码 / prefab 结构断言，不再从配置快照灌数据。
要跑真实配置函数就**自带编译**：`test-map-teleports.cjs` 自己找 tsc + `cc` 垫片只编
`configs/game-config.ts`（#1502）—— 别再引入共用沙箱，也别把快照数据灌进单测。
