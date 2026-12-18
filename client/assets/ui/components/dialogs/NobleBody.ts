import { _decorator, Component, Label, Node, Prefab } from "cc";
import ToneButton from "../common/ToneButton";
import NobleProgressView from "../common/NobleProgressView";
import NoblePrivilegeCard from "./NoblePrivilegeCard";
import { blockClickThrough } from "../../utils/input/UiHit";


const { ccclass, property } = _decorator;

/**
 * 贵族等级弹窗**本体**组件（#1951 设计稿 34）
 *
 * 本体是 `ui/prefabs/dialogs/NobleDialog.prefab`，由 Game 场景的
 * `Game.nobleDialogPrefab` 静态注入。外壳由 `DialogFrame.prefab` 提供，
 * 三栏静态件（滚动区 / 中栏容器 / 右栏 kv / 底部按钮）全在 prefab，代码只传数据。
 *
 * 左列 6 档卡片 / 中栏文字 / 进度条 / 右栏三张特权卡都是 prefab 静态节点，
 * 运行时只改文字与选中态；状态 / 称号 / 特效数据仍来自 `statuses` / `nobleTiers` 快照。
 * 进度条是 `NobleProgressView`（矢量条载体）。
 *
 * 节点契约（单测按它解析 prefab，不手抄节点名；prefab 改层级/改名要同步这里）
 */
export const nobleDialogPrefab = {
  name: "NobleDialog",
  nodes: {
    /** 左列档位滚动视口与内容容器 */
    list: "noble_list",
    content: "noble_list_content",
    /** 中栏容器（GlassPanel 实例） */
    center: "noble_center",
    /** 左列 6 行静态档位卡片（示例文字在 prefab，运行时只改数据与选中态） */
    tier1: "noble_tier_1",
    tier2: "noble_tier_2",
    tier3: "noble_tier_3",
    tier4: "noble_tier_4",
    tier5: "noble_tier_5",
    tier6: "noble_tier_6",
    /** 中栏档名 / 描述 / 进度文案（TextLabel 实例，Label 现取） */
    nameNode: "noble_name",
    descNode: "noble_desc",
    progressNode: "noble_progress",
    /** 中栏进度条（NobleProgressView） */
    progressBar: "noble_progress_bar",
    /** 右栏四项特权值节点（TextLabel 实例 / 物品格槽位） */
    discountValue: "noble_discount_value",
    statusSlot: "noble_status_slot",
    titleSlot: "noble_title_slot",
    effectSlot: "noble_effect_slot",
    /** 三张烘进槽位的特权卡（NoblePrivilegeCard 嵌套实例，运行时只 apply） */
    statusCard: "noble_status_card",
    titleCard: "noble_title_card",
    effectCard: "noble_effect_card",
    /** 右栏底部两行 kv 数值（TextLabel 实例） */
    thresholdValue: "noble_threshold_value",
    rechargeValue: "noble_recharge_value",
    /** 底部「前往商城」按钮（ToneButton 实例） */
    mallButton: "noble_mall_button",
  },
};

@ccclass("NobleBody")
export default class NobleBody extends Component {
  /** 由 Game 场景在 start 时把 prefab 注入进来（每个 Body 各自一份） */
  private static prefab: Prefab | null = null;
  public static setPrefab(prefab: Prefab | null): void {
    NobleBody.prefab = prefab;
  }
  public static getPrefab(): Prefab | null {
    return NobleBody.prefab;
  }

  @property({ type: Node }) public list: Node | null = null;
  @property({ type: Node }) public content: Node | null = null;
  @property({ type: Node }) public center: Node | null = null;
  @property({ type: Node }) public nameNode: Node | null = null;
  @property({ type: Node }) public descNode: Node | null = null;
  @property({ type: Node }) public progressNode: Node | null = null;
  @property({ type: Node }) public progressBarNode: Node | null = null;
  @property({ type: Node }) public discountValueNode: Node | null = null;
  @property({ type: Node }) public statusSlot: Node | null = null;
  @property({ type: Node }) public titleSlot: Node | null = null;
  @property({ type: Node }) public effectSlot: Node | null = null;
  @property({ type: Node }) public statusCardNode: Node | null = null;
  @property({ type: Node }) public titleCardNode: Node | null = null;
  @property({ type: Node }) public effectCardNode: Node | null = null;
  @property({ type: Node }) public thresholdValueNode: Node | null = null;
  @property({ type: Node }) public rechargeValueNode: Node | null = null;
  @property({ type: Node }) public mallButtonNode: Node | null = null;

  public get nameLabel(): Label | null { return this.nameNode?.getComponent(Label) ?? null; }
  public get descLabel(): Label | null { return this.descNode?.getComponent(Label) ?? null; }
  public get progressLabel(): Label | null { return this.progressNode?.getComponent(Label) ?? null; }
  public get discountLabel(): Label | null { return this.discountValueNode?.getComponent(Label) ?? null; }
  public get thresholdLabel(): Label | null { return this.thresholdValueNode?.getComponent(Label) ?? null; }
  public get rechargeLabel(): Label | null { return this.rechargeValueNode?.getComponent(Label) ?? null; }
  public get progressView(): NobleProgressView | null { return this.progressBarNode?.getComponent(NobleProgressView) ?? null; }
  public get mallButton(): ToneButton | null { return this.mallButtonNode?.getComponent(ToneButton) ?? null; }
  public get statusCard(): NoblePrivilegeCard | null { return this.statusCardNode?.getComponent(NoblePrivilegeCard) ?? null; }
  public get titleCard(): NoblePrivilegeCard | null { return this.titleCardNode?.getComponent(NoblePrivilegeCard) ?? null; }
  public get effectCard(): NoblePrivilegeCard | null { return this.effectCardNode?.getComponent(NoblePrivilegeCard) ?? null; }

  protected onLoad() {
    if (this.list) blockClickThrough(this.list);
  }

  /** @property 引用是否齐全（缺一件就不出窗，不给半残空壳） */
  public isComplete(): boolean {
    return !!(
      this.list && this.content && this.center &&
      this.nameLabel && this.descLabel && this.progressLabel && this.progressView &&
      this.discountLabel && this.statusSlot && this.titleSlot && this.effectSlot &&
      this.statusCard && this.statusCard.isComplete() &&
      this.titleCard && this.titleCard.isComplete() &&
      this.effectCard && this.effectCard.isComplete() &&
      this.thresholdLabel && this.rechargeLabel && this.mallButton
    );
  }
}
