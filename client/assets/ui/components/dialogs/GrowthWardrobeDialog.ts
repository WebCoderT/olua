import { Label, Node, ScrollView, Size, UITransform, Vec2, instantiate, isValid } from "cc";
import GameUiHelper from "../../helpers/GameUiHelper";
import LayerManager from "../../core/LayerManager";
import StorageManager from "../../core/StorageManager";
import RoleUIManager from "../../core/RoleUIManager";
import UiHelper from "../../helpers/UiHelper";
import { blockClickThrough } from "../../utils/input/UiHit";
import { drawVectorIcon } from "../../helpers/VectorIcon";
import { icons } from "../../../configs/layout/icons";
import { createTabStrip, paintTabStrip } from "./tab-kit";
import { adoptNestedShell } from "./dialog-kit";
import TabStrip from "./TabStrip";
import TabItem from "./TabItem";
import GrowthWardrobeBody from "./GrowthWardrobeBody";
import GlassPanel from "../common/GlassPanel";
import ToneButton from "../common/ToneButton";
import type { ToneKey } from "../../../configs/layout/sizes";
import { getText } from "../../../configs/texts";
import { titleWardrobeLayout } from "../../../configs/hudLayout";
import { clearChildren } from "../../utils/node/NodeTree";
import type { Role } from "../../../entities/Role";
import type { SoulLevelConfig } from "../../../types/soul";
import type { TitleLevelConfig } from "../../../types/title";
import type { WardrobeBadge } from "../../helpers/parts/growth-parts";

/**
 * 总览列表里的档位配置（称号 / 元神：label / description / attributes 同形）
 *
 * 两者的**身份字段不同名**：称号是行 `id`（#1727 起没有等级号）、元神是 `level`。
 * 所以引擎不直接读它，一律走 `config.keyOf(item)`。
 */
type WardrobeLevelConfig = TitleLevelConfig | SoulLevelConfig;

/**
 * 两个总览弹窗的差异点（称号总览 / 元神总览共用同一份引擎，#1406）
 *
 * 引擎只认这张表：链、配置读取、属性键、动画工厂、三个槽位的取值。
 * kind 同时是 StorageManager.wearGrowth 的参数与属性兜底键前缀。
 */
export interface GrowthWardrobeConfig {
  kind: "title" | "soul";
  layout: typeof titleWardrobeLayout;
  /** 升级链（= 运营配置的 upgradeOrder；总览按链序列出全部档） */
  chain: readonly WardrobeLevelConfig[];
  /**
   * 「全部」页签的展示清单（#1428：称号传 titles 全量含发放/未放出渠道，升级链在前）。
   * 缺省 = chain（元神不传）；「已获得」页签也按这份清单过滤。
   */
  catalog?: readonly WardrobeLevelConfig[];
  /**
   * 单档「已获得」判定（#1428：全量清单里非升级链档按链外判未获得）。
   * 缺省按 chain 链序 ≤ 进度（与升级弹窗同一口径）。
   */
  ownedOf?: (role: Role, item: WardrobeLevelConfig) => boolean;
  /**
   * 这一档的身份键：称号取 `id`、元神取 `level`
   *
   * 槽位（progress / worn / effective）与选中态用的都是这个数 —— 引擎里不许出现 `item.level`。
   */
  keyOf: (item: WardrobeLevelConfig) => number;
  getLevel(key: number): WardrobeLevelConfig | null;
  /** 右栏属性行的键与文案（titleAttributeLabels / soulAttributeLabels） */
  attributeLabels: ReadonlyArray<{ key: string; label: string }>;
  /** 中栏预览动画（createTitleAnimation / createSoulAnimation） */
  createAnimation(config: WardrobeLevelConfig): Node;
  /** 三个槽位在角色数据上的取值（进度槽判定「已获得」，链序由链 index 比） */
  progressOf(role: Role): number;
  wornOf(role: Role): number;
  effectiveOf(role: Role): number;
  /**
   * 页签条用 TabBar.prefab（#1417：用户拍板「先在称号总览用，看效果再推广」）。
   * 缺省 false = tab-kit 代码路径（元神总览与六个多页弹窗的现状）。
   */
  tabStripPrefab?: boolean;
}

