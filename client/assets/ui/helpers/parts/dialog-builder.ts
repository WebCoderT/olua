/**
 * 弹窗与悬停详情的运行时逻辑（#2281 UI 收敛后）
 *
 * 静态 UI 工厂已全部下线：弹窗骨架 / 底板 / 按钮 / 悬停标题行的几何、字号、配色全部烘在
 * prefab（DialogHost / DialogFrame / PrimaryButton / HoverTipDialog / GoodDetailDialog）；
 * 本文件只做数据组装、prefab 实例化、动态文案 / 显隐、事件绑定与摆位。
 */

import { isValid, Node, UITransform } from "cc";
import { getText } from "../../../configs/texts";
import { monsterLabelOf } from "../../../configs/game-config";
import { Goods, isEquipment } from "../../../types/good";
import { goodShowAttributes } from "../../../configs/good";
import { equipmentSlots, getEquipmentNameParts, getRecyclePrice, splitEquipmentNameOccupation } from "../../../configs/equipments";
import LayerManager from "../../core/LayerManager";
import { T } from "../../../configs/hudLayout";
import { createDialog as opsCreateDialog, placeGoodDetailDialog as opsPlaceGoodDetailDialog, syncDialogSize } from "../../components/dialogs/DialogOps";
import { BagCellMeta } from "../../../configs/items";
import GoodDetailBody, { GoodDetailAttributeKey, GoodDetailData } from "../../components/dialogs/GoodDetailBody";
import GoodIconView from "../../components/common/GoodIconView";
import { GOOD_DETAIL, formatAttributeValue, formatOriginTime } from "./item-parts";
import { trackUiPress } from "../../utils/input/Pointer";
import { markClickThrough } from "../../utils/input/UiHit";

/** 通用弹窗缺省尺寸（#1863 内联，原 configs dialogFrame.size = ui.css --dlg-w-md/--dlg-h-md） */
export const DIALOG_FRAME_SIZE = { width: T.stage.dlgWidthMd, height: T.stage.dlgHeightMd };

/** 「点中弹窗即浮到其它弹窗之上」：实现在 utils/input/DialogBehavior，这里 re-export 保持既有调用点 */
export { bindDialogRaiseOnPress } from "../../utils/input/DialogBehavior";

/**
 * 创建通用弹窗（骨架来自 `ui/prefabs/dialogs/DialogHost.prefab`）
 *
 * prefab 由 Game 场景的 `Game.dialogHostPrefab` 注入；缺注入直接抛错（不留代码兜底路径）。
 * 代码只写宿主节点名、位置与数据驱动的面板尺寸；标题栏与外观烘在嵌套的 DialogFrame 本体。
 */
export function createDialog(name: string, title: string, position: { x: number; y: number } = { x: 0, y: 0 }, size: { width: number; height: number } = DIALOG_FRAME_SIZE) {
  return opsCreateDialog(name, title, position, size);
}
/**
 * 纯数据组装：物品详情要显示什么（与节点生命周期无关）
 *
 * 所有必要标签都写死在 GoodDetailDialog.prefab 节点上，编辑器改完即生效；这里不拼整行文案。
 */
function buildGoodDetailData(good: Goods, meta?: BagCellMeta): GoodDetailData {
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
      // 前后缀特殊背景的代码与素材保留，但物品详情不再使用；背景统一用 prefab 根节点九宫格底板。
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
    return data;
}

/** 悬停详情的复用窗口（#2163）：全应用一份实例，换物品只 fill 数据 + 重新摆位 */
interface HoverDetailView {
    node: Node;
    body: GoodDetailBody;
    border: Node | null;
    content: Node | null;
    data: GoodDetailData | null;
    anchorCenter: { x: number; y: number };
    anchorSize: { width: number; height: number };
    placementAnchor: Node | null;
    syncSize: () => void;
}

const HOVER_DETAIL_HIDE_DELAY_MS = 100;
let hoverView: HoverDetailView | null = null;
let hoverOwner: Node | null = null;
let hoverKey = "";
let hoverHideTimer: ReturnType<typeof setTimeout> | null = null;

