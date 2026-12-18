/**
 * 弹窗与悬停详情的运行时逻辑（#2281 UI 收敛后）
 *
 * 静态 UI 工厂已全部下线：弹窗骨架 / 底板 / 按钮 / 悬停标题行的几何、字号、配色全部烘在
 * prefab（DialogHost / DialogFrame / PrimaryButton / HoverTipDialog / GoodDetailDialog）；
 * 本文件只做数据组装、prefab 实例化、动态文案 / 显隐、事件绑定与摆位。
 */

import { instantiate, isValid, Node, Size, UITransform, Vec2 } from "cc";
import DialogFrame from "../../components/dialogs/DialogFrame";
import { getText } from "../../../configs/texts";
import { monsterLabelOf } from "../../../configs/game-config";
import { Equipment, Goods, isEquipment } from "../../../types/good";
import { goodShowAttributes } from "../../../configs/good";
import { equipmentAttributeDiffs, equipmentCombatValue, equipmentSlots, formatSignedAttributeValue, getEquipmentNameParts, getRecyclePrice, splitEquipmentNameOccupation } from "../../../configs/equipments";
import { detailBackgroundResource, resolveEquipmentDetailBackground } from "../../../configs/background";
import LayerManager from "../../core/LayerManager";
import { getPopupPosition } from "../../utils/layout/ScreenLayout";
import { T } from "../../../configs/hudLayout";
import { BagCellMeta } from "../../../configs/items";
import GoodDetailBody, { GoodDetailAttributeKey, GoodDetailAttributeValue, GoodDetailData } from "../../components/dialogs/GoodDetailBody";
import GoodIconView from "../../components/common/GoodIconView";
import { GOOD_DETAIL, formatAttributeValue, formatOriginTime } from "./item-parts";
import { isCtrlPressed, onCtrlChange } from "../../utils/input/ModifierKeys";
import { trackUiPress } from "../../utils/input/Pointer";
import { markClickThrough } from "../../utils/input/UiHit";

/** 通用弹窗缺省尺寸（#1863 内联，原 configs dialogFrame.size = ui.css --dlg-w-md/--dlg-h-md） */
export const DIALOG_FRAME_SIZE = new Size(T.stage.dlgWidthMd, T.stage.dlgHeightMd);

/** 「点中弹窗即浮到其它弹窗之上」：实现在 utils/input/DialogBehavior，这里 re-export 保持既有调用点 */
export { bindDialogRaiseOnPress } from "../../utils/input/DialogBehavior";

/**
 * 创建通用弹窗（骨架来自 `ui/prefabs/dialogs/DialogHost.prefab`）
 *
 * prefab 由 Game 场景的 `Game.dialogHostPrefab` 注入；缺注入直接抛错（不留代码兜底路径）。
 * 代码只写宿主节点名、位置与数据驱动的面板尺寸；标题栏与外观烘在嵌套的 DialogFrame 本体。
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
    return dialog;
}

/**
 * 纯数据组装：物品详情要显示什么（与节点生命周期无关）
 *
 * 所有必要标签都写死在 GoodDetailDialog.prefab 节点上，编辑器改完即生效；这里不拼整行文案。
 */
function buildGoodDetailData(good: Goods, compare: Equipment | "hint" | null, meta?: BagCellMeta): GoodDetailData {
    const data: GoodDetailData = { icon: good.icon };
    if (isEquipment(good)) {
      const parts = getEquipmentNameParts(good);
      const nameParts = splitEquipmentNameOccupation(parts.label);
      data.titleEquip = {
        prefix: parts.prefix.label,
        name: nameParts.label,
        suffix: parts.suffix.label,
        prefixColor: parts.prefix.color,
        suffixColor: parts.suffix.color,
      };
      data.level = String(good.level);
      data.slotLabel = equipmentSlots.get(good.slot)?.label ?? getText("label_good_slot_fallback");
      if (nameParts.occupation) data.occupation = nameParts.occupation;
      data.recyclePrice = String(getRecyclePrice(good));
      data.tags = good.tags ?? [];
      data.attributes = (goodShowAttributes.get(good.slot) ?? []).map((attr) => ({
        key: attr as GoodDetailAttributeKey,
        value: formatAttributeValue(good[attr]),
      }));
      const resolved = resolveEquipmentDetailBackground(good);
      const resource = resolved ? detailBackgroundResource(resolved.key) : null;
      if (resource && resolved) data.background = { dir: resource.dir, effect: resolved.effect, frameRate: 10 };
    } else {
      data.titlePlain = good.label;
    }
    if (meta && meta.bound === true) data.bound = true;
    const origin = meta?.from;
    if (origin) {
      data.origins = {
        role: origin.role,
        monster: origin.monster ? monsterLabelOf(origin.monster) : undefined,
        time: typeof origin.at === "number" && origin.at > 0 ? formatOriginTime(origin.at) : undefined,
      };
    }
    data.description = good.description;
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
          value: getText("label_good_detail_compare_row", { worn: wornCombat, value: goodCombat, delta: formatSignedAttributeValue(combatDelta) }),
          color: combatColor,
        },
      };
    }
    return data;
}

/** 悬停详情的复用窗口（#2163）：全应用一份实例，换物品只 fill 数据 + 重新摆位 */
interface HoverDetailView {
    node: Node;
    body: GoodDetailBody;
    border: Node | null;
    content: Node | null;
    data: GoodDetailData | null;
    anchorCenter: Vec2;
    anchorSize: Size;
    placementAnchor: Node | null;
    syncSize: () => void;
}

const HOVER_DETAIL_HIDE_DELAY_MS = 100;
let hoverView: HoverDetailView | null = null;
let hoverOwner: Node | null = null;
let hoverKey = "";
let hoverHideTimer: ReturnType<typeof setTimeout> | null = null;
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
        view.body.applyBackground(dialogTransform.contentSize, 0);
      },
    };
    if (content) content.on(Node.EventType.SIZE_CHANGED, view.syncSize);
    node.on(Node.EventType.SIZE_CHANGED, () => {
      if (isValid(node)) placeGoodDetailDialog(node, view.anchorCenter, view.anchorSize);
    });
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
    if (view.border) GoodIconView.applyBorder(view.border, good);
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
 * 把「悬停物品 → 显示详情 → 移出 / 销毁收掉」编成一条链（#1825）
 *
 * 背包格 / 商城卡 / NPC 商店卡共用本入口：MOUSE_ENTER 换数据、MOUSE_LEAVE 延迟收起、
 * NODE_DESTROYED 立即收掉；Ctrl 按 / 松实时切换对比。
 */
export function bindGoodHoverDetail(
    anchor: Node,
    good: Goods,
    options?: { compareWornProvider?: () => Equipment | null; meta?: BagCellMeta; detailAnchor?: Node },
  ): () => void {
    trackUiPress(anchor);
    let detached = false;
    const show = () => {
      if (detached) return;
      if (hoverHideTimer !== null) {
        clearTimeout(hoverHideTimer);
        hoverHideTimer = null;
      }
      const worn = options?.compareWornProvider?.() ?? null;
      const comparable = isEquipment(good) && !!worn && worn.id !== good.id;
      const compare = comparable && isCtrlPressed() ? worn : comparable ? "hint" : null;
      const view = ensureHoverDetailView();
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

/** 把物品详情弹窗摆到物品旁（数据驱动的摆位，规则见 ScreenLayout.getPopupPosition） */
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
