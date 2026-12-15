/**
 * 弹窗骨架与按钮零件：弹窗框/玻璃板/眉题/按钮五档/悬停详情行/物品详情弹窗
 *
 * 由 GameUiHelper.ts 按域拆出（epic #1115 批次 1，机械搬移零行为变化）：
 * 原类 static 方法改为模块函数；调用方仍经 GameUiHelper 默认导出使用，本文件不直接消费。
 */


import { Color, Graphics, instantiate, isValid, Label, Layout, Node, Size, UITransform, Vec2 } from "cc";
import UiHelper from ".././UiHelper";
import VectorPlate from "../../components/common/VectorPlate";
import DialogFrame from "../../components/dialogs/DialogFrame";
import { getText } from "../../../configs/texts";
import { monsterLabelOf } from "../../../configs/game-config";
import { Equipment, Goods, isEquipment } from "../../../types/good";
import { goodShowAttributes } from "../../../configs/good";
import { equipmentAttributeDiffs, equipmentCombatValue, equipmentSlots, formatSignedAttributeValue, getEquipmentNameParts, getRecyclePrice, splitEquipmentNameOccupation } from "../../../configs/equipments";
import { detailBackgroundResource, resolveEquipmentDetailBackground } from "../../../configs/background";
import LayerManager from "../../core/LayerManager";
import { getPopupPosition } from "../../utils/layout/ScreenLayout";
import { T, uiSize } from "../../../configs/hudLayout";
import type { ToneKey } from "../../../configs/sizes";
import ToneButton from "../../components/common/ToneButton";
import { BagCellMeta } from "../../../configs/items";
import { createRow } from "./ui-parts";
import { GOOD_DETAIL } from "./item-parts";
import { HOVER_TIP } from "../../components/dialogs/HoverTipBody";
import GoodDetailBody, { GoodDetailAttributeKey, GoodDetailAttributeValue, GoodDetailData } from "../../components/dialogs/GoodDetailBody";
import { applyEquipmentBorderTo, formatAttributeValue, formatOriginTime } from "./item-parts";
import { isCtrlPressed, onCtrlChange } from "../../utils/input/ModifierKeys";
import { trackUiPress } from "../../utils/input/Pointer";
import { markClickThrough } from "../../utils/input/UiHit";

/**
   * 为已有节点施加悬停详情弹窗主体样式（几何见 HoverTipBody 的 HOVER_TIP 常量）
   * 节点自身即弹窗背景（矢量底板，VectorPlate 随内容尺寸重画），纵向 Layout 容器按内容自适应高度
   */
export function applyHoverTipBodyStyle(node: Node) {
    const transform = node.addComponent(UITransform);
    transform.setContentSize(HOVER_TIP.size);
    node.addComponent(VectorPlate);
    const layout = node.addComponent(Layout);
    layout.type = Layout.Type.VERTICAL;
    layout.resizeMode = Layout.ResizeMode.CONTAINER;
    layout.verticalDirection = Layout.VerticalDirection.TOP_TO_BOTTOM;
    layout.padding = HOVER_TIP.padding;
    layout.spacingY = HOVER_TIP.rowSpacing;
  }

  /** 创建悬停详情标题行（左图标 + 加粗标题；无图标时标题独占整行） */
export function createHoverTipTitle(text: string, icon?: string): Node {
    const layout = HOVER_TIP.title;
    const header = createRow("hover_tip_header", 8, new Vec2(), new Size(HOVER_TIP.row.size.width, layout.iconSize.height));
    if (icon) header.addChild(UiHelper.createSprite("hover_tip_icon", icon, new Vec2(), layout.iconSize));
    const iconWidth = icon ? layout.iconSize.width + 8 : 0;
    const title = UiHelper.createLabel("hover_tip_title", text, Color.WHITE, layout.fontSize, new Vec2(), new Size(HOVER_TIP.row.size.width - iconWidth, layout.iconSize.height), Label.HorizontalAlign.LEFT, Label.VerticalAlign.CENTER);
    title.getComponent(Label).isBold = true;
    header.addChild(title);
    return header;
  }

  /** 创建悬停详情信息行（「名称：值」单行左对齐） */
export function createHoverTipRow(text: string): Node {
    const layout = HOVER_TIP.row;
    return UiHelper.createLabel("hover_tip_row", text, Color.WHITE, layout.fontSize, new Vec2(), layout.size, Label.HorizontalAlign.LEFT, Label.VerticalAlign.CENTER);
  }

  /** 创建悬停详情描述（自动换行，高度按内容自适应） */
