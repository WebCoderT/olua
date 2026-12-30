/**
 * 弹窗与悬停详情的运行时逻辑（#2281 UI 收敛后）
 *
 * 静态 UI 工厂已全部下线：弹窗骨架 / 底板 / 按钮 / 悬停标题行的几何、字号、配色全部烘在
 * prefab（DialogHost / DialogFrame / PrimaryButton / GoodDetailDialog）；
 * 本文件只做数据组装、prefab 实例化、动态文案 / 显隐、事件绑定与摆位。
 */

import { isValid, Node, UITransform } from "cc";
import { getText } from "../../../configs/texts";
import { monsterLabelOf, skillTypeLabels, skillTargetTypeLabels } from "../../../configs/game-config";
import { skills, cooldownSecondsOf, mpCostOf } from "../../../configs/skill";
import StorageManager from "../../core/StorageManager";
import { getAutoSkillIds } from "../../core/storage/skill-auto-prefs";
import { Goods, isEquipment } from "../../../types/good";
import { SkillTargetType } from "../../../types/skill";
import { goodShowAttributes } from "../../../configs/good";
import { equipmentSlots, getEquipmentNameParts, getRecyclePrice } from "../../../configs/equipments";
import { OECCUPATION, SEX } from "../../../types/role";
import LayerManager from "../../core/LayerManager";
import { T } from "../../../configs/hudLayout";
import { createDialog as opsCreateDialog, placeGoodDetailDialog as opsPlaceGoodDetailDialog, syncDialogSize } from "../../features/shell/DialogOps";
import { BagCellMeta } from "../../../configs/items";
import GoodDetailBody, { GoodDetailData } from "../../features/item/GoodDetailBody";
import type { GoodSlotIconRef } from "../../features/base/GoodSlotView";
import { GOOD_DETAIL, formatAttributeValue, formatOriginTime } from "./item-parts";
import { trackUiPress } from "../../utils/input/Pointer";
import { markClickThrough } from "../../utils/input/UiHit";

/** 通用弹窗缺省尺寸（#1863 内联，原 configs dialogFrame.size = ui.css --dlg-w-md/--dlg-h-md） */
export const DIALOG_FRAME_SIZE = { width: T.stage.dlgWidthMd, height: T.stage.dlgHeightMd };

/**
 * 创建通用弹窗（骨架来自 `ui/features/shell/DialogHost.prefab`）
 *
 * prefab 由 Game 场景的 `Game.dialogHostPrefab` 注入；缺注入直接抛错（不留代码兜底路径）。
 * 代码只写宿主节点名、位置与数据驱动的面板尺寸；标题栏与外观烘在嵌套的 DialogFrame 本体。
 */
export function createDialog(name: string, title: string, position: { x: number; y: number } = { x: 0, y: 0 }, size: { width: number; height: number } = DIALOG_FRAME_SIZE) {
  return opsCreateDialog(name, title, position, size);
}
/**
 * 装备穿戴要求（职业 / 性别码 → texts.ts 文案 key）
 *
 * 口径与服务端 `common/constants/game-enums.ts` 的 `OCCUPATION_LABELS` / `SEX_LABELS`
 * 及穿戴校验 `GameHelper.getEquipmentRejectReason` 完全一致；不再从装备名后缀拆职业
 * （装备名已无 `·职业` 后缀，且穿戴限制权威在 equipment.occupation / equipment.sex）。
 */
const EQUIPMENT_OCCUPATION_TEXT_KEYS: Record<OECCUPATION, string> = {
  [OECCUPATION.ZHAN]: "label_equip_occupation_1",
  [OECCUPATION.FA]: "label_equip_occupation_2",
  [OECCUPATION.DAO]: "label_equip_occupation_3",
  [OECCUPATION.ALL]: "label_equip_occupation_4",
};
const EQUIPMENT_SEX_TEXT_KEYS: Record<SEX, string> = {
  [SEX.BOY]: "label_equip_sex_1",
  [SEX.GRIL]: "label_equip_sex_2",
  [SEX.ALL]: "label_equip_sex_3",
};

/**
 * 纯数据组装：详情弹窗要显示什么（与节点生命周期无关）
 *
 * 固定头部只给 名字 / 介绍；其余全部转成 { key, value } 属性行，
 * key 的中文文案与行顺序集中在 configs/good-detail-rows，渲染层按 key 查表。
 * 物品 / 技能 / 称号 / 特效共用这一套：谁有哪个 key 就显示哪行。
 */
