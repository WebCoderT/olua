import { Node } from "cc";
import { getText } from "../../configs/texts";
import { statuses } from "../../configs/game-config";
import { StatusBadge } from "../../types/status";
import { bindGoodHoverDetail, buildEntityDetail, updateHoverDetailRow } from "../helpers/parts/dialog-builder";
import StatusManager from "./StatusManager";

/**
 * 状态图标悬停详情管理器（静态类）
 *
 * 鼠标悬停在状态图标上时弹出统一详情弹窗 `GoodDetailDialog.prefab`（与物品 / 技能 / 称号 / 特效共用
 * 一份复用实例），移开或图标销毁即收起：
 * - 事件与摆位由 `bindGoodHoverDetail` 统一负责（MOUSE_LEAVE 立即收起）；
 * - 剩余时间每帧通过 `updateHoverDetailRow` 只改属性行 value，不重建行节点，归零立即收起；
 * - 永久状态（到期时刻为 Infinity）显示「永久」，限时状态显示「N 秒」；
 * - 弹窗已标点击穿透（markClickThrough），悬停期间不遮挡世界点击。
 *
 * 旧的自绘 `HoverTipDialog.prefab` 门面（技能/自定义详情）已随迁移下线：技能详情走
 * `dialog-builder.buildSkillDetail`，贵族特权行直接烘在 `NobleDialog.prefab`。
 */
export default class HoverTipManager {
  /** 状态详情（统一详情弹窗）的解绑函数：hide 时一并解绑并收起 */
  private static detachStatus: (() => void) | null = null;
  /** 状态详情的剩余时间取值器（每帧刷新） */
  private static statusRemainingProvider: (() => number) | null = null;

  /**
   * 给状态图标绑定悬停详情（走统一详情弹窗 GoodDetailDialog.prefab）
   *
   * 图标创建时调一次即可，返回该图标的解绑函数；事件与摆位由 `bindGoodHoverDetail` 统一负责
   * （MOUSE_LEAVE 立即收起），调用方不要再自己绑 MOUSE_ENTER / MOUSE_LEAVE。
   *
   * 注意：**绑定时不能调 `hide()` 解绑其它图标** —— 状态条是全量重建图标的，
   * 那样循环绑下来只有最后一个图标留有监听；只在真正悬停显示（onShow）时登记当前图标。
   */
  static bindStatusHover(badge: StatusBadge, anchor: Node): () => void {
    const status = statuses.get(badge.id);
    if (!status) return () => {};
    const seconds = StatusManager.getRemainingSeconds(badge.id);
    // #1713 起状态不再有格挡 / 防御倍率：数值行随 combat 一起下线，悬浮只留剩余时间
    const detail = buildEntityDetail(
      { icon: status.icon },
      status.label,
      status.description ?? "",
      [{ key: "remaining", value: this.remainingValue(seconds) }],
    );
    const provider = () => StatusManager.getRemainingSeconds(badge.id);
    let detach: (() => void) | null = null;
    detach = bindGoodHoverDetail(anchor, detail.good, {
      detail,
      detailKey: `status:${badge.id}`,
      hideDelayMs: 0,
      onShow: () => {
        this.detachStatus = detach;
        this.statusRemainingProvider = provider;
      },
      onHide: () => {
        if (this.statusRemainingProvider === provider) {
          this.detachStatus = null;
          this.statusRemainingProvider = null;
        }
      },
    });
    return () => {
      detach?.();
      if (this.detachStatus === detach) {
        this.detachStatus = null;
        this.statusRemainingProvider = null;
      }
    };
  }

  /** 收起当前状态详情（移开鼠标/图标销毁/场景卸载/打开弹窗时调用，幂等） */
  static hide() {
    if (this.detachStatus) {
      this.detachStatus();
      this.detachStatus = null;
    }
    this.statusRemainingProvider = null;
  }

  /** 每帧驱动（组合根 update 调用）：刷新状态剩余时间行，归零立即收起 */
  static tick() {
    if (!this.statusRemainingProvider) return;
    const seconds = this.statusRemainingProvider();
    if (seconds <= 0) {
      this.hide();
      return;
    }
    updateHoverDetailRow("remaining", this.remainingValue(seconds));
  }

  /**
   * 统一详情弹窗 remaining 行的 value（keyLabel 已显示「剩余时间」，不带前缀）
   *
   * 永久状态（#1798 贵族特权）在 `StatusManager.applySnapshot` 里把到期时刻记为 Infinity，
   * `getRemainingSeconds` 返回 Infinity；这里直接显示「永久」，不拼成「Infinity 秒」。
   */
  private static remainingValue(seconds: number): string {
    if (!Number.isFinite(seconds)) return getText("hover_row_permanent_value");
    return seconds > 0 ? getText("hover_row_seconds_value", { seconds: seconds.toFixed(1) }) : getText("hover_row_ready_value");
  }
}