export function createHoverTipDescription(text: string): Node {
    const layout = HOVER_TIP.description;
    const node = UiHelper.createLabel("hover_tip_description", text, Color.WHITE, layout.fontSize, new Vec2(), layout.size, Label.HorizontalAlign.LEFT, Label.VerticalAlign.TOP);
    const label = node.getComponent(Label)!;
    label.lineHeight = layout.lineHeight;
    label.overflow = Label.Overflow.RESIZE_HEIGHT;
    label.enableWrapText = true;
    return node;
  }




  /**
   * ⚠️ 删除条件：#1422 组件库（GlassPanel.prefab）推广到全部调用点后删除本工厂
   *

   * HUD 常驻件底板（半透明暖褐 + 一圈弱金线，无铆钉）
   *
   * 对齐 `design/olua-ui` 的 `.surface-glass` 用法：HUD 上的信息栏 / 怪物条 / 底部栏都靠它
   * 从世界里「浮」出来，但不该像弹窗那样抢视线 —— 因此不画铆钉、线只到 line-2。
   */
export function createGlassPlate(name: string, size: Size, radius: number, border: Color = T.line[2], fill: Color = T.surface.glass) {
    const node = UiHelper.createNode(name, new Vec2(), size);
    drawGlassPlate(node.addComponent(Graphics), size, radius, border, fill);
    return node;
  }

  /**
   * 重绘玻璃底板（Graphics 是立即模式：状态切换要换边框颜色时不能只改 strokeColor，必须清掉重画）
   * @param plate createGlassPlate 返回的底板节点
   */
export function restyleGlassPlate(plate: Node, size: Size, radius: number, border: Color) {
    const graphics = plate?.getComponent(Graphics);
    if (!graphics) return;
    graphics.clear();
    drawGlassPlate(graphics, size, radius, border);
  }

  /** 玻璃底板绘制（建与重绘共用一套几何与配色） */
export function drawGlassPlate(graphics: Graphics, size: Size, radius: number, border: Color, fill: Color = T.surface.glass) {
    const left = -size.width / 2;
    const bottom = -size.height / 2;
    const bw = Math.max(1, T.border.width);
    // ⚠️ 引擎坑：Graphics 的 **1px 描边整条不渲染**（2px 正常）——稿里的 1px 古铜发丝线
    // 用 stroke 画在实机上是不可见的（弹窗、rail、视口框全都「没有边框」就是这个原因）。
    // 这里改成「先按描边色填满整块，再内缩 1px 填主体色」，得到恒 1px 的清晰边线。
    if (border.a > 0 && fill.a > 0) {
      graphics.fillColor = border;
      graphics.roundRect(left, bottom, size.width, size.height, radius);
      graphics.fill();
      graphics.fillColor = fill;
      graphics.roundRect(left + bw, bottom + bw, size.width - bw * 2, size.height - bw * 2, Math.max(0, radius - bw));
      graphics.fill();
      return;
    }
    if (fill.a > 0) {
      graphics.fillColor = fill;
      graphics.roundRect(left, bottom, size.width, size.height, radius);
      graphics.fill();
    }
    if (border.a > 0) {
      // 透明填充（只描边的视口框）：四条 1px 实心窄条 —— 圆角处留直角，线宽 1px 时看不出来
      graphics.fillColor = border;
      graphics.rect(left, bottom + size.height - bw, size.width, bw);
      graphics.fill();
      graphics.rect(left, bottom, size.width, bw);
      graphics.fill();
      graphics.rect(left, bottom, bw, size.height);
      graphics.fill();
      graphics.rect(left + size.width - bw, bottom, bw, size.height);
      graphics.fill();
    }
  }

/**
 * 通用弹窗缺省尺寸（#1863 内联，原 configs dialogFrame.size = ui.css --dlg-w-md/--dlg-h-md）；
 * 不传尺寸的弹窗用它，prefab 骨架随后被 setSize 撑到目标尺寸。
 */
export const DIALOG_FRAME_SIZE = new Size(T.stage.dlgWidthMd, T.stage.dlgHeightMd);