/**
 * 成长线总览弹窗引擎（稿 25 称号总览 / 26 元神总览，#1406 双槽位）
 *
 * 左：页签（全部 / 已获得）+ 「不佩戴」空卡 + 全链档列表（佩戴中 pill / 生效中 pill / 已获得圆点 / 未获得压暗）
 * 中：所选档预览（动画 + 名称 / 描述 / 来源行——来源行说明该档在链上的位置与两个槽位的状态）
 * 右：属性对比（所选档较「属性生效中」档的差值，升 jade / 降朱红 / 平 text-4）
 *     + 佩戴外显 / 属性生效双按钮（各管各的槽位，已处于该状态置灰）+ showline
 *
 * 佩戴切换走 StorageManager.wearGrowth（服务端权威，本地不预检链序），成功后整体刷新；
 * 佩戴槽变化时 RoleUIManager 同步换主角头顶的名牌 / 灵体。升级仍走升级弹窗，本窗零扣费。
 *
 * #1607 批 3d 起内容层优先来自 `ui/prefabs/dialogs/WardrobeOverviewDialog.prefab`
 * （同一份 prefab + 同一个 `GrowthWardrobeBody`，两窗只差 `GrowthWardrobeConfig`，#1689 合并）；
 * prefab 未注入或引用不全时退回原来的「代码手拼」路径（`buildLegacy`）。
 */
export class GrowthWardrobeDialog {
  /** 当前预览的档位（0 = 「不佩戴」空卡；点击左侧卡片切换） */
  private selected = 0;
  /** 当前页签（all = 全链档，owned = 只看已获得） */
  private tab: "all" | "owned" = "all";
  /** 弹窗内的可刷新部件 */
  private listContent: Node | null = null;
  private tabNodes: Map<"all" | "owned", Node> | null = null;
  private tabLabels: Map<"all" | "owned", Node> | null = null;
  /** 页签条 prefab 实例（config.tabStripPrefab 时走它；paint 选中态） */
  private tabStrip: TabStrip | null = null;
  /** prefab 路径的两颗实体页签（prefab 化后优先；paint 走 TabItem.setActive） */
  private tabItems: Map<"all" | "owned", TabItem> | null = null;
  private animationSlot: Node | null = null;
  private animationNode: Node | null = null;
  private infoSlot: Node | null = null;
  private attributeSlot: Node | null = null;
  private wearButton: Node | null = null;
  private effectiveButton: Node | null = null;
  /** prefab 路径的本体组件（null = 手拼路径） */
  private view: GrowthWardrobeBody | null = null;

  constructor(private readonly config: GrowthWardrobeConfig) {}

  /** 组件库基础件（#1422）：玻璃底板 instantiate——位置/尺寸调用方给，配色归 GlassPanel.prefab 的 @property */
  private makeGlassPanel(name: string, spec: { position: Vec2; size: Size }): Node {
    const prefab = GlassPanel.getPrefab();
    if (!prefab) {
      throw new Error("GlassPanel.prefab 未注入：请确认 Game 场景 Game 组件的 glassPanelPrefab 字段已绑定（#1422）");
    }
    const node = instantiate(prefab);
    node.name = name;
    node.setPosition(spec.position.x, spec.position.y, 0);
    node.getComponent(UITransform)!.setContentSize(spec.size.width, spec.size.height);
    return node;
  }

  /** 组件库基础件（#1422）：tone 按钮 instantiate——档位/尺寸/文案调用方给，配色归 ToneButton.prefab 的 tone 映射 */
  private makeToneButton(name: string, text: string, position: Vec2, size: Size, fontSize: number, tone: ToneKey): Node {
    const prefab = ToneButton.getPrefab();
    if (!prefab) {
      throw new Error("ToneButton.prefab 未注入：请确认 Game 场景 Game 组件的 toneButtonPrefab 字段已绑定（#1422）");
    }
    const node = instantiate(prefab);
    node.name = name;
    node.setPosition(position.x, position.y, 0);
    node.getComponent(UITransform)!.setContentSize(size.width, size.height);
    const button = node.getComponent(ToneButton)!;
    button.fontSize = fontSize;
    button.setTone(tone);
    button.setText(text);
    // 鼠标通道命中拦截：ToneButton.start 里也拦（组件自足），这里显式再拦一次是幂等的
    // （blockClickThrough 对同一节点只登记一次），也让点击穿透审计在调用点可见（旧 createPlateButton 同款）
    blockClickThrough(node);
    return node;
  }

