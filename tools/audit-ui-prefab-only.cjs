#!/usr/bin/env node
/**
 * 「UI 静态件只在 prefab 里」守点（#1810，用户新规则）
 *
 * ## 规则
 *
 * 1. UI 的**生成**（建节点 / 摆位 / 定尺寸颜色字号 / 画底）必须在 prefab 里；
 * 2. 有 prefab 的界面，改动必须落在 prefab（生成器是唯一来源）；
 * 3. 样式以 prefab 为准，代码不许改已有节点的 contentSize / position / color / fontSize；
 * 4. 代码只允许给 prefab **传数据**（`label.string` / `node.active` / `setRatio`）或**注册事件**。
 *
 * ## 怎么落地（ratchet，不是一刀切）
 *
 * 仓库里有几十个历史文件是「代码手拼 UI」的产物，一次改完不现实。
 * `client/tools/lib/ui-prefab-baseline.json` 记每个文件**当前**有多少处「生成 / 改样式」调用：
 *
 * - 比基线**多** → 红（回潮）；
 * - 比基线**少** → 通过，提示 `--write` 把基线降下来；
 * - **基线里没有的新文件** → 一处都不许有（零容忍）。
 *
 * `LIB_DRAWERS`（prefab 上的绘制组件，画自己是职责）与 `DYNAMIC_CONTENT`（#1931 定口径：
 * 运行时按实体/事件动态生成的视觉——飘字 / 世界实体 / 特效 / 图层容器）是仅有的两类豁免，
 * 各自逐文件写理由；其余文件全部走 ratchet。
 *
 * 用法：
 *   node tools/audit-ui-prefab-only.cjs          # 校验（CI）
 *   node tools/audit-ui-prefab-only.cjs --write  # 重算基线（只在减少时用）
 */
const fs = require("fs");
const path = require("path");

const ROOT = path.resolve(__dirname, "..");
const UI_DIR = path.join(ROOT, "client/assets/ui");
const BASELINE_FILE = path.join(ROOT, "client/tools/lib/ui-prefab-baseline.json");
const WRITE = process.argv.includes("--write");

