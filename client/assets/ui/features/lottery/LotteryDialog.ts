import { mountPrefab } from "../../helpers/parts/dialog-primitives";
import { isValid, Node, Prefab } from "cc";
import BaseDialog, { bindRootCloseButton } from "../shell/dialog-kit";
import AnimationHelper from "../../helpers/AnimationHelper";
import GoodSlotView from "../base/GoodSlotView";
import Slot from "../base/Slot";
import LotteryFrame, { LOTTERY_SLOT_COUNT } from "./LotteryFrame";
import { getItem } from "../../../configs/items";
import LotteryService from "../../core/storage/lottery-service";
import RoleCache from "../../core/storage/role-cache";
import { updateRoleUi } from "../../core/storage/ui-bridge";
import RoleUIManager from "../../core/RoleUIManager";

import type { LotteryPoolView } from "../../utils/net/ApiModels";
import LotteryResultDialog from "./LotteryResultDialog";

/**
 * 背景动画帧（resources 下 plist 路径，不含扩展名）与循环片段参数
 *
 * 帧动画唯一入口是 AnimationHelper；根节点的 640×360 几何、首帧 Sprite、
 * Draggable / DialogFocusRaise 与背景帧率（LotteryFrame.backgroundFrameRate）
 * 全烘在活动专属 prefab，这里只播帧、绑事件。
 */
const BACKGROUND_ANIMATION = "ui/bgs/plist/sfx_700406_0";
const BACKGROUND_CLIP = "lottery_background";

/**
 * 活动抽奖弹窗（TS 通用可复用，prefab 按活动 key 专属）
 *
 * 整窗形态（根即整窗，背景是 9 帧循环动画）：尺寸 / 底板 / 右上角关闭键 /
 * 背景动画首帧 / 拖拽与置顶全烘在 `mo_long_bao_zang.prefab`，TS 不传 name / title / size，
 * 也不覆写静态外观；打开即播背景动画，关闭时停掉在途状态。
 *
 * 活动按钮 `ActivityEntryButton` 把专属 prefab 与 `activityKey` 传进来（`openWithActivity`），
 * 本类按 key 从服务端奖池清单里挑出该活动对应的池：
 * - **只展示服务端算好的 `grandItems`**（管理端勾了大奖的条目）—— 15 个静态 Slot 框，
 *   勾几条就亮几个，多余框隐藏；小奖不展示，但仍按权重参与服务端 roll；
 * - 开奖：单抽 / 十连都在服务端结算（扣费、入包、限抽占位一次落库），回执带
 *   「奖品 + 扣费后余额 + 发奖后背包 + 修订号」，本地以回执为准整体替换 ——
 *   失败（余额不足 / 次数用完 / 池不可用）提示由请求层弹，余额与背包不动；
 *   成功后另开独立 `LotteryResultDialog` 展示物品，**本窗永远停在奖池页**（#1989）；
 *
 * 实例由使用方（活动按钮）创建持有，不导出全局单例。
 */
export default class LotteryDialog extends BaseDialog {
  /** 活动按钮传进来的专属 prefab（未传时回落 LotteryFrame.getPrefab()） */
  private prefabOverride: Prefab | null = null;
  /** 活动固定 key（空串 = 兼容旧通用抽奖：取服务端排序首个可用池） */
  private activityKey = "";
  /** 静态骨架（prefab 未注入 = 场景配置错误，抛错暴露，AchievementDialog 同款） */
  private frame: LotteryFrame | null = null;
  /** 奖池（打开时拉一次；服务端已按 sort_order 排好序） */
  private pools: LotteryPoolView[] = [];
  /** 当前池 id（活动对应池，开奖时原样传给服务端） */
  private activePoolId = "";
  /** 打开次数：异步奖池回执只认最后一次打开 */
  private refreshSeq = 0;
  /** 开奖请求在途标记（防连点：一次开奖是「占位 + 扣钱 + 落库」事务，重复点击只多弹一次失败） */
  private drawing = false;