  /** 打开弹窗（默认选中当前佩戴档；没佩戴时停在当前生效档，再没有则「不佩戴」空卡） */
  open() {
    const layout = this.config.layout;
    const role = StorageManager.findOnlineRole();
    this.selected = role ? this.defaultSelected(role) : 0;
    // 同一实例反复开时先清上一轮的部件引用（prefab / 手拼两条路径共用这些字段）
    this.view = null;
    this.listContent = null;
    this.tabNodes = null;
    this.tabLabels = null;
    this.tabStrip = null;
    this.tabItems = null;
    this.animationSlot = null;
    this.animationNode = null;
    this.infoSlot = null;
    this.attributeSlot = null;
    this.wearButton = null;
    this.effectiveButton = null;
    const dialog = GameUiHelper.createDialog(layout.name, layout.title, new Vec2(), layout.size, layout.eyebrow);
    // 页签文案（全部 = 展示清单长度；已获得 = 清单里已获得的档数）—— 两条路径都要，先算
    const catalog = this.config.catalog ?? this.config.chain;
    const ownedCount = role ? catalog.filter((item) => this.isOwned(role, item)).length : 0;
    const tabTexts = [getText("label_wardrobe_tab_all", { count: `${catalog.length}` }), getText("label_wardrobe_tab_owned", { count: `${ownedCount}` })];
    this.view = this.mountPrefab(dialog);
    if (this.view) this.mountFromPrefab(tabTexts);
    else this.buildLegacy(dialog, tabTexts);
    // #1717 prefab 带真壳时，把内层壳的整窗行为绑到外层 dialog（关闭/拖拽/置顶）
    adoptNestedShell(dialog);
    LayerManager.addDialogToUILayer(dialog);
    // 初始选中态首绘（#1417 顺带修：#1406 起两条路径都漏了打开时的首绘，页签要等第一次点击才有底色）
    this.paintTabs();
    this.refresh();
  }

  /**
   * prefab 路径：实例化本体（两窗共用一份 prefab）
   *
   * @returns 成功时返回 Body；未注入 / 引用不全返回 null（调用方退回手拼）
   */
  private mountPrefab(dialog: Node): GrowthWardrobeBody | null {
    const prefab = GrowthWardrobeBody.getPrefab();
    if (!prefab) {
      console.warn(`GrowthWardrobeDialog(${this.config.kind}): wardrobeOverviewDialogPrefab 未注入（Game.wardrobeOverviewDialogPrefab），退回代码手拼（#1607）`);
      return null;
    }
    const node = instantiate(prefab);
    const view = node.getComponent(GrowthWardrobeBody);
    if (!view || !view.isComplete()) {
      console.warn("GrowthWardrobeDialog: prefab @property 引用不全，退回代码手拼（#1607）");
      node.destroy();
      return null;
    }
    dialog.addChild(node);
    return view;
  }

  /** prefab 路径的接线：静态件引用全部来自 Body（别 getChildByName —— prefab 根是弹窗的子节点，#1599） */
  private mountFromPrefab(tabTexts: readonly string[]) {
    const view = this.view;
    if (!view) return;
    this.listContent = view.content;
    this.animationSlot = view.stageSlot;
    this.infoSlot = view.infoSlot;
    this.attributeSlot = view.attributeSlot;
    this.wearButton = view.wearButton?.node ?? null;
    this.effectiveButton = view.effectiveButton?.node ?? null;
    // 页签（#1681）：一条 TabBar.prefab 实例装两颗页签，文案 / 选中 / 回调一次交全。
    // 仍留 tabItems 这张表：paintTabs() 与其它路径（TabStrip 骨架 / tab-kit）共用同一套重画口径。
    const tabBar = view.tabBar;
    if (tabBar) {
      tabBar.setup({
        keys: ["all", "owned"],
        texts: tabTexts,
        active: this.tab,
        namePrefix: this.config.layout.list.name,
        onSelect: (tab) => this.selectTab(tab),
      });
      const all = tabBar.itemAt(0);
      const owned = tabBar.itemAt(1);
      if (all && owned) this.tabItems = new Map([["all", all], ["owned", owned]]);
    }
    // 双按钮：ToneButton.onTap 自带鼠标通道拦穿透
    view.wearButton?.onTap(() => void this.wear("worn"), this);
    view.effectiveButton?.onTap(() => void this.wear("effective"), this);
    // 提示行文案在 layout 里（prefab 里烘的是同一份，运行时再写一次，防配置改动后漂移）
    view.setShowline(this.config.layout.showline.text);
  }