function buildGoodDetailData(good: Goods, meta?: BagCellMeta): GoodDetailData {
    const data: GoodDetailData = { good, rows: [] };
    const rows = data.rows!;
    if (isEquipment(good)) {
      const parts = getEquipmentNameParts(good);
      data.titleEquip = {
        prefix: parts.prefix.label,
        name: parts.label,
        suffix: parts.suffix.label,
        prefixColor: parts.prefix.color,
        suffixColor: parts.suffix.color,
      };
      rows.push({ key: "level", value: String(good.level) });
      rows.push({ key: "slot", value: equipmentSlots.get(good.slot)?.label ?? getText("label_good_slot_fallback") });
      const occupationKey = EQUIPMENT_OCCUPATION_TEXT_KEYS[good.occupation];
      rows.push({ key: "occupation", value: occupationKey ? getText(occupationKey) : good.occupation });
      const sexKey = EQUIPMENT_SEX_TEXT_KEYS[good.sex];
      rows.push({ key: "sex", value: sexKey ? getText(sexKey) : good.sex });
      rows.push({ key: "recyclePrice", value: String(getRecyclePrice(good)) });
      for (const attr of goodShowAttributes.get(good.slot) ?? []) {
        rows.push({ key: attr, value: formatAttributeValue(good[attr]) });
      }
      if ((good.tags ?? []).length) rows.push({ key: "tags", value: good.tags.join(" · ") });
      // 前后缀特殊背景的代码与素材保留，但物品详情不再使用；背景统一用 prefab 根节点九宫格底板。
    } else {
      data.titlePlain = good.label;
    }
    if (meta && meta.bound === true) rows.push({ key: "bound", value: getText("label_good_detail_bound") });
    const origin = meta?.from;
    if (origin) {
      if (origin.role) rows.push({ key: "originRole", value: origin.role });
      if (origin.monster) rows.push({ key: "originMonster", value: monsterLabelOf(origin.monster) });
      if (typeof origin.at === "number" && origin.at > 0) rows.push({ key: "originTime", value: formatOriginTime(origin.at) });
    }
    data.description = good.description;
    return data;
}