  /**
   * 以活动专属 prefab 与固定 key 打开（活动入口按钮调用）
   *
   * 活动 key 决定取哪个奖池，prefab 决定弹窗外观；TS 逻辑在多个活动间复用。
   */
  openWithActivity(prefab: Prefab, activityKey: string) {
    this.prefabOverride = prefab;
    this.activityKey = activityKey;
    this.open();
  }

  /** 打开弹窗（重复点即关闭；本体 prefab 即整窗） */
  open() {
    this.openStaticRoot(() => this.build());
  }

  /** 关闭弹窗：停掉背景动画状态、清在途标记；节点随整窗销毁 */
  protected onClose() {
    this.drawing = false;
    if (this.dialog && isValid(this.dialog)) AnimationHelper.stopTree(this.dialog);
  }

  /** 弹窗节点已失效（场景切换）时清引用，下次打开按全量重建走 */
  protected reset() {
    this.frame = null;
    this.pools = [];
    this.activePoolId = "";
    this.drawing = false;
  }

  //#region 组装

  /** 首次建窗：挂本体 prefab + 播背景动画 + 接管关闭键 + 绑两键 + 拉奖池数据首绘 */
  private build(): Node {
    const prefab = this.prefabOverride;
    if (!prefab) {
      throw new Error("活动抽奖弹窗 prefab 未注入：请确认 ActivityEntryButton.dialogPrefab 已绑定");
    }
    const node = mountPrefab(prefab);
    const frame = node.getComponent(LotteryFrame);
    if (!frame || !frame.isComplete() || !frame.closeButton) {
      node.destroy();
      throw new Error(`活动抽奖弹窗: prefab 缺件 [${frame ? frame.missingRefs().join(" / ") : "LotteryFrame 组件"}]`);
    }
    this.frame = frame;
    bindRootCloseButton(frame.closeButton, node);
    // 背景动画直接播在根节点（根自带 Sprite 与 640×360 UITransform），帧率由 prefab 传入
    AnimationHelper.playLoopAtlas(BACKGROUND_CLIP, node, BACKGROUND_ANIMATION, frame.backgroundFrameRate);
    // 开奖两键
    frame.drawOneButton?.onTap(() => void this.draw(1), this);
    frame.drawTenButton?.onTap(() => void this.draw(10), this);
    // 数据没到前先收干净（不闪默认骨架）
    this.render();
    // 奖池异步拉（不阻塞打开；拉到才铺列表，失败 = 空态）
    this.refreshSeq += 1;
    void this.loadPools(this.refreshSeq);
    return node;
  }

  /** 拉一次奖池（失败保持空态，不给假数据） */
  private async loadPools(seq = this.refreshSeq) {
    const info = await LotteryService.loadLottery();
    if (seq !== this.refreshSeq || !this.frame || !isValid(this.frame.node)) return;
    this.pools = info?.pools ?? [];
    // 活动 key 非空时只认挂到该活动的池；无页签形态取首个可用池
    const candidates = this.activityKey
      ? this.pools.filter((row) => row.activityKey === this.activityKey)
      : this.pools;
    const pool = candidates.find((row) => row.available !== false) ?? candidates[0];
    this.activePoolId = pool?.id ?? "";
    this.render();
  }

  //#endregion

  //#region 渲染

  /** 按当前池重绘 15 个大奖展示框、每抽价格与开奖两键 */
  private render() {
    const frame = this.frame;
    if (!frame || !isValid(frame.node)) return;
    this.renderSlots();
    this.renderPrice(this.poolOf(this.activePoolId));
    this.renderDrawButtons(this.poolOf(this.activePoolId));
  }

  /**
   * 每抽价格：文案取服务端奖池 `costBindGold`（「1000元宝/次」），
   * prefab 上的静态样板只是占位；奖池未到 / 不可用时先隐藏，不闪写死价格。
   */
  private renderPrice(pool: LotteryPoolView | null) {
    const frame = this.frame;
    if (!frame) return;
    const label = frame.priceLabel;
    if (!label) return;
    label.node.active = Boolean(pool);
    if (!pool) return;
    const text = `${pool.costBindGold}元宝/次`;
    if (label.string !== text) label.string = text;
  }