  /**
   * 代码手拼路径（prefab 未注入时的兜底）：中栏容器 / 页签 / 列表 / 槽位 / 分隔线 / 双按钮 / 提示行
   *
   * 与改造前逐节点一致；页签仍按 `config.tabStripPrefab` 分叉（称号走 TabBar.prefab，元神走 tab-kit）。
   */
  private buildLegacy(dialog: Node, tabTexts: readonly string[]) {
    const layout = this.config.layout;
    // 中栏容器（稿 .wcenter：#1422 起玻璃底板来自 GlassPanel.prefab，配色归 prefab 的 @property）
    dialog.addChild(this.makeGlassPanel("wardrobe_center", layout.center));
    // 左：页签（全部 / 已获得）——#1417 起 config.tabStripPrefab 的弹窗走 TabBar.prefab 骨架
    // （条根摆位 = 布局 columns 首尾中心的中点，条内居中排布正好落回原 columns），其余走 tab-kit 代码路径
    const wardrobeTabs = ["all", "owned"] as const;
    if (this.config.tabStripPrefab) {
      const prefab = TabStrip.getPrefab();
      if (!prefab) {
        throw new Error("TabBar.prefab 未注入：请确认 Game 场景 Game 组件的 tabStripPrefab 字段已绑定（#1417）");
      }
      const stripNode = instantiate(prefab);
      stripNode.name = `${layout.list.name}_tabs`;
      // 条根摆到布局 columns 的中点上，条内居中排布正好落回原 columns（页签中心 = 条根 x ± 半步进）
      const columns = layout.tabs.columns;
      stripNode.setPosition((columns[0] + columns[columns.length - 1]) / 2, layout.tabs.y, 0);
      this.tabStrip = stripNode.getComponent(TabStrip)!;
      this.tabStrip.build<"all" | "owned">({ tabs: wardrobeTabs, texts: tabTexts, namePrefix: layout.list.name, onSelect: (tab) => this.selectTab(tab) });
      dialog.addChild(stripNode);
    } else {
      const { nodes, labels } = createTabStrip(dialog, layout.list.name, wardrobeTabs, tabTexts, layout.tabs, (tab) => this.selectTab(tab));
      this.tabNodes = nodes;
      this.tabLabels = labels;
    }
    // 左：档位列表（可上下滑动；位置在页签之下，见 layout.list）
    const list = GameUiHelper.createScrollView(`${layout.list.name}_scroll`, layout.list.position, layout.list.size, layout.list.gap, 3);
    this.listContent = list.getComponent(ScrollView).content;
    dialog.addChild(list);
    // 中：预览动画与信息（槽位节点内容随选中档重建）
    this.animationSlot = UiHelper.createGroupNode("wardrobe_animation_slot", layout.animation.position);
    dialog.addChild(this.animationSlot);
    this.infoSlot = UiHelper.createGroupNode("wardrobe_info_slot", new Vec2());
    dialog.addChild(this.infoSlot);
    // 右：属性对比 / 动作区分隔线 / 双按钮 / showline
    this.attributeSlot = UiHelper.createGroupNode("wardrobe_attribute_slot", layout.attribute.position);
    dialog.addChild(this.attributeSlot);
    dialog.addChild(GameUiHelper.createGrowthCostDivider("wardrobe_action_divider", { leftX: layout.actions.divider.leftX, rightX: layout.actions.divider.rightX, line: { y: layout.actions.divider.y, width: layout.actions.divider.width, color: layout.actions.divider.color } }));
    this.wearButton = this.makeToneButton("wardrobe_wear_button", layout.actions.wear.text, layout.actions.wear.position, layout.actions.wear.size, layout.actions.wear.fontSize, "primary");
    this.wearButton.on(Node.EventType.TOUCH_END, async () => this.wear("worn"), this);
    dialog.addChild(this.wearButton);
    this.effectiveButton = this.makeToneButton("wardrobe_effective_button", layout.actions.effective.text, layout.actions.effective.position, layout.actions.effective.size, layout.actions.effective.fontSize, "primary");
    this.effectiveButton.on(Node.EventType.TOUCH_END, async () => this.wear("effective"), this);
    dialog.addChild(this.effectiveButton);
    dialog.addChild(GameUiHelper.createGrowthShowline("wardrobe_showline", layout.showline.text, layout.showline));
  }