/** 悬停详情的复用窗口（#2163）：全应用一份实例，换物品只 fill 数据 + 重新摆位 */
interface HoverDetailView {
    node: Node;
    body: GoodDetailBody;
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
function applyHoverDetail(view: HoverDetailView, good: Goods, anchor: Node, meta?: BagCellMeta, detail?: GoodDetailData) {
    // 非物品图标（技能 / 称号 / 特效 / 时装）由调用方给完整详情；物品走默认组装
    const data = detail ?? buildGoodDetailData(good, meta);
    view.data = data;
    // 图标 / 边框 / 角标统一由 GoodSlot.prefab 渲染（含动画帧与物品槽对齐），
    // 旧的 GoodIconView.applyBorder 链路已撤，避免双层边框。
    view.body.fill(data);
    view.syncSize();
    const anchorWorld = anchor.getWorldPosition();
    const layerWorld = LayerManager.UILayer.getWorldPosition();
    view.anchorCenter = { x: anchorWorld.x - layerWorld.x, y: anchorWorld.y - layerWorld.y };
    view.anchorSize = anchor.getComponent(UITransform)?.contentSize ?? GOOD_DETAIL.size;
    view.placementAnchor = anchor;
    placeGoodDetailDialog(view.node, view.anchorCenter, view.anchorSize);
    view.node.active = true;
}

/**
 * 非物品图标的详情组装（技能 / 称号 / 特效 / 时装共用）
 *
 * 图标走 good.icon（最小 Goods 也够），头部名字 / 介绍与属性行由调用方按实体数据给；
 * 行的 key 对应 configs/good-detail-rows 的文案，value 是拼好的展示串。
 * iconRef 只在实体走 iconDisplay 动态配置时传（称号 / 特效）：详情弹窗内部新建的
 * GoodSlot 靠它读同一份快照配置，保证弹窗内外图标的动/静、对齐、帧率一致。
 */
export function buildEntityDetail(
  good: Pick<Goods, "icon">,
  title: string,
  description: string,
  rows: import("../../../configs/good-detail-rows").GoodDetailRowValue[],
  iconRef?: GoodSlotIconRef,
): GoodDetailData {
  return { good: good as Goods, ...(iconRef ? { iconRef } : {}), titlePlain: title, description, rows };
}

/** 技能详情（快捷栏 / 技能行共用）：内容口径与旧技能提示一致，改走统一详情弹窗 */
export function buildSkillDetail(skillId: import("../../../types/skill").SkillId): { detail?: GoodDetailData; detailKey?: string } {
  const skill = skills.get(skillId);
  if (!skill) return {};
  const level = StorageManager.findOnlineRole()?.skills[skillId] ?? 1;
  const rows = [
    { key: "skillType", value: getText("hover_skill_type", { type: skillTypeLabels[skill.type], target: skillTargetTypeLabels[skill.targetType] }) },
    { key: "skillLevel", value: getText("hover_skill_level", { level: skill.level }) },
    { key: "mpCost", value: getText("hover_skill_mp", { cost: mpCostOf(skill, level) }) },
    { key: "cooldown", value: getText("hover_skill_cooldown", { seconds: cooldownSecondsOf(skill, level) }) },
    { key: "distance", value: getText("hover_skill_distance", { distance: skill.distance }) },
    { key: "mastery", value: getText("hover_skill_mastery", { level: getText("label_skill_level", { level }) }) },
    {
      key: "autoRelease",
      value: skill.targetType === SkillTargetType.PLACE
        ? getText("hover_skill_auto_area")
        : !skill.canAuto
          ? getText("hover_skill_auto_disabled")
          : skill.isBasicAttack === true
            ? getText("hover_skill_auto_always")
            : getAutoSkillIds(StorageManager.findOnlineRole()?.id ?? "").has(skillId)
              ? getText("hover_skill_auto_on")
              : getText("hover_skill_auto_off"),
    },
  ];
  return { detail: buildEntityDetail({ icon: skill.icon }, skill.label, skill.description ?? "", rows), detailKey: `skill:${skillId}` };
}

/** 内容签名：同物品 / 同溯源元信息不重复填（换格只摆位） */
function hoverDetailKey(good: Goods, meta?: BagCellMeta): string {
    const from = meta?.from;
    const origin = from ? `${from.role ?? ""}|${from.monster ?? ""}|${from.at ?? ""}` : "";
    return `${good.id}|${meta?.bound ? 1 : 0}|${origin}`;
}

/** 场景卸载 / 切图 / 快捷栏点击或拖拽：收掉复用实例，避免静态引用指向已销毁节点或弹窗残留 */
export function resetGoodDetailHover() {
    if (hoverHideTimer !== null) {
      clearTimeout(hoverHideTimer);
      hoverHideTimer = null;
    }
    // 关键：只清状态而不收节点会让弹窗「卡住」—— 点快捷栏技能时 onSlotTouchStart 调本函数，
    // 指针仍停在槽上不会再触发 MOUSE_ENTER，复用详情窗便一直悬在那里关不掉
    if (hoverView && isValid(hoverView.node)) hoverView.node.active = false;
    hoverOwner = null;
    hoverKey = "";
    hoverView = null;
}

/**
 * 把「悬停物品 → 显示详情 → 移出 / 销毁收掉」编成一条链（#1825）
 *
 * 背包格 / 商城卡 / NPC 商店卡 / 状态图标共用本入口：MOUSE_ENTER 换数据、MOUSE_LEAVE 延迟收起、
 * NODE_DESTROYED 立即收掉。`hideDelayMs = 0` 可让 MOUSE_LEAVE 立即收起（状态图标沿用旧手感）。
 */
export function bindGoodHoverDetail(
    anchor: Node,
    good: Goods,
    options?: {
      meta?: BagCellMeta;
      detailAnchor?: Node;
      detail?: GoodDetailData;
      detailKey?: string;
      hideDelayMs?: number;
      /** 真正开始展示这一份详情时回调（状态图标据此登记当前生效的图标，避免批量绑定互相解绑） */
      onShow?: () => void;
      /** 这一份详情被收起时回调 */
      onHide?: () => void;
    },
  ): () => void {
    trackUiPress(anchor);
    let detached = false;
    const hideDelayMs = options?.hideDelayMs ?? HOVER_DETAIL_HIDE_DELAY_MS;
    const show = () => {
      if (detached) return;
      if (hoverHideTimer !== null) {
        clearTimeout(hoverHideTimer);
        hoverHideTimer = null;
      }
      const view = ensureHoverDetailView();
      LayerManager.bringOverlayToFront(view.node);
      hoverOwner = anchor;
      options?.onShow?.();
      const placementAnchor = options?.detailAnchor ?? anchor;
      const key = options?.detailKey ?? hoverDetailKey(good, options?.meta);
      if (hoverKey === key && view.node.active && view.placementAnchor === placementAnchor) return;
      hoverKey = key;
      applyHoverDetail(view, good, placementAnchor, options?.meta, options?.detail);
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
      options?.onHide?.();
    };
    const hideSoon = () => {
      if (hoverOwner !== anchor || hoverHideTimer !== null) return;
      if (hideDelayMs <= 0) {
        hideNow();
        return;
      }
      hoverHideTimer = setTimeout(() => {
        hoverHideTimer = null;
        hideNow();
      }, hideDelayMs);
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