  /**
   * 展示框：只铺服务端下发的大奖（grandItems），小奖不显示。
   *
   * 15 个 Slot 是 prefab 静态件，GoodSlotView 首次挂进空槽后复用；
   * 管理端勾了几条大奖就亮几个框，多余框隐藏 —— 绝不按小奖补位。
   */
  private renderSlots() {
    const frame = this.frame;
    if (!frame) return;
    const slots = frame.slots;
    if (slots.length !== LOTTERY_SLOT_COUNT) return;
    const grandItems = this.poolOf(this.activePoolId)?.grandItems ?? [];
    slots.forEach((slot, index) => {
      if (!isValid(slot)) return;
      const item = grandItems[index];
      slot.active = Boolean(item);
      if (!item) return;
      const slotView = slot.getComponent(Slot);
      slotView?.setEmpty(false);
      let goodSlot = slot.getComponentInChildren(GoodSlotView);
      if (!goodSlot) {
        const node = GoodSlotView.instantiate();
        slot.addChild(node);
        goodSlot = node.getComponent(GoodSlotView)!;
      }
      const signature = `${item.goodId}\u0001${item.count}`;
      const cache = slot as Node & { __lotterySlotSignature?: string };
      if (cache.__lotterySlotSignature === signature) return;
      cache.__lotterySlotSignature = signature;
      goodSlot.apply({ good: getItem(item.goodId), count: item.count });
    });
  }

  /** 开奖两键：池不可用或今日次数用满时置灰（次数与余额服务端仍是权威校验） */
  private renderDrawButtons(pool: LotteryPoolView | null) {
    const frame = this.frame;
    if (!frame) return;
    const unavailable = !pool || pool.available === false;
    const dailyFull = !!pool && pool.dailyLimit > 0 && pool.drawnToday >= pool.dailyLimit;
    frame.drawOneButton?.setInteractable(!unavailable && !dailyFull);
    frame.drawTenButton?.setInteractable(!unavailable && !dailyFull);
  }

  //#endregion

  //#region 开奖

  /**
   * 开奖（单抽 / 十连）：结算全在服务端，回执为准刷新本地存档
   *
   * 本地预检只有「角色在不在」一条 —— 次数 / 余额 / 背包容量服务端都判（20047 / 20011 / 20012），
   * 失败提示由请求层弹出，余额与背包不动。
   */
  private async draw(count: 1 | 10) {
    if (this.drawing) return;
    const role = RoleCache.findOnlineRole();
    if (!role) return;
    this.drawing = true;
    const result = await LotteryService.drawLottery(role, this.activePoolId, count);
    this.drawing = false;
    if (!result) return;
    // 回执为准：余额 / 背包 / 修订号整体对齐（背包是服务端放好货的那份网格）
    role.bindGold = result.bindGold;
    let bagChanged = false;
    if (Array.isArray(result.bag)) {
      role.bag = result.bag as typeof role.bag;
      bagChanged = true;
    }
    // 落缓存 → 刷信息栏 → 刷背包：updateRoleUi 只刷信息栏 / 底栏 / 血条，
    // 不刷背包弹窗；少了最后这一拍，开着的背包要关掉重开才看得见抽到的东西。
    RoleCache.updateOnlineRole(role);
    updateRoleUi(role);
    if (bagChanged) RoleUIManager.refreshBag();
    // 抽完的次数就地 +count（重开弹窗 / 下次 info 才会从服务端拿权威值）
    const pool = this.poolOf(this.activePoolId);
    if (pool) pool.drawnToday += count;
    this.render();
    // 获得的物品另开独立弹窗展示；原抽奖窗保持奖池页（#1989）
    LotteryResultDialog.show(result.results);
  }

  /** 按 id 找池（找不到 = 弹窗开着时池被后台停用 / 删除，按空池处理） */
  private poolOf(poolId: string): LotteryPoolView | null {
    return this.pools.find((pool) => pool.id === poolId) ?? null;
  }

  //#endregion
}
