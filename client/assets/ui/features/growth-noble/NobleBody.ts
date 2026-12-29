import { _decorator, Button, Component, Label, Node, Prefab } from "cc";
import ToneButton from "../base/ToneButton";
import NobleProgressView from "./NobleProgressView";
import { blockClickThrough } from "../../utils/input/UiHit";


const { ccclass, property } = _decorator;

/**
 * 贵族等级弹窗**本体**组件（#1951 设计稿 34）
 *
 * 本体是 `ui/features/growth-noble/NobleDialog.prefab`，由 Game 场景的
 * `Game.nobleDialogPrefab` 静态注入。弹窗形态为**根即整窗**（底板 / `DialogCloseButton` /
 * `Draggable` / `DialogFocusRaise` 全烘在 prefab 根上），三栏静态件全在 prefab，代码只传数据。
 *
 * 中栏文字 / 进度条 / 右栏 kv 是 prefab 静态节点，运行时只改文字；
 * 左列档位卡由 NobleDialog 用 Card.prefab 实例化进 `noble_list_content`；
 * 右栏三项特权槽由 prefab 烘 Slot，NobleDialog 在 Slot 下挂 GoodSlot 只填图标，
 * 没数据整行（槽 + 左侧标签）隐藏。状态 / 称号 / 特效数据仍来自快照。
 * 进度条是 `NobleProgressView` 薄壳，实际由引擎 `cc.ProgressBar` + 单张填充 Sprite 驱动。
 *
 * 节点契约（单测按它解析 prefab，不手抄节点名；prefab 改层级/改名要同步这里）
 */
export const nobleDialogPrefab = {
  name: "NobleDialog",
  nodes: {
    /** 左列档位滚动视口与内容容器 */
    list: "noble_list",
    content: "noble_list_content",
    /** 中栏容器（静态 prefab 节点） */
    center: "noble_center",
    /** 左列卡片由 Card.prefab 运行时实例化进 content，prefab 不再烘静态档位行 */
    /** 中栏档名 / 描述 / 进度文案（TextLabel 实例，Label 现取） */
    nameNode: "noble_name",
    descNode: "noble_desc",
    progressNode: "noble_progress",
    /** 中栏进度条（NobleProgressView 薄壳 → 引擎 cc.ProgressBar） */
    progressBar: "noble_progress_bar",
    /** 右栏内容容器（5 行 row：折扣 / 状态 / 称号 / 特效 / 门槛 / 累计） */
    rightContent: "noble_content",
    /** 四项特权值：折扣行 value + 三项特权行的 value（Slot.prefab，下挂 GoodSlot 填图标） */
    discountValue: "noble_discount_value",
    /** 三项特权行（无数据时整行隐藏，连左侧 label 一起不显示） */
    statusRow: "row-001",
    titleRow: "row-002",
    effectRow: "row-003",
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
  @property({ type: Node }) public nameNode: Node | null = null;
  @property({ type: Node }) public descNode: Node | null = null;
  @property({ type: Node }) public progressNode: Node | null = null;
  @property({ type: Node }) public progressBarNode: Node | null = null;
  @property({ type: Node }) public discountValueNode: Node | null = null;
  @property({ type: Node }) public thresholdValueNode: Node | null = null;
  @property({ type: Node }) public rechargeValueNode: Node | null = null;
  @property({ type: Node }) public mallButtonNode: Node | null = null;
  /** 右上角关闭键（`DialogCloseButton.prefab` 实例，整窗形态由编辑器拖入） */
  @property({ type: Node }) public closeButtonNode: Node | null = null;

  public get nameLabel(): Label | null { return this.nameNode?.getComponent(Label) ?? null; }
  public get descLabel(): Label | null { return this.descNode?.getComponent(Label) ?? null; }
  public get progressLabel(): Label | null { return this.progressNode?.getComponent(Label) ?? null; }
  public get discountLabel(): Label | null { return this.discountValueNode?.getComponent(Label) ?? null; }
  public get thresholdLabel(): Label | null { return this.thresholdValueNode?.getComponent(Label) ?? null; }
  public get rechargeLabel(): Label | null { return this.rechargeValueNode?.getComponent(Label) ?? null; }
  public get progressView(): NobleProgressView | null { return this.progressBarNode?.getComponent(NobleProgressView) ?? null; }
  public get mallButton(): ToneButton | null { return this.mallButtonNode?.getComponent(ToneButton) ?? null; }
  public get closeButton(): Button | null { return this.closeButtonNode?.getComponent(Button) ?? null; }

  protected onLoad() {
    if (this.list) blockClickThrough(this.list);
  }

  /** @property 引用是否齐全（缺一件就不出窗，不给半残空壳） */
  public isComplete(): boolean {
    return !!(
      this.list && this.content &&
      this.nameLabel && this.descLabel && this.progressLabel && this.progressView &&
      this.discountLabel && this.thresholdLabel && this.rechargeLabel && this.mallButton
    );
  }
}