/**
   * 创建通用弹窗背景面板（矢量底板 + 四角铆钉，#1059；#1386 起绘制进 VectorPlate 组件）
   *
   * 对齐 `design/olua-ui` 的 `.panel--rivet`：暖炭褐底 + 顶部明暗过渡 + 1px 古铜金线 + 四角铆钉。
   * #1386：绘制逻辑已与 VectorPlate 组件完全同构（组件按 UITransform 尺寸重画、外观全部
   * @property 化、缺省值就是通用弹窗面板一档）——这里不再手画 Graphics，
   * 改挂组件；prefab 化的弹窗（DialogFrame.prefab）与运行时 addComponent 的旧弹窗同视觉。
   * 返回的容器尺寸即弹窗尺寸，后续子件坐标以弹窗中心为原点（与 createDialog 系列一致）。
   */
export function createDialogPanel(name: string, size: Size = DIALOG_FRAME_SIZE) {
    const panel = UiHelper.createNode(name, new Vec2(), size);
    panel.addComponent(VectorPlate);
    return panel;
  }

  /**
   * 「点中弹窗即浮到其它弹窗之上」的置顶接线：#1386 起实现移到 utils/input/DialogBehavior
   * （DialogFrame 骨架组件与工厂共享同一实现，避免 helper ↔ 组件循环依赖）；
   * 这里 re-export 保持 GameUiHelper 聚合出口与既有调用点（ReportDialog / BagDialog / ConfirmDialog）不变。
   */
export { bindDialogRaiseOnPress } from "../../utils/input/DialogBehavior";

  /**
   * 创建通用弹窗（#1386 起骨架来自 `ui/prefabs/dialogs/DialogFrame.prefab`）
   *
   * 骨架对齐 `design/olua-ui` 的 `.panel--rivet` + `.panel-head`：
   * 底板（VectorPlate）→ 标题栏拖拽柄 → 居中标题 + 44×1 短金线 → 右上关闭键。
   * prefab 由 Game 场景的 `Game.dialogFramePrefab` 注入（NpcDialog 同款静态引用）；
   * 代码只写**文案与尺寸**（frame.setTitle / setSize），摆位与样式全部归 prefab
   * —— 组件 onLoad 自动接线 blockClickThrough / 置顶提层 / 拖拽 / 关闭键销毁（原 createDialogBg 行为）。
   * 签名不变，调用点零改动；prefab 未注入 = 场景配置错误，直接抛错暴露（不留代码兜底路径）。
   *
   *
   * 头部不再有眉题（design/olua-ui 铁律 2：`BAG · B` 这类英文角标整段删，32 份设计稿 0 处）。
   */
export function createDialog(name: string, title: string, position: Vec2 = new Vec2(), size: Size = DIALOG_FRAME_SIZE) {
    const prefab = DialogFrame.getHostPrefab();
    if (!prefab) {
      throw new Error("DialogHost.prefab 未注入：请确认 Game 场景 Game 组件的 dialogHostPrefab 字段已绑定（#2202）");
    }
    const dialog = instantiate(prefab);
    dialog.name = name;
    dialog.setPosition(position.x, position.y, 0);
    dialog.getComponent(UITransform)!.setContentSize(size.width, size.height);
    // 标题 / 外观全在本体 prefab 内嵌的 DialogFrame 上；建完本体后由 bindNestedShell 绑定整窗根
    return dialog;
  }

  /**
   * 创建游戏大按钮（主行动档：朱红渐变 + 亮朱描边，ui.css .btn--primary）
   */
export function createBigButton(name: string, text: string, position: Vec2 = new Vec2()) {
    return ToneButton.create({ name, text, position, size: uiSize.bigButtonSize, fontSize: uiSize.bigButtonFontSize, tone: "primary" });
  }

  /** 创建游戏中按钮（常规档：暗褐金属 + 金线，ui.css .btn） */
export function createMiddleButton(name: string, text: string, position: Vec2 = new Vec2()) {
    return ToneButton.create({ name, text, position, size: uiSize.middleButtonSize, fontSize: uiSize.middleButtonFontSize, tone: "normal" });
  }

  /** 创建游戏小按钮（行内档：24 高，ui.css .btn--xs） */
export function createSmallButtion(name: string, text: string, position: Vec2 = new Vec2()) {
    return ToneButton.create({ name, text, position, size: uiSize.smallButtonSize, fontSize: uiSize.smallButtonFontSize, tone: "normal" });
  }

  /**
   * 矢量底板按钮（对外入口：#1059 起界面上新增的按钮走这里，色调由调用方指定）
   *
   * #1697：外观不再在这里画 —— 转调 `ToneButton.create`，与 `lib/ToneButton.prefab` 同一份
   * 实现（`paintTonePlate`）。“画”与“组装”分家之后，改圆角 / 亮带比例只需改组件那一处。
   *
   * 档位收的是 **`ToneKey`**（`"primary"` / `"ghost"` …），不是已解析的色板对象：
   * 组件的 `tone` 字段就是键，传对象等于在调用点提前把 `buttonTone` 摊平，两套口径。
   */