/** 违规模式：建节点 / 改样式。换图（spriteFrame）是数据，不算。 */
const PATTERNS = [
  // 不带 \b 前缀：`UiHelper.create` 也命中 `GameUiHelper.create*`（#1813 盲区修复 ——
  // 词边界让 "GameUiHelper" 里的 UiHelper 不成词，历史上整批手拼调用被漏计）
  [/UiHelper\.create[A-Za-z]*\s*\(/g, "手拼 UI 节点"],
  [/\bnew\s+Node\s*\(/g, "new Node"],
  [/addComponent\(\s*(?:cc\.)?Graphics\s*\)/g, "自绘 Graphics"],
  [/\.setContentSize\s*\(/g, "改尺寸"],
  [/\.setPosition\s*\(/g, "改位置"],
  [/\.setColor\s*\(/g, "改颜色"],
  [/\.color\s*=/g, "改颜色"],
  [/\.fontSize\s*=/g, "改字号"],
];

/** 这些文件是 prefab 上的绘制组件：画自己天经地义，不算手拼第二份 UI */
const LIB_DRAWERS = new Set([
  "client/assets/ui/components/common/ToneButton.ts",
  "client/assets/ui/components/common/FillRect.ts",
  "client/assets/ui/components/common/FillCircle.ts",
  "client/assets/ui/components/common/RoundRect.ts",
  // #2142：Loading 随进度变化的矢量绘制载体（弧/条/亮点/三态色/刻度慢转）——
  // 挂在场景节点上画自己，几何/配色全读 configs/scenes.loadingLayout，TS 只暴露 setProgress
  "client/assets/ui/components/LoadingProgressView.ts",
  "client/assets/ui/components/common/RatioBar.ts",
  // 贵族弹窗进度条载体（#1951）：矢量条按 prefab 里的 bar 槽尺寸画，代码只 setProgress
  "client/assets/ui/components/common/NobleProgressView.ts",
  "client/assets/ui/components/common/VectorPlate.ts",
  "client/assets/ui/components/common/GlassPanel.ts",
  "client/assets/ui/components/common/VectorBarBridge.ts",
  "client/assets/ui/components/common/Dot.ts",
  "client/assets/ui/components/common/Badge.ts",
  "client/assets/ui/components/common/Slot.ts",
  // 右键菜单行（#2061）：画自己那枚悬停底 + 按 danger/悬停 写自己那三枚 Label 的色，
  // 口径同 ToneButton / TabItem（配色是 prefab 上的 @property，组件只按状态落色）
  "client/assets/ui/components/common/MenuRow.ts",
  "client/assets/ui/components/common/InputField.ts",
  // 关系色文字（#1620 批 4c）：名字颜色是**数据**（敌人红 / 好友绿 / 黑名单灰），
  // prefab 只能烘一个静态色 → 换色必须有个明确的出口，否则每个用到名字的列表都得 `label.color =`。
  // 与 TabItem 同性质：按自身数据画自己那枚 Label 的文字色。
  "client/assets/ui/components/common/RelationLabel.ts",
  "client/assets/ui/components/dialogs/TabItem.ts",
  // 物品详情本体（#静态标签槽）：静态标签与行全烘在 GoodDetailDialog.prefab，代码只按数据写
  // 品质色 / 差值色（同 RelationLabel）、按字数算标签宽度、按帧比例贴顶缩放背景；不建节点。
  "client\\assets\\ui\\components\\dialogs\\GoodDetailBody.ts",
  "client/assets/ui/components/dialogs/GoodDetailBody.ts",
  // 怪物信息面板的固定外观组件（#1913）：血条与头像框底是矢量几何（Graphics 指令不进 prefab），
  // 槽位/颜色/尺寸全在 prefab，组件只按槽位画自己 —— 口径同 RatioBar / GlassPanel。
  "client/assets/ui/components/hud/MonsterInfoPanelView.ts",
  // —— HUD View 自绘组件（#1933 期 2a）：gen-hud-*-prefabs 烘的 prefab 上的 View，
  // 按自身数据 / 槽位尺寸画自己那一份，样式参数全来自 configs —— 口径同 RelationLabel / RatioBar。
  // 状态色是数据：锁定/可用、开/关（同 #1620「关系色是数据」）
  "client/assets/ui/components/hud/AutoFightButtonView.ts",
  "client/assets/ui/components/hud/AutoBattleTipView.ts",
  // 按槽位尺寸画自己：入口按钮矢量底（Sprite/Graphics 互斥的落格）、渐隐分隔线、进度条 / 球体填充
  "client/assets/ui/components/hud/GrowthEntryButton.ts",
  "client/assets/ui/components/hud/QuestTrackerView.ts",
  "client/assets/ui/components/hud/RoleExpBarView.ts",
  "client/assets/ui/components/hud/RoleOrbView.ts",
  // 榜单自己那行（#1937 期 3）：LeaderboardFrame.prefab 的 selfRow 组件，按自身 @property
  // 画底板 + 写自己那枚 Label 的色/字号，口径同 TabItem。
  "client/assets/ui/components/dialogs/LeaderboardSelfRow.ts",
  // —— 期 4：minimap-parts / VectorIcon 是纯 Graphics 自绘（画点/线/网格/SVG 图标）——
  // 函数本体只有 graphics.circle/moveTo/lineTo/roundRect/bezierCurveTo/stroke，几何源于
  // configs 数据（点位/shape），调用方同时是已豁免的动态路径，口径同 RatioBar / GlassPanel。
  "client/assets/ui/helpers/parts/minimap-parts.ts",
  "client/assets/ui/helpers/VectorIcon.ts",
  // —— 期 5：公共组件自绘（prefab 上挂组件、@property 槽位已绑定，onLoad 画自己）——
  // ListRow/Card 由 gen-lib-prefabs-batch2.cjs 烘进 prefab（组件挂根、Label 子节点绑定），
  // repaint() 按 spec 写自己那几枚 Label 的色/字号/位置；HudBackdrop/VerticalRule 挂在
  // BottomBar.prefab 的锚点上，executeInEditMode 按自身尺寸画渐变（DontSave 防烘）。
  "client/assets/ui/components/common/ListRow.ts",
  "client/assets/ui/components/common/Card.ts",
  // #2178：总览卡片与 Card 同性质——样式参数来自 prefab @property，repaint 只画自己那张卡
  "client/assets/ui/components/common/WardrobeCard.ts",
  "client/assets/ui/components/common/HudBackdrop.ts",
  "client/assets/ui/components/common/VerticalRule.ts",
  // C 类（#UI 静态化全量排查）：prefab 上的自绘组件画自己，值全来自 prefab @property ——
  // GuideBubbleBg：气泡底板圆角/填充/描边烘在 GuideOverlay.prefab 的 @property，
  // repaint() 按自身 UITransform 尺寸画（同 HudBackdrop / GlassPanel），不写死颜色常量。
  "client/assets/ui/components/common/GuideBubbleBg.ts",
  // RoleCard：class_dot 是 prefab 上的 FillCircle 实例，setDotColor 按职业色（数据）设色 + repaint，
  // 同 RelationLabel「关系色是数据」口径；静态骨架与两态底板全在 RoleCard.prefab。
  "client/assets/ui/components/common/RoleCard.ts",
]);

/**
 * 运行时动态内容豁免（#1931 期 1 定口径）
 *
 * 这些文件里的节点/样式调用是「按实体 / 按事件动态生成的视觉」——每次出现都是一份新数据，
 * prefab 里烘不出「还没发生的事」：飘字提示（服务端校验反馈、拾取播报）、世界实体外观
 * （怪物 / 其他玩家 / 掉落物，一只一个）、特效与路径线、聊天气泡。风格参数全部来自
 * `configs/`（theme / tokens / hudLayout），不在代码里写死第二份样式值。
 *
 * ⚠️ 只豁免「动态」：若这些文件日后承接静态界面（面板 / 固定摆位 / 固定文案），
 * 必须移出本清单改走 prefab（生成器是唯一来源），零容忍。
 */
const DYNAMIC_CONTENT = new Set([
  // 小地图入口条：场景里烘好的壳实例被收养，运行时只继承壳体几何与位置后销毁壳，
  // 自身不定义样式（三条命中都是「从 prefab 读一次」，不是另画一份）。
  "client/assets/ui/components/hud/MapEntryRail.ts",
  // —— 提示飘字：事件驱动的临时反馈（上浮 1~3 秒自销毁），文案是数据（configs/texts）——
  "client/assets/ui/core/storage/bag-service.ts",
  "client/assets/ui/core/storage/growth-service.ts",
  "client/assets/ui/core/storage/mall-service.ts",
  "client/assets/ui/core/storage/auto-bag-service.ts",
  "client/assets/ui/core/storage/map-transition.ts",
  "client/assets/ui/core/storage/warehouse-service.ts",
  "client/assets/ui/core/StorageManager.ts",
  "client/assets/ui/core/AutoBattle.ts",
  "client/assets/ui/core/SkillManager.ts",
  "client/assets/ui/core/DropManager.ts", // tips + 掉落物实体（一只一掉，创建即挂世界层）
  "client/assets/ui/core/AutoBattleTips.ts",
  // —— 世界实体：怪物 / 其他玩家 / NPC 标记 / 聊天气泡，一只一个动态生成 ——
  "client/assets/ui/core/MonsterManager.ts",
  "client/assets/ui/core/OtherPlayerManager.ts", // 名字色 = 关系数据（敌人红/好友绿，#1620 同口径）
  "client/assets/ui/core/QuestNpcMarks.ts",
  "client/assets/ui/core/ChatBubbles.ts",
  // —— 特效 / 路径线 / 状态标记：技能与状态的可视化，随战斗动态生灭 ——
  "client/assets/ui/core/EffectManager.ts",
  "client/assets/ui/core/StatusManager.ts",
  "client/assets/ui/core/StatusEffectLayer.ts", // #1978 从 StatusManager 抽出的身上特效层：远端玩家与主角共用，动态生灭
  "client/assets/ui/core/RouteIndicator.ts",
  // —— 系统结构件（非 UI）：场景图层容器与音频源节点，无任何样式 ——
  "client/assets/ui/core/LayerManager.ts",
  "client/assets/ui/core/SoundManager.ts",
  "client/assets/ui/core/storage/level-up-show.ts", // 升级特效（createUpgradeEffect，随事件生灭）
  // —— HUD 控制器（#1933 期 2a）：只有飘字反馈 / 动态图标 / 功能定位，样式全在 prefab ——
  "client/assets/ui/components/hud/BottomBar.ts", // 仅 createTip（功能预告）
  "client/assets/ui/components/hud/BottomNavButton.ts", // 仅 createErrorTip（未解锁提示）
  "client/assets/ui/components/hud/StatusIconBar.ts", // 每个状态一个图标，随战斗动态生灭
  "client/assets/ui/components/hud/MonsterSelectIndicator.ts", // 选中特效（createEffect，动态）
  // RoleInfoBar：收养流程尺寸同步（#1829 场景实例收养）+ 其他玩家信息栏固定屏幕中心
  //（功能定位，防叠在本人信息栏上，非视觉样式）+ createTip；样式/本人定位全以 prefab 为准
  "client/assets/ui/components/hud/RoleInfoBar.ts",
  // —— HUD 大件（#1935 期 2b）：静态骨架早已烘进 prefab（QuestTracker #1632 批 4、
  // SmallMap #1471/#1475）；残留调用全是动态行 / 交互态 / 缺件降级，
  // 且 Game.scene 实例均已绑定，prefab 是主路径，代码里没有「运行时重拼一份静态骨架」——
  "client/assets/ui/components/hud/QuestTracker.ts", // 任务行/溢出提示按数据生成；addHead 手拼段仅 prefab 缺件降级才走（view 存在时直接 return）
  "client/assets/ui/components/hud/SmallMap.ts", // 底图平移/点位/路线/飘字/红点按数据逐帧写；createMapArea 旧工厂仅缺件降级；样式全在 prefab
  // 公告跑马灯（#1955）：满宽横条/「公告」标签/视口遮罩/文字样式全烘在 AnnouncementMarquee.prefab，
  // 构造只收养场景实例；setContentSize/setPosition 是「文字按字数撑宽 + 从右缘滚到左缘」的动态
  // 动画（同 AutoBattleTips 飘字口径），实例子件由 gen-game-scene.cjs 烘进 Game.scene，非静态骨架。
  "client/assets/ui/components/hud/AnnouncementMarquee.ts",

  // 活动入口条（#1958 拆自 SmallMap；#2161 单砖拆成 ActEntryButton.prefab，四颗只剩图标 +
  // 红点，无文字）：静态件全烘 prefab，构造只收养场景实例；setContentSize/setPosition 是
  // 「按 prefab 根尺寸收养 + 根位置复位」（同 SmallMap 收养口径），非静态骨架。
  "client/assets/ui/components/hud/ActivityStrip.ts",

  // —— 弹窗 body（#1937 期 3）：50 个文件逐点取证无 TRUE_ISSUE ——
  // 全体系是 #1613/#1627「prefab 主体 + 手拼兜底」范式：Game.ts 51 处 setPrefab 注入，
  // Game.scene 字段全绑 UUID；手拼段一律在 if(!prefab)/if(!view) 缺件降级或 fail-fast，
  // 列表行/卡按数据生成、飘字是反馈、摆位是功能定位——静态骨架全在 prefab。
  "client/assets/ui/components/dialogs/AchievementDialog.ts", // 按数据生成列表行/卡
  "client/assets/ui/components/dialogs/AnnouncementBoardDialog.ts", // 按数据生成列表行/卡
  "client/assets/ui/components/dialogs/AnnouncementNoticeBody.ts", // prefab 契约/填槽
  "client/assets/ui/components/dialogs/AnnouncementNoticeDialog.ts", // prefab 缺件兜底(fail-fast/legacy)
  "client/assets/ui/components/dialogs/AutoRecycleDialog.ts", // 按数据生成列表行/卡
  "client/assets/ui/components/dialogs/BagDialog.ts", // 飘字反馈
  "client/assets/ui/components/dialogs/ChatDialog.ts", // #2164 只按数据实例化消息/选人行并填文字；静态骨架、绘制、尺寸位置与显隐全在 prefab
  "client/assets/ui/components/dialogs/ConfirmDialog.ts", // 外壳/摆位/飘字
  "client/assets/ui/components/dialogs/ContextMenu.ts", // 右键菜单：9 项静态骨架全在 prefab，控制器只剩按锚点摆位（同 HoverTipDialog）
  "client/assets/ui/components/dialogs/ContextMenuBody.ts", // 右键菜单：按可见行数收高度/重排纵坐标（内容驱动尺寸，样式全在 prefab）
  "client/assets/ui/components/dialogs/DeathDialog.ts", // 外壳/摆位/飘字
  "client/assets/ui/components/dialogs/DialogFrameBase.ts", // 外壳/摆位/飘字
  "client/assets/ui/components/dialogs/FashionDialog.ts", // 按数据生成列表行/卡
  "client/assets/ui/components/dialogs/GrowthWardrobeDialog.ts", // 按数据生成列表行/卡
  "client/assets/ui/components/dialogs/GuildPanel.ts", // 飘字反馈
  "client/assets/ui/components/dialogs/HoverTipBody.ts", // prefab 契约/填槽
  "client/assets/ui/components/dialogs/HoverTipDialog.ts", // 外壳/摆位/飘字
  "client/assets/ui/components/dialogs/LeaderboardDialog.ts", // 外壳/摆位/飘字
  "client/assets/ui/components/dialogs/LeaderboardRow.ts", // 行按数据刷新
  "client/assets/ui/components/dialogs/MailDialog.ts", // 按数据生成列表行/卡
  "client/assets/ui/components/dialogs/MallDialog.ts", // 按数据生成列表行/卡
  "client/assets/ui/components/dialogs/MapPreviewBody.ts", // 地图视口/点位按数据
  "client/assets/ui/components/dialogs/MapPreviewDialog.ts", // prefab 缺件兜底(fail-fast/legacy)
  "client/assets/ui/components/dialogs/MapTeleportDialog.ts", // 外壳/摆位/飘字
  "client/assets/ui/components/dialogs/NpcDialog.ts", // 外壳/摆位/飘字
  "client/assets/ui/components/dialogs/PartyDialog.ts", // 按数据生成列表行/卡
  "client/assets/ui/components/dialogs/QuestDetailDialog.ts", // 按数据生成列表行/卡
  "client/assets/ui/components/dialogs/QuestDialog.ts", // 按数据生成列表行/卡
  "client/assets/ui/components/dialogs/RebirthDialog.ts", // 按数据生成列表行/卡
  "client/assets/ui/components/dialogs/ReportDialogBody.ts", // prefab 契约/填槽
  "client/assets/ui/components/dialogs/RoleInfoBody.ts", // prefab 契约/填槽
  "client/assets/ui/components/dialogs/RoleInfoDialog.ts", // 外壳/摆位/飘字
  "client/assets/ui/components/dialogs/SettingsDialog.ts", // prefab 缺件兜底(fail-fast/legacy)
  "client/assets/ui/components/dialogs/SkillDetailDialog.ts", // prefab 缺件兜底(fail-fast/legacy)
  "client/assets/ui/components/dialogs/SkillListDialog.ts", // 飘字反馈
  "client/assets/ui/components/dialogs/SkillRow.ts", // 行按数据刷新
  // 快捷栏槽「往外拖」的幽灵 + 落点高亮：拖拽期间才存在，松手即毁；与 SkillRow / BagGridView 的拖拽视觉同类
  "client/assets/ui/utils/input/ShortcutSlotDragVisual.ts", // 拖拽 ghost/highlight 临时件
  "client/assets/ui/components/dialogs/SocialDialog.ts", // 飘字反馈
  "client/assets/ui/components/dialogs/SoulWardrobeDialog.ts", // 外壳/摆位/飘字
  "client/assets/ui/components/dialogs/TabStrip.ts", // 外壳/摆位/飘字
  "client/assets/ui/components/dialogs/TitleWardrobeDialog.ts", // 成长链按配置生成
  "client/assets/ui/components/dialogs/WarSoulDialog.ts", // 按数据生成列表行/卡
  "client/assets/ui/components/dialogs/WarehouseDialog.ts", // 外壳/摆位/飘字
  "client/assets/ui/components/dialogs/WorldMapBody.ts", // 地图视口/点位按数据
  "client/assets/ui/components/dialogs/WorldMapDialog.ts", // 地图视口/点位按数据
  "client/assets/ui/components/dialogs/ZoneSelectBody.ts", // 按数据生成列表行/卡
  "client/assets/ui/components/dialogs/NobleDialog.ts", // #1951 设计稿 34：按 nobleTiers/statuses 生成档位行与特权图标
  "client/assets/ui/components/dialogs/NobleBody.ts", // #1951：prefab 契约/填槽（静态件全在 prefab）
  "client/assets/ui/components/dialogs/ZoneSelectDialog.ts", // 飘字反馈
  "client/assets/ui/components/dialogs/dialog-kit.ts", // 外壳/摆位/飘字
  "client/assets/ui/components/dialogs/rebirth-confirm.ts", // 飘字反馈
  "client/assets/ui/components/dialogs/tab-kit.ts", // 外壳/摆位/飘字
  // —— 期 4：helpers/parts 工具库（#1939 两子代理逐点取证无 TRUE_ISSUE）——
  // 这些是「按参数造节点」的通用工厂，静态骨架全在 prefab/组件；动态性由调用方决定：
  // 弹窗体系是 #1613/#1627「prefab 主体 + 缺件兜底」，core 世界实体/飘字全是数据驱动。
  // skill-parts.ts 两个函数已零调用（调用方 #1857 改 fail-fast）→ 整文件删除，不入清单。
  "client/assets/ui/helpers/UiHelper.ts", // 引擎基础元素工厂（只封 Cocos 组件，无业务样式）
  "client/assets/ui/helpers/parts/ui-parts.ts", // 基础工厂薄代理，调用方定动态
  "client/assets/ui/helpers/parts/dialog-builder.ts", // 弹窗 prefab 化 + hover 详情按数据
  "client/assets/ui/helpers/parts/growth-parts.ts", // 成长链卡按配置生成
  "client/assets/ui/helpers/parts/item-parts.ts", // 掉落/格子/边框按数据生成
  "client/assets/ui/helpers/parts/role-parts.ts", // 世界实体头顶/预览/属性行按数据
  "client/assets/ui/helpers/parts/monster-parts.ts", // 世界实体一只一个 + 调试范围
  "client/assets/ui/helpers/parts/tip-fx.ts", // 飘字/战斗反馈运行时生成
  // —— 期 5：场景件与散布件（GuideOverlay 是真静态手拼，单独 issue 补 prefab，不在此列）——
  // 世界实体/外观：主角与实体按数据一只一个，装备/时装外显按佩戴数据重建与 8 向摆位
  "client/assets/ui/components/role/RoleDisplay.ts", // 主角世界实体 + 头顶件 + 外显动画
  "client/assets/ui/components/role/RoleAppearance.ts", // 衣/武外观按装备数据与 8 向摆位
  "client/assets/ui/components/map/MapObjectSpawner.ts", // NPC/传送点按快照生成
  "client/assets/ui/components/map/CollisionAreaSpawner.ts", // 碰撞区按快照多边形生成
  // 按数据生成的行/格：签名比对增量刷新、拖拽临时件松手即毁
  "client/assets/ui/components/panel/CheckRow.ts", // 勾选行按 items[] 生成
  "client/assets/ui/components/panel/BagGridView.ts", // 背包格 + 拖拽 ghost/highlight
  "client/assets/ui/components/panel/WarehouseGridView.ts", // 仓库格按数据增量刷新
  "client/assets/ui/components/panel/RoleInShowView.ts", // 内观按装备 + bbox 重建
  // 交互态/功能定位/飘字
  "client/assets/ui/components/input/Draggable.ts", // 拖动标题栏搬弹窗（事件驱动位移）
  "client/assets/ui/utils/net/NetDiagnostics.ts", // 默认关的诊断层，按 RTT 数据刷新
  "client/assets/ui/controllers/ActivityController.ts", // 活动开启条件飘字
  "client/assets/ui/utils/net/NetworkSetup.ts", // 请求失败飘字反馈
  // 场景件（有 prefab 骨架或不进正式 HUD 的临时层）
  "client/assets/ui/RoleSelector.ts", // 选角列表按角色数据生成（role-parts 工厂）
  // #2142：Loading 静态骨架（背景/环/文字/底部条/四阶段）已烘进 Loading.scene，
  // 残留 5 处全部是失败面板的动态创建（配置拉取失败才出现、重试即销毁——典型 DYNAMIC_CONTENT）
  "client/assets/ui/Loading.ts", // 仅失败面板动态内容；静态件已进场景
  "client/assets/ui/Login.ts", // 登录界面动态反馈
  "client/assets/ui/Game.ts", // 组合根：动态注入/切换，非静态骨架
  // —— 期 5 收官（#1943）：GuideOverlay 静态骨架已进 GuideOverlay.prefab ——
  // 气泡底板（GuideBubbleBg 自绘）/三枚 TextLabel/两枚 ToneButton 与 mask/frame 的
  // Graphics 载体全烘在 prefab；残留 7 处 = 撑屏 setContentSize（遮罩层必须等于屏幕）、
  // 气泡跟随洞位与按钮贴缘的 setPosition（功能定位）、完成/跳过飘字（反馈）。
  "client/assets/ui/components/GuideOverlay.ts", // 引导遮罩：骨架在 prefab，残留全是功能定位
]);

function walk(dir, out = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(full, out);
    else if (entry.name.endsWith(".ts")) out.push(full);
  }
  return out;
}

/** 代码行才计数：注释里写「不 setContentSize」不该把自己判成违规 */
function countViolations(source) {
  const code = source
    .split("\n")
    .map((line) => {
      const t = line.trim();
      return t.startsWith("//") || t.startsWith("*") || t.startsWith("/*") ? "" : line;
    })
    .join("\n");
  let total = 0;
  for (const [re] of PATTERNS) total += (code.match(re) || []).length;
  return total;
}

const files = walk(UI_DIR)
  // Windows 的 path.relative 给反斜杠；清单一律用正斜杠，先归一再判白名单
  .map((f) => path.relative(ROOT, f).replace(/\\/g, "/"))
  .filter((f) => !LIB_DRAWERS.has(f) && !DYNAMIC_CONTENT.has(f))
  .sort();
const current = {};
for (const rel of files) {
  const n = countViolations(fs.readFileSync(path.join(ROOT, rel), "utf8"));
  if (n > 0) current[rel] = n;
}

if (WRITE) {
  fs.writeFileSync(BASELINE_FILE, `${JSON.stringify(current, null, 2)}\n`);
  console.log(`基线已重算：${Object.keys(current).length} 个文件有存量手拼调用（只许降不许升）`);
  process.exit(0);
}

const baseline = fs.existsSync(BASELINE_FILE) ? JSON.parse(fs.readFileSync(BASELINE_FILE, "utf8")) : {};
const errors = [];
for (const [rel, count] of Object.entries(current)) {
  const allowed = baseline[rel] ?? 0;
  if (count > allowed) {
    const reason = allowed === 0 ? "新文件一处都不许有" : `基线 ${allowed}`;
    errors.push(`${rel}：${count} 处生成 / 改样式调用（${reason}）`);
  }
}
for (const rel of Object.keys(baseline)) {
  if (!(rel in current)) errors.push(`${rel}：基线里的文件消失了/违规清零 —— 跑 --write 把基线降下来`);
}

if (errors.length) {
  console.error("UI prefab-only 守点失败：");
  for (const e of errors) console.error(`  ${e}`);
  console.error("修法：把静态件做进 prefab（生成器是唯一来源），代码只传数据 / 事件；存量归零后跑 --write。");
  process.exit(1);
}
console.log(`UI prefab-only 守点通过：${files.length} 个 UI 脚本（另豁免自绘组件 ${LIB_DRAWERS.size} + 动态内容 ${DYNAMIC_CONTENT.size}），${Object.keys(current).length} 个存量文件均未回潮`);