/** 建一份复用的详情实例：一次性挂好尺寸同步与摆位监听、标点击穿透、进 UI 层 */
function ensureHoverDetailView(): HoverDetailView {
    if (hoverView && isValid(hoverView.node)) return hoverView;
    const body = GoodDetailBody.createEmpty();
    const node = body.node;
    const content = node.getChildByName("good_detail_content");
    const contentTransform = content?.getComponent(UITransform) ?? null;
    const view: HoverDetailView = {
      node,
      body,
      border: body.borderNode,
      content,
      data: null,
      anchorCenter: { x: 0, y: 0 },
      anchorSize: { width: 0, height: 0 },
      placementAnchor: null,
      syncSize: () => {
        if (!isValid(node) || !contentTransform) return;
        syncDialogSize(node, content, (size, radius) => view.body.applyBackground(size, radius));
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
function applyHoverDetail(view: HoverDetailView, good: Goods, anchor: Node, meta?: BagCellMeta) {
    const data = buildGoodDetailData(good, meta);
    view.data = data;
    view.body.fill(data);
    if (view.border) GoodIconView.applyBorder(view.border, good);
    view.syncSize();
    const anchorWorld = anchor.getWorldPosition();
    const layerWorld = LayerManager.UILayer.getWorldPosition();
    view.anchorCenter = { x: anchorWorld.x - layerWorld.x, y: anchorWorld.y - layerWorld.y };
    view.anchorSize = anchor.getComponent(UITransform)?.contentSize ?? GOOD_DETAIL.size;
    view.placementAnchor = anchor;
    placeGoodDetailDialog(view.node, view.anchorCenter, view.anchorSize);
    view.node.active = true;
}

/** 内容签名：同物品 / 同溯源元信息不重复填（换格只摆位） */
function hoverDetailKey(good: Goods, meta?: BagCellMeta): string {
    const from = meta?.from;
    const origin = from ? `${from.role ?? ""}|${from.monster ?? ""}|${from.at ?? ""}` : "";
    return `${good.id}|${meta?.bound ? 1 : 0}|${origin}`;
}

/** 场景卸载 / 切图：收掉复用实例，避免静态引用指向已销毁节点 */
export function resetGoodDetailHover() {
    if (hoverHideTimer !== null) {
      clearTimeout(hoverHideTimer);
      hoverHideTimer = null;
    }
    hoverOwner = null;
    hoverKey = "";
    hoverView = null;
}

/**
 * 把「悬停物品 → 显示详情 → 移出 / 销毁收掉」编成一条链（#1825）
 *
 * 背包格 / 商城卡 / NPC 商店卡共用本入口：MOUSE_ENTER 换数据、MOUSE_LEAVE 延迟收起、
 * NODE_DESTROYED 立即收掉。
 */
export function bindGoodHoverDetail(
    anchor: Node,
    good: Goods,
    options?: { meta?: BagCellMeta; detailAnchor?: Node },
  ): () => void {
    trackUiPress(anchor);
    let detached = false;
    const show = () => {
      if (detached) return;
      if (hoverHideTimer !== null) {
        clearTimeout(hoverHideTimer);
        hoverHideTimer = null;
      }
      const view = ensureHoverDetailView();
      LayerManager.bringOverlayToFront(view.node);
      hoverOwner = anchor;
      const placementAnchor = options?.detailAnchor ?? anchor;
      const key = hoverDetailKey(good, options?.meta);
      if (hoverKey === key && view.node.active && view.placementAnchor === placementAnchor) return;
      hoverKey = key;
      applyHoverDetail(view, good, placementAnchor, options?.meta);
    };
    const hideNow = () => {
      if (hoverHideTimer !== null) {
        clearTimeout(hoverHideTimer);
        hoverHideTimer = null;
      }
      if (hoverOwner !== anchor) return;
      hoverOwner = null;
      hoverKey = "";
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
      hideNow();
      anchor.off(Node.EventType.MOUSE_ENTER, onEnter);
      anchor.off(Node.EventType.MOUSE_LEAVE, onLeave);
      anchor.off(Node.EventType.NODE_DESTROYED, onDestroyed);
    };
}

/** 把物品详情弹窗摆到物品旁（数据驱动的摆位，规则见 ScreenLayout.getPopupPosition） */
export function placeGoodDetailDialog(dialog: Node, anchorCenter: { x: number; y: number }, anchorSize: { width: number; height: number }) {
  return opsPlaceGoodDetailDialog(dialog, anchorCenter, anchorSize);
}