export function createToneButton(name: string, text: string, position: Vec2, size: Size, fontSize: number, tone: ToneKey) {
    return ToneButton.create({ name, text, position, size, fontSize, tone });
  }

  /**
   * 创建物品详情弹窗（鼠标悬停在物品上时显示，背包格子与身上装备槽共用）
   *
   * 摆放：位置一律用**屏幕中心系坐标**（锚点世界坐标 − UI 层世界坐标，与 UI 层各常驻组件同口径），
   * 再交给 `ScreenLayout.getPopupPosition` 算 —— 竖直与物品同高居中、水平放物品靠屏幕中间那一侧、
   * 最后整块夹进可见区（弹窗比物品大得多，贴外侧摆会被裁掉一半）。
   * 这里**不能**用相机 worldToScreen 的像素坐标减设计分辨率：两个口径差一个 view 缩放系数，
   * 算出来的位置会严重偏移（这个 bug 修过一次，见 utils/layout/ScreenLayout.getPopupPosition 的注释）。
   *
   * 结构（#700 重构）：弹窗自身只留精灵（静态底图）+ 背景动画子节点（垫底），
   * 内容排版（Layout GRID + CONTAINER）在内层 `content` 节点上 —— Layout 不能直接
   * 挂弹窗，否则背景子节点会被当成一行参与排版、还会撑高容器。弹窗尺寸跟随 content
   * （SIZE_CHANGED 同步），对外表现与旧结构一致。
   *
   * 弹窗高度由内容自适应：首帧量到的是配置里的占位高度，内容撑开后才准，
   * 所以尺寸一变就用最终尺寸重算一次位置（幂等，内容稳定后不再动）。
   *
   * @param good 物品数据
   * @param anchor 物品格节点（摆放与尺寸都以它为准）
   * @param compare 对比模式：传装备 = 在属性列表下方追加「与身上穿戴对比」段；
   *   传 "hint" = 只显示「按住 Ctrl 对比」提示行（身上有穿戴但没按 Ctrl）；
   *   传 null/缺省 = 不出现对比相关内容（身上没得比、悬停的不是装备、或调用方没接对比）
   * @param meta 格子的绑定与溯源（#789，服务端写、这里只读）：
   *   `bound` 为真时多一行「已绑定 · 不可交易」；`from` 有值时（只有装备会带）多三行
   *   「掉落者 / 怪物 / 掉落于」。**缺省 = 不显示**，比如身上装备槽只存 id、没有元数据
   */
/**
 * 纯数据组装：物品详情要显示什么（与节点生命周期无关）
 *
 * 所有必要标签（等级 / 回收价 / 掉落者 / 怪物 / 掉落于 / 8 种属性名 / 战斗力 / Ctrl 提示）
 * 都写死在 prefab 节点上，编辑器改完即生效；这里不再拼任何整行文案。
 */