  /** 重画页签选中态（prefab 的 TabItem / TabBar.prefab / tab-kit 三条路径） */
  private paintTabs() {
    if (this.tabStrip) {
      this.tabStrip.paint(this.tab);
      return;
    }
    if (this.tabItems) {
      this.tabItems.get("all")?.setActive(this.tab === "all");
      this.tabItems.get("owned")?.setActive(this.tab === "owned");
      return;
    }
    if (this.tabNodes && this.tabLabels) {
      paintTabStrip(this.tabNodes, this.tabLabels, ["all", "owned"] as const, this.tab, this.config.layout.tabs);
    }
  }

  /** 切页签：只重画页签与列表（中右两栏与页签无关，不动） */
  private selectTab(tab: "all" | "owned") {
    if (this.tab === tab) return;
    this.tab = tab;
    this.paintTabs();
    this.refreshList();
  }

  /** 佩戴 / 生效（slot = 双槽位之一）：服务端写档，成功后刷新外显与整窗 */
  private async wear(slot: "worn" | "effective") {
    const level = this.selected;
    // 「不佩戴」空卡只有佩戴槽有意义（隐藏名牌 / 灵体）；属性生效槽不存在「空」档
    if (level === 0 && slot === "effective") return;
    // #1430：未获得档只是预览，不发佩戴请求（服务端本就以 409 拒绝，客户端别发无效请求）
    const role = StorageManager.findOnlineRole();
    const item = level > 0 ? this.config.getLevel(level) : null;
    if (level > 0 && (!role || !item || !this.isOwned(role, item))) return;
    if (await StorageManager.wearGrowth(this.config.kind, slot, level)) {
      if (slot === "worn") {
        if (this.config.kind === "title") RoleUIManager.updateTitleShow();
        else RoleUIManager.updateSoulShow();
      }
      this.refresh();
    }
  }

  /** 打开时默认选中的档：佩戴档 → 生效档 → 进度档 → 「不佩戴」空卡（都不在链上时） */
  private defaultSelected(role: Role): number {
    const onChain = (key: number) => key > 0 && this.config.chain.some((item) => this.config.keyOf(item) === key);
    const worn = this.config.wornOf(role);
    if (onChain(worn)) return worn;
    const effective = this.config.effectiveOf(role);
    if (onChain(effective)) return effective;
    const progress = this.config.progressOf(role);
    if (onChain(progress)) return progress;
    return 0;
  }

  /** 整体刷新（选中档切换、佩戴成功后调用）：列表 / 动画 / 信息 / 属性对比 / 双按钮全部重建 */
  private refresh() {
    this.refreshList();
    const role = StorageManager.findOnlineRole();
    if (!role || !this.animationSlot || !this.infoSlot || !this.attributeSlot) return;
    const layout = this.config.layout;
    // 中间动画：先销毁旧的再重建（0 = 「不佩戴」空卡，无动画可放）
    if (this.animationNode && isValid(this.animationNode)) this.animationNode.destroy();
    this.animationNode = null;
    const config = this.selected > 0 ? this.config.getLevel(this.selected) : null;
    if (config) {
      this.animationNode = this.config.createAnimation(config);
      this.animationSlot.addChild(this.animationNode);
    }
    // 中间信息：名称 / 描述 / 来源行（空卡只有来源行说明「不佩戴」的语义）
    clearChildren(this.infoSlot);
    const info = layout.info;
    if (config) {
      this.infoSlot.addChild(UiHelper.createLabel("wardrobe_name", config.label, info.name.color, info.name.fontSize, info.name.position, info.name.size));
      // 描述是长文本：换行 + 定高（position.y 是文字块上边缘）
      this.infoSlot.addChild(
        UiHelper.createWrappedLabel("wardrobe_desc", config.description, info.description.color, info.description.fontSize, info.description.lineHeight, info.description.position, info.description.width, undefined, info.description.height),
      );
    }
    // 来源行：金勾图标 + 组合文案（链上位次 + 两槽位状态）
    const source = UiHelper.createGroupNode("wardrobe_source", info.source.position);
    const iconSize = info.source.iconSize;
    const icon = UiHelper.createNode("wardrobe_source_icon", new Vec2(-info.source.size.width / 2 + iconSize / 2, 0), new Size(iconSize, iconSize));
    drawVectorIcon(icon, icons.growthCheck, new Size(iconSize, iconSize), info.source.iconColor, 1.7);
    source.addChild(icon);
    const textLeft = -info.source.size.width / 2 + iconSize + 6;
    source.addChild(
      UiHelper.createLabel("wardrobe_source_text", this.sourceText(role), info.source.color, info.source.fontSize, new Vec2(textLeft + (info.source.size.width - iconSize - 6) / 2, 0), new Size(info.source.size.width - iconSize - 6, info.source.size.height), Label.HorizontalAlign.LEFT),
    );
    this.infoSlot.addChild(source);
    // 右侧属性对比：所选档较生效档的差值（生效档不存在时没有基线，只列数值不给差值）
    clearChildren(this.attributeSlot);
    this.attributeSlot.addChild(this.attributeList(role));
    // 双按钮状态（置灰走 grayscale，文案随状态换）
    this.paintButtons(role);
  }

