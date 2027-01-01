import { _decorator, Component, Prefab } from "cc";
import LotteryDialog from "../lottery/LotteryDialog";

const { ccclass, property } = _decorator;

/**
 * 活动入口按钮脚本（编辑器挂在活动按钮节点上，如 `mo_long_bao_zang`）
 *
 * 用户只需做两件事：
 * 1. 把本脚本挂到活动按钮节点；
 * 2. 在 Inspector 里把该活动的专属弹窗 prefab 拖到 `dialogPrefab`，并填好 `activityKey`
 *    （与后台「客户端活动」里新增的固定 key 完全一致，如 `mo_long_bao_zang`）。
 *
 * 之后把按钮节点拖给 `Game` 组件的 `activityEntryButtons` 数组，活动控制器
 * `ActivityEntryManager` 会读后台开启活动列表决定按钮显隐与点击打开哪个弹窗。
 *
 * 本类只持数据引用与打开入口，不写任何几何 / 颜色样式；活动弹窗 TS 通用复用，
 * 新增活动只需复制 prefab、改活动 key 与按钮图标，不需要再写业务代码。
 */
@ccclass("ActivityEntryButton")
export default class ActivityEntryButton extends Component {
  /** 固定活动 key（与后台 `activity_entries.key` 对齐） */
  @property public activityKey: string = "mo_long_bao_zang";

  /** 本活动的专属弹窗 prefab（编辑器拖入，如 `mo_long_bao_zang.prefab`） */
  @property({ type: Prefab })
  public dialogPrefab: Prefab | null = null;

  /** prefab 接线是否齐全（缺弹窗拒绝打开并暴露配置错误） */
  public isComplete(): boolean {
    return Boolean(this.activityKey.trim() && this.dialogPrefab);
  }

  /** 显隐入口（只切 active，外观全在 prefab） */
  public setVisible(visible: boolean): void {
    this.node.active = Boolean(visible);
  }

  /** 打开该活动的专属弹窗，并把对应的奖池数据交给通用弹窗逻辑 */
  public open(): void {
    if (!this.isComplete()) {
      throw new Error(`[activity-entry] 活动「${this.activityKey}」按钮缺 activityKey 或 dialogPrefab 绑定`);
    }
    new LotteryDialog().openWithActivity(this.dialogPrefab!, this.activityKey.trim());
  }
}