function buildGoodDetailData(good: Goods, compare: Equipment | "hint" | null, meta?: BagCellMeta): GoodDetailData {
    const data: GoodDetailData = { icon: good.icon, tagMinWidth: GOOD_DETAIL.tag.minWidth, tagPaddingX: GOOD_DETAIL.tag.paddingX };

    // 标题（装备 = 前缀 + 名称 + 后缀三段着色；其他物品单行白字自动换行）
    if (isEquipment(good)) {
      const parts = getEquipmentNameParts(good);
      // 职业写在装备名后缀里（`赤焰轻甲戒指·战士`），这里剥出来单独一行；标题只留纯名称。
      // occupation 字段继承基础件恒为全职业，不能当来源；商城 / 掉落 / 背包展示名不受影响。
      const nameParts = splitEquipmentNameOccupation(parts.label);
      data.titleEquip = {
        prefix: parts.prefix.label,
        name: nameParts.label,
        suffix: parts.suffix.label,
        prefixColor: parts.prefix.color,
        suffixColor: parts.suffix.color,
      };
      // 基础信息 / 回收价（装备专属；「等级 / 职业 / 回收价 / 绑定元宝」标签在 prefab）
      data.level = String(good.level);
      data.slotLabel = equipmentSlots.get(good.slot)?.label ?? getText("label_good_slot_fallback");
      if (nameParts.occupation) data.occupation = nameParts.occupation;
      data.recyclePrice = String(getRecyclePrice(good));
      data.tags = good.tags ?? [];
      // 属性列表（按槽位选 key，名称由 prefab 的 attr_<key> 静态行提供）
      data.attributes = (goodShowAttributes.get(good.slot) ?? []).map((attr) => ({
        key: attr as GoodDetailAttributeKey,
        value: formatAttributeValue(good[attr]),
      }));
      // 装备详情背景（前后缀品质动画）：资源目录 + 显示效果 + 帧率
      const resolved = resolveEquipmentDetailBackground(good);
      const resource = resolved ? detailBackgroundResource(resolved.key) : null;
      if (resource && resolved) {
        data.background = { dir: resource.dir, effect: resolved.effect, frameRate: 10 };
      }
    } else {
      data.titlePlain = good.label;
    }

    // 绑定标记行（#789：真的绑定才占一行；整行文案在 prefab）
    if (meta && meta.bound === true) data.bound = true;

    // 掉落溯源（#789：谁掉的 / 哪个怪 / 什么时候；三个标签在 prefab，缺哪项少一行）
    const origin = meta?.from;
    if (origin) {
      data.origins = {
        role: origin.role,
        monster: origin.monster ? monsterLabelOf(origin.monster) : undefined,
        time: typeof origin.at === "number" && origin.at > 0 ? formatOriginTime(origin.at) : undefined,
      };
    }

    data.description = good.description;

    // 对比段（仅背包装备悬停 + 接了对比数据源时出现，模式见上方参数说明）
    if (compare === "hint") {
      data.compareHint = true;
    } else if (isEquipment(good) && compare) {
      const style = GOOD_DETAIL.compare;
      const rows: GoodDetailAttributeValue[] = [];
      const diffs = equipmentAttributeDiffs(goodShowAttributes.get(good.slot) ?? [], good, compare);
      diffs.forEach(({ key, worn: wornValue, value, delta }) => {
        const firstDelta = typeof delta === "number" ? delta : delta[0];
        const color = firstDelta > 0 ? style.gainColor : firstDelta < 0 ? style.lossColor : style.sameColor;
        rows.push({
          key: key as GoodDetailAttributeKey,
          value: getText("label_good_detail_compare_row", {
            worn: formatAttributeValue(wornValue),
            value: formatAttributeValue(value),
            delta: formatSignedAttributeValue(delta),
          }),
          color,
        });
      });
      const wornCombat = equipmentCombatValue(compare);
      const goodCombat = equipmentCombatValue(good as Equipment);
      const combatDelta = goodCombat - wornCombat;
      const combatColor = combatDelta > 0 ? style.gainColor : combatDelta < 0 ? style.lossColor : style.sameColor;
      data.compare = {
        rows,
        combat: {
          // 复用对比行的「旧 → 新（±差）」模板；「战斗力」标签在 prefab
          value: getText("label_good_detail_compare_row", { worn: wornCombat, value: goodCombat, delta: formatSignedAttributeValue(combatDelta) }),
          color: combatColor,
        },
      };
    }
    return data;
}

/**
 * 一次性创建物品详情弹窗（保留给需要独立生命周期的调用方）
 *
 * 背包格的悬停不走这里：来回移鼠标会反复 instantiate/destroy 整份 prefab（几十个节点 +
 * 边框动画 + 异步装帧），见下方 bindGoodHoverDetail 的复用实例。
 */