  /** 左列表（切页签与整体刷新都走它）：页签过滤 + 空卡 + 全链档 */
  private refreshList() {
    const role = StorageManager.findOnlineRole();
    if (!this.listContent || !role) return;
    const layout = this.config.layout;
    clearChildren(this.listContent);
    // 「不佩戴」空卡（稿 .witem.none）：step「空」、名称按窗给（隐藏名牌 / 灵体）；常亮可选（owned=true 只为不压暗）
    this.listContent.addChild(
      GameUiHelper.createWardrobeCard(`${layout.list.name}_none`, layout.noneCard.stepText, layout.noneCard.label, null, true, this.selected === 0, layout.list, () => {
        if (this.selected === 0) return;
        this.selected = 0;
        this.refresh();
      }, true),
    );
    const catalog = this.config.catalog ?? this.config.chain;
    /** 进度档在链上的位置（-1 = 不在链上，按档位键兜底判定「已获得」，同升级弹窗口径） */
    const progress = this.config.progressOf(role);
    const currentIndex = this.config.chain.findIndex((item) => this.config.keyOf(item) === progress);
    // ownedOf 优先（#1428 全量清单里的链外档不能走链序兜底——indexOf 会拿到 -1 而误判已获得）
    const owned = this.config.ownedOf
      ? (item: WardrobeLevelConfig) => this.config.ownedOf!(role, item)
      : (item: WardrobeLevelConfig) => (currentIndex >= 0 ? this.config.chain.indexOf(item) <= currentIndex : this.config.keyOf(item) <= progress);
    const worn = this.config.wornOf(role);
    const effective = this.config.effectiveOf(role);
    const items = this.tab === "all" ? catalog : catalog.filter(owned);
    items.forEach((item, index) => {
      const isOwned = owned(item);
      // 徽标优先级：佩戴 pill > 生效 pill > 已获得圆点 > 无（未获得）
      const key = this.config.keyOf(item);
      const badge: WardrobeBadge = isOwned && key === worn ? "wear" : isOwned && key === effective ? "effective" : isOwned ? "dot" : null;
      this.listContent.addChild(
        // 圆徽显示「第几档」（列表位置，1 起）：称号的 key 是内部行 id，不能拿去当编号给人看
        GameUiHelper.createWardrobeCard(`${layout.list.name}_${key}`, `${index + 1}`, item.label, badge, isOwned, key === this.selected, layout.list, () => {
          // #1430：未获得档也可以预览（压暗但可选，paintWardrobeCard 选中保持全亮）；
          // 动作双按钮由 paintButtons 置禁用态拦住，服务端校验兜底
          if (this.selected === key) return;
          this.selected = key;
          this.refresh();
        }),
      );
    });
  }

  /** 中栏来源行文案：空卡走固定说明；有档 = 链上位次 + 槽位状态组合（#1430 链外档走专用说明） */
  private sourceText(role: Role): string {
    const key = this.config.kind === "title" ? "label_wardrobe_source_title" : "label_wardrobe_source_soul";
    if (this.selected === 0) return getText("label_wardrobe_source_none");
    const index = this.config.chain.findIndex((item) => this.config.keyOf(item) === this.selected);
    if (index < 0) return getText("label_wardrobe_source_locked");
    const worn = this.config.wornOf(role);
    const effective = this.config.effectiveOf(role);
    const state =
      this.selected === worn && this.selected === effective
        ? getText("label_wardrobe_state_both")
        : this.selected === worn
          ? getText("label_wardrobe_state_worn")
          : this.selected === effective
            ? getText("label_wardrobe_state_effective")
            : this.chainOwned(role, this.selected)
              ? getText("label_wardrobe_state_owned")
              : getText("label_wardrobe_state_locked");
    return getText(key, { index: `${index >= 0 ? index + 1 : this.selected}`, state });
  }

