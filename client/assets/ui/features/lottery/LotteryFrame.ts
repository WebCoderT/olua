import { _decorator, Button, Component, Node } from "cc";
import ToneButton from "../base/ToneButton";

const { ccclass, property } = _decorator;

/**
 * 活动抽奖弹窗的节点名契约（静态件唯一真相在 `mo_long_bao_zang.prefab`）
 *
 * 组件 TS 是**通用可复用**的：以后新增活动只需在编辑器复制一份活动专属 prefab
 * （按活动 key 命名）、摆好 15 个静态 `Slot` 框，复用本脚本与 `LotteryDialog.ts`，
 * 不需要为新活动另写一套 TS。
 *
 * 整窗形态：根 640×360、背景动画帧 Sprite、右上角 `DialogCloseButton`、
 * `Draggable` 与 `DialogFocusRaise` 全烘在 prefab；运行时只接线、播动画与填数据。
 */
export const lotteryDialogPrefab = {
  name: "mo_long_bao_zang",
  nodes: {
    closeButton: "DialogCloseButton",
    /** 15 个静态大奖展示框的容器（Layout 自动排列） */
    slotContainer: "lottery_list_scroll",
    drawOneButton: "lottery_draw_one_button",
    drawTenButton: "lottery_draw_ten_button",
  },
};

/** 奖品展示框数量（客户端有几格，管理端就勾几条大奖；小奖不展示） */
export const LOTTERY_SLOT_COUNT = 15;

/** 静态框名（容器下 `Slot` / `Slot-001` … `Slot-014`） */
export function lotterySlotName(index: number): string {
  return index === 0 ? "Slot" : `Slot-${("000" + index).slice(-3)}`;
}

/**
 * 活动抽奖弹窗**本体**组件（通用，供活动专属 prefab 复用）
 *
 * 本体是 `ui/features/lottery/<activity_key>.prefab`，由活动按钮上的
 * `ActivityEntryButton.dialogPrefab` 静态注入（不走 resources.load）；
 * 根节点即整窗，组件引用走本组件的 @property，不存在外壳与代码手拼。
 *
 * 收纳窗内**不随数据变化的静态件**：
 * - 右上角关闭键（`closeButtonNode`：编辑器把根下 `DialogCloseButton` 实例拖进来）；
 * - 15 个静态大奖框（按节点名从 `lottery_list_scroll` 下取，不在 TS 里 new 节点）；
 * - 单抽 / 十连两键（今日次数与余额由服务端权威判定，不另摆静态文本件）。
 *
 * 奖品图标由 `GoodSlotView` 复用挂进静态 `Slot` 框；**只展示服务端下发的大奖清单**，
 * 小奖不展示但仍参与服务端 roll。
 */
@ccclass("LotteryFrame")
export default class LotteryFrame extends Component {
  /** 右上角关闭键（编辑器把根下 DialogCloseButton 实例拖进来，不按节点名查找） */
  @property({ type: Node })
  public closeButtonNode: Node | null = null;
  /** `closeButtonNode` 上的 cc.Button（`DialogCloseButton.prefab` 烘死） */
  public get closeButton(): Button | null {
    return this.closeButtonNode?.getComponent(Button) ?? null;
  }

  /** 15 个静态大奖框的容器（节点名 `lottery_list_scroll` 烘在 prefab） */
  public get slotContainer(): Node | null {
    return this.node.getChildByName(lotteryDialogPrefab.nodes.slotContainer);
  }

  /** 按固定名取齐 15 个静态框；缺任一即返回空数组（isComplete 拒开并暴露配置错误） */
  public get slots(): Node[] {
    const container = this.slotContainer;
    if (!container) return [];
    const slots: Node[] = [];
    for (let i = 0; i < LOTTERY_SLOT_COUNT; i += 1) {
      const slot = container.getChildByName(lotterySlotName(i));
      if (!slot) return [];
      slots.push(slot);
    }
    return slots;
  }

  //#region 单抽 / 十连（ToneButton.prefab 实例里的组件不能被宿主 @property 引，挂 Node 现取）

  @property({ type: Node })
  public drawOneButtonNode: Node | null = null;
  public get drawOneButton(): ToneButton | null {
    return this.drawOneButtonNode?.getComponent(ToneButton) ?? null;
  }
  @property({ type: Node })
  public drawTenButtonNode: Node | null = null;
  public get drawTenButton(): ToneButton | null {
    return this.drawTenButtonNode?.getComponent(ToneButton) ?? null;
  }
  //#endregion

  /** 背景动画帧率（编辑器在 prefab 上填，TS 原样传给 AnimationHelper；默认 12） */
  @property public backgroundFrameRate: number = 12;

  /** @property 引用是否齐全（缺一个弹窗就拒开并抛错暴露配置错误） */
  public isComplete(): boolean {
    return Boolean(
      this.closeButton &&
      this.drawOneButton &&
      this.drawTenButton &&
      this.slotContainer &&
      this.slots.length === LOTTERY_SLOT_COUNT,
    );
  }
}