export function createGoodDetailDialog(good: Goods, anchor: Node, compare: Equipment | "hint" | null = null, meta?: BagCellMeta) {
    const data = buildGoodDetailData(good, compare, meta);
    // 实例化 prefab 并按数据填静态槽（Body 不再克隆任何行）
    const mounted = GoodDetailBody.mount(data);
    const dialog = mounted.node;
    const content = dialog.getChildByName("good_detail_content");
    const background = mounted.background;

    // 装备品质边框：复用背包格同一入口给 prefab 里的静态边框空槽装帧 + 循环播放；
    // 非装备 / 没配边框时入口自己把节点隐藏（节点已烘进 prefab，编辑器里可选中改位置/尺寸）
    if (mounted.border) applyEquipmentBorderTo(mounted.border, good);

    // 弹窗尺寸跟随内容（#700：Layout 撑的是 content，弹窗自身不再被 Layout 管）
    const dialogTransform = dialog.getComponent(UITransform)!;
    const contentTransform = content?.getComponent(UITransform);
    const syncDialogSize = () => {
      if (!contentTransform) return;
      dialogTransform.setContentSize(contentTransform.contentSize);
      // 背景效果乘在最终面板宽度上（内容撑开后才是真实面板），顶边贴齐；
      // ratio 传 0 = 帧未量到比例前先按面板高度铺满过渡，帧加载完成后 Body 已按真实比例重设
      if (background && data.background) applyEffectToBackground(background, dialogTransform.contentSize, data.background.effect, 0);
    };
    if (content) content.on(Node.EventType.SIZE_CHANGED, syncDialogSize);
    syncDialogSize();

    // 摆放：锚点恒为 0.5/0.5（内容排版交给 Layout，动锚点会让 Layout 按新锚点重排而错位）
    const anchorWorld = anchor.getWorldPosition();
    const layerWorld = LayerManager.UILayer.getWorldPosition();
    const anchorCenter = new Vec2(anchorWorld.x - layerWorld.x, anchorWorld.y - layerWorld.y);
    const anchorSize = anchor.getComponent(UITransform)?.contentSize ?? GOOD_DETAIL.size;
    placeGoodDetailDialog(dialog, anchorCenter, anchorSize);
    // 自适应高度撑开后按最终尺寸复夹一次（可能来两三帧，内容稳定后不再变）
    dialog.on(
      Node.EventType.SIZE_CHANGED,
      () => {
        if (isValid(dialog)) placeGoodDetailDialog(dialog, anchorCenter, anchorSize);
      },
    );
    return dialog;
  }

  /** 背景按最终面板尺寸贴顶缩放（ratio 初始 0 = 铺满过渡，帧加载完成后 Body 已按真实比例重设） */
  function applyEffectToBackground(node: Node, panel: Size, effect: { scale: number; x: number; y: number }, ratio: number) {
    const transform = node.getComponent(UITransform);
    if (!transform) return;
    transform.setAnchorPoint(0.5, 1);
    const width = panel.width * effect.scale;
    const height = ratio > 0 ? width * ratio : panel.height * effect.scale;
    transform.setContentSize(width, height);
    node.setPosition(effect.x, panel.height / 2 + effect.y);
  }

/**
   * 悬停详情的复用窗口（#2163）
   *
   * 一个角色背包 40 格，鼠标来回划过相邻格子时旧实现每次 MOUSE_ENTER 都
   * instantiate 整份 GoodDetailDialog.prefab（几十个节点 + 边框动画 + 异步装帧），
   * MOUSE_LEAVE 再 destroy —— 十几秒的反复移动就是几百次建毁，表现为明显卡顿、详情闪不出来。
   * 现在全应用只留一份实例：第一次悬停建好，后续只 fill 数据 + 重新摆位，移出只是隐藏。
   */
interface HoverDetailView {
    node: Node;
    body: GoodDetailBody;
    border: Node | null;
    content: Node | null;
    /** 当前展示数据（尺寸同步要用本次的背景，不能拿首次那件的） */
    data: GoodDetailData | null;
    anchorCenter: Vec2;
    anchorSize: Size;
    /** 摆位锚点引用：同一件物品从 A 格移到 B 格也要重新摆 */
    placementAnchor: Node | null;
    syncSize: () => void;
}

/** 相邻格子间的宽限：这一小段时间内移进下一格直接复用窗口，不隐藏也不重建 */
const HOVER_DETAIL_HIDE_DELAY_MS = 100;

let hoverView: HoverDetailView | null = null;
/** 当前占用详情窗口的锚点（别的格子 MOUSE_LEAVE 不得收掉它） */
let hoverOwner: Node | null = null;
/** 当前展示内容的签名（同物品同对比状态不重复 fill） */
let hoverKey = "";
let hoverHideTimer: ReturnType<typeof setTimeout> | null = null;
/** Ctrl 全局监听只有一份，回调转给当前锚点 */
let hoverCtrlUnsubscribe: (() => void) | null = null;
let hoverReshow: (() => void) | null = null;