  /** 所选档是否已获得（按链序，与列表同判定） */
  private chainOwned(role: Role, key: number): boolean {
    const progress = this.config.progressOf(role);
    const currentIndex = this.config.chain.findIndex((item) => this.config.keyOf(item) === progress);
    const index = this.config.chain.findIndex((item) => this.config.keyOf(item) === key);
    if (index < 0) return false;
    return currentIndex >= 0 ? index <= currentIndex : key <= progress;
  }

  /** 单档「已获得」判定（#1428）：config.ownedOf 优先（全量清单的链外档不走链序），缺省按 chain 链序 */
  private isOwned(role: Role, item: WardrobeLevelConfig): boolean {
    if (this.config.ownedOf) return this.config.ownedOf(role, item);
    return this.chainOwned(role, this.config.keyOf(item));
  }

  /** 右栏属性对比列表：所选档数值 + 较生效档差值（方向三色）；
   *  选「不佩戴」空卡时列生效档的数值（当前实际在生效的属性，没有差值）；无生效基线时只列空占位 */
  private attributeList(role: Role) {
    const layout = this.config.layout;
    const effectiveLevel = this.config.effectiveOf(role);
    const effectiveConfig = effectiveLevel > 0 ? this.config.getLevel(effectiveLevel) : null;
    const shown = this.selected > 0 ? this.config.getLevel(this.selected) : effectiveConfig;
    const baseline = effectiveLevel > 0 && this.selected !== effectiveLevel ? effectiveConfig : null;
    const attributesOf = (config: WardrobeLevelConfig | null) => (config ? (config.attributes as unknown as Record<string, number | [number, number]>) : null);
    const rows = this.config.attributeLabels.map((item) => {
      const value = attributesOf(shown)?.[item.key];
      const base = attributesOf(baseline)?.[item.key];
      if (!shown || value === undefined) return { label: item.label, valueText: "-", diffText: null };
      if (!baseline || base === undefined) {
        return { label: item.label, valueText: GameUiHelper.formatSoulAttributeValue(value), diffText: null };
      }
      const diff = GameUiHelper.wardrobeDiff(value, base);
      return {
        label: item.label,
        valueText: GameUiHelper.formatSoulAttributeValue(value),
        diffText: diff.text,
        diffColor: diff.tone === "up" ? layout.attribute.diffUp : diff.tone === "down" ? layout.attribute.diffDown : layout.attribute.diffFlat,
      };
    });
    return GameUiHelper.createGrowthAttributeList("wardrobe_attribute_list", getText("label_wardrobe_attr_title"), rows, layout.attribute);
  }

  /** 双按钮状态文案与可用态（#1430：未获得档预览时双按钮禁用；置灰走 disabled 档配色，文案同升级弹窗只换静态词） */
  private paintButtons(role: Role) {
    const layout = this.config.layout;
    // 选中档的已获得判定（空卡视为可用 —— 佩戴槽的「不佩戴」是合法动作）
    const selectedConfig = this.selected > 0 ? this.config.getLevel(this.selected) : null;
    const selectedOwned = this.selected === 0 || (!!selectedConfig && this.isOwned(role, selectedConfig));
    if (this.wearButton) {
      const button = this.wearButton.getComponent(ToneButton);
      if (button) {
        const worn = this.config.wornOf(role);
        button.setInteractable(selectedOwned);
        button.setText(this.selected === 0 ? layout.actions.wear.hideText : this.selected === worn ? layout.actions.wear.wornText : layout.actions.wear.text);
      }
    }
    if (this.effectiveButton) {
      const button = this.effectiveButton.getComponent(ToneButton);
      if (button) {
        const effective = this.config.effectiveOf(role);
        button.setInteractable(selectedOwned);
        button.setText(this.selected > 0 && this.selected === effective ? layout.actions.effective.onText : layout.actions.effective.text);
      }
    }
  }
}