/** 建一份复用的详情实例：一次性挂好尺寸同步与摆位监听、标点击穿透、进 UI 层 */
function ensureHoverDetailView(): HoverDetailView {
    if (hoverView && isValid(hoverView.node)) return hoverView;
    const body = GoodDetailBody.createEmpty();
    const node = body.node;
    const content = node.getChildByName("good_detail_content");
    const contentTransform = content?.getComponent(UITransform) ?? null;
    const dialogTransform = node.getComponent(UITransform)!;
    const view: HoverDetailView = {
      node,
      body,
      border: body.borderNode,
      content,
      data: null,
      anchorCenter: new Vec2(),
      anchorSize: new Size(),
      placementAnchor: null,
      syncSize: () => {
        if (!isValid(node) || !contentTransform) return;
        dialogTransform.setContentSize(contentTransform.contentSize);
        if (view.data?.background && body.backgroundNode) {
          applyEffectToBackground(body.backgroundNode, dialogTransform.contentSize, view.data.background.effect, 0);
        }
      },
    };
    if (content) content.on(Node.EventType.SIZE_CHANGED, view.syncSize);
    // Layout 撑开后按最终尺寸复夹一次（与一次性创建的口径一致）
    node.on(Node.EventType.SIZE_CHANGED, () => {
      if (isValid(node)) placeGoodDetailDialog(node, view.anchorCenter, view.anchorSize);
    });
    // 纯展示浮层：不参与 UI 命中判定，也不拦世界点击
    markClickThrough(node);
    LayerManager.addToUILayer(node);
    node.active = false;
    hoverView = view;
    return view;
}

/** 给复用窗口换一件物品的数据与摆位（不 new 节点、不重绑任何监听） */
function applyHoverDetail(view: HoverDetailView, good: Goods, anchor: Node, compare: Equipment | "hint" | null, meta?: BagCellMeta) {
    const data = buildGoodDetailData(good, compare, meta);
    view.data = data;
    view.body.fill(data);
    if (view.border) applyEquipmentBorderTo(view.border, good);
    view.syncSize();
    const anchorWorld = anchor.getWorldPosition();
    const layerWorld = LayerManager.UILayer.getWorldPosition();
    view.anchorCenter = new Vec2(anchorWorld.x - layerWorld.x, anchorWorld.y - layerWorld.y);
    view.anchorSize = anchor.getComponent(UITransform)?.contentSize ?? GOOD_DETAIL.size;
    view.placementAnchor = anchor;
    placeGoodDetailDialog(view.node, view.anchorCenter, view.anchorSize);
    view.node.active = true;
}

/** 内容签名：同物品 / 同对比状态不重复填（换格只摆位） */
function hoverDetailKey(good: Goods, compare: Equipment | "hint" | null, meta?: BagCellMeta): string {
    const from = meta?.from;
    const origin = from ? `${from.role ?? ""}|${from.monster ?? ""}|${from.at ?? ""}` : "";
    const mode = compare === "hint" ? "hint" : compare ? `cmp:${compare.id}` : "none";
    return `${good.id}|${meta?.bound ? 1 : 0}|${origin}|${mode}`;
}

/** Ctrl 切换对比：只挂一次全局监听，回调转给当前悬停锚点 */
function ensureHoverCtrlWatch() {
    if (hoverCtrlUnsubscribe) return;
    hoverCtrlUnsubscribe = onCtrlChange(() => hoverReshow?.());
}

/** 场景卸载 / 切图：收掉复用实例，避免静态引用指向已销毁节点 */
export function resetGoodDetailHover() {
    if (hoverHideTimer !== null) {
      clearTimeout(hoverHideTimer);
      hoverHideTimer = null;
    }
    hoverCtrlUnsubscribe?.();
    hoverCtrlUnsubscribe = null;
    hoverReshow = null;
    hoverOwner = null;
    hoverKey = "";
    hoverView = null;
}

  /**
   * 把「悬停物品 → 显示详情弹窗 → 移出 / 销毁收掉」编成一条链（#1825 封装）
   *
   * 详情弹窗本体见 {@link createGoodDetailDialog}；展示走全局唯一复用实例（见上方
   * HoverDetailView）。背包格 / 商城卡 / NPC 商店卡共用本入口：
   *
   * - `MOUSE_ENTER` 打开或换数据（Ctrl 对比按 compare 语义，按 / 松 Ctrl 实时切换）；
   * - `MOUSE_LEAVE` 延迟 100ms 收起：相邻格子间移动时下一次 ENTER 会取消收起，
   *   不会把刚建好的窗又销毁一次；
   * - `NODE_DESTROYED` 收掉：锚点没了不会再触发 MOUSE_LEAVE，
   *   不收的话详情会永久留在屏幕上；
   * - 只注册悬停事件的锚点自己登记按压起点（utils/input/Pointer，幂等）
   *
   * @param anchor 悬停锚点（事件挂它；详情摆位默认也以它为准）
   * @param good 物品数据
   * @param options.compareWornProvider 身上穿戴提供器（装备对比用，背包格传）
   * @param options.meta 格子的绑定与溯源（#789，背包格传）
   * @param options.detailAnchor 详情摆位锚点（缺省 = anchor；背包格图标 40×40 居中
   *   在格子里，摆位仍以格子为准时传）
   * @returns 解绑函数：收掉当前详情并移除监听（幂等）—— 调用方在翻页 / 主动
   *   关闭锚点链路时调用（商城翻页收弹窗用）
   */
export function bindGoodHoverDetail(
    anchor: Node,
    good: Goods,
    options?: { compareWornProvider?: () => Equipment | null; meta?: BagCellMeta; detailAnchor?: Node },
  ): () => void {
    // 按压起点登记必须齐（幂等）：锚点接下来要注册 MOUSE_LEAVE，
    // 抬起判定才不会拿到上一次按压的旧起点（见 utils/input/Pointer）
    trackUiPress(anchor);
    let detached = false;
    const show = () => {
      if (detached) return;
      if (hoverHideTimer !== null) {
        clearTimeout(hoverHideTimer);
        hoverHideTimer = null;
      }
      // 只对装备做对比；身上没穿戴同槽位（或悬停的就是身上那件）时不比（见 issue #198）
      const worn = options?.compareWornProvider?.() ?? null;
      const comparable = isEquipment(good) && !!worn && worn.id !== good.id;
      const compare = comparable && isCtrlPressed() ? worn : comparable ? "hint" : null;
      const view = ensureHoverDetailView();
      // 复用实例只在首次创建时入 UI 层一次，期间打开的弹窗（addDialogToUILayer）会排在它之后
      // 把它盖住 —— 每次显示前无条件置顶（含同物品跨格只摆位、Ctrl 切换对比两条路径）
      LayerManager.bringOverlayToFront(view.node);
      hoverOwner = anchor;
      hoverReshow = show;
      ensureHoverCtrlWatch();
      const placementAnchor = options?.detailAnchor ?? anchor;
      const key = hoverDetailKey(good, compare, options?.meta);
      if (hoverKey === key && view.node.active && view.placementAnchor === placementAnchor) return;
      hoverKey = key;
      applyHoverDetail(view, good, placementAnchor, compare, options?.meta);
    };
    const hideNow = () => {
      if (hoverHideTimer !== null) {
        clearTimeout(hoverHideTimer);
        hoverHideTimer = null;
      }
      // 别的格子已经接手时不能误收它的详情（事件顺序可能是 B.ENTER 先于 A.LEAVE）
      if (hoverOwner !== anchor) return;
      hoverOwner = null;
      hoverKey = "";
      hoverReshow = null;
      if (hoverView && isValid(hoverView.node)) hoverView.node.active = false;
    };
    const hideSoon = () => {
      if (hoverOwner !== anchor || hoverHideTimer !== null) return;
      hoverHideTimer = setTimeout(() => {
        hoverHideTimer = null;
        hideNow();
      }, HOVER_DETAIL_HIDE_DELAY_MS);
    };
    const onEnter = () => show();
    const onLeave = () => hideSoon();
    const onDestroyed = () => hideNow();
    anchor.on(Node.EventType.MOUSE_ENTER, onEnter);
    anchor.on(Node.EventType.MOUSE_LEAVE, onLeave);
    anchor.on(Node.EventType.NODE_DESTROYED, onDestroyed);
    return () => {
      detached = true;
      if (hoverReshow === show) hoverReshow = null;
      hideNow();
      anchor.off(Node.EventType.MOUSE_ENTER, onEnter);
      anchor.off(Node.EventType.MOUSE_LEAVE, onLeave);
      anchor.off(Node.EventType.NODE_DESTROYED, onDestroyed);
    };
  }

  /**
   * 把物品详情弹窗摆到物品旁（尽量靠屏幕中间且整块都在可见区内，规则见 ScreenLayout.getPopupPosition）
   * 独立成方法是为了「首帧按占位高度摆 + Layout 撑开后再按最终尺寸复夹」两处共用同一套算法
   */
export function placeGoodDetailDialog(dialog: Node, anchorCenter: Vec2, anchorSize: Size) {
    const transform = dialog.getComponent(UITransform);
    if (!transform) return;
    const position = getPopupPosition(
      anchorCenter,
      anchorSize,
      transform.contentSize,
      GOOD_DETAIL.placement.gap,
      GOOD_DETAIL.placement.screenMargin,
    );
    dialog.setPosition(position.x, position.y, 0);
  }

