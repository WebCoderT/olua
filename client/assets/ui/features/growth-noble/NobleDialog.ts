import { mountPrefab } from "../../helpers/parts/dialog-primitives";
import { isValid, Node } from "cc";
import GoodSlotView, { type GoodSlotIconRef } from "../base/GoodSlotView";
import { buildEntityDetail } from "../../helpers/parts/dialog-builder";
import type { Goods } from "../../../types/good";
import LayerManager from "../../core/LayerManager";
import RoleUIManager from "../../core/RoleUIManager";
import StorageManager from "../../core/StorageManager";
import HoverTipManager from "../../core/HoverTipManager";
import { nobleProgress, nobleTiers, statuses } from "../../../configs/game-config";
import type { NobleTierConfig } from "../../../types/noble";
import { nobleDiscountLabel } from "../../../types/noble";
import type { StatusId } from "../../../types/status";
import { getText } from "../../../configs/texts";
import { blockClickThrough } from "../../utils/input/UiHit";
import SoundManager from "../../core/SoundManager";
import { bindRootCloseButton, mountDialogRoot } from "../shell/dialog-kit";
import NobleBody from "./NobleBody";
import Card from "../card/Card";

/**
 * 贵族等级弹窗（#1951 设计稿 34）
 *
 * 纯展示三栏窗：左列全部档位（门槛 + 选中态），中栏档名 + 描述 + 充值进度，
 * 右栏四项特权（商城折扣 / 专属状态 / 专属称号 / 专属特效）+ 门槛 / 累计 kv，
 * 底部「前往商城」。额度 0（没到最低档）走空态文案。
 *
 * 数据来源分两层，别混：
 * - 档位 / 门槛 / 描述 / 折扣 / 称号卡 / 特效卡 = 快照 `nobleTiers`（运营在管理端配）；
 * - 当前档 / 进度 / 累计额度 = `nobleProgress(role.rechargeTotal)`（现算纯函数，服务端权威）；
 * - 「专属状态」卡从 `statusIds` 关联真实 `statuses` 快照取数（客户端零判定）。
 *
 * 静态件全在 `NobleDialog.prefab`（#1810 prefab-only）：左列档位卡 / 中栏文字 / 右栏 kv / 三项特权槽。
 * 左列卡用 Card.prefab 实例化；三项特权槽由 prefab 烘 Slot，运行时下挂 GoodSlot 只填图标，
 * 没有数据时整行（Slot + 左侧标签）隐藏，不留占位。
 * 缺 prefab 注入 / 引用不全时只告警不出窗（无手拼兜底，免得露空壳）。
 */
export default class NobleDialog {
  /** 当前预览的档位 id（点左列切换；缺省 = 玩家当前档，没档 = 第一档） */
  private selectedId: string | null = null;
  /** 左侧档位卡池（Card.prefab 运行时实例化；每次开窗新建，关窗随实例回收） */
  private cards: Array<{ node: Node; tier: NobleTierConfig; index: number; card: Card }> = [];
  private view: NobleBody | null = null;
  /** 当前打开的弹窗节点（订阅退订与重复打开收尾都认它） */
  private dialogNode: Node | null = null;
  /** 角色数据订阅的退订函数（弹窗打开期间有效，#1972） */
  private unobserve: (() => void) | null = null;
  /** 与 BottomBar 的商城入口共用同一条路（入口接线时注入） */
  private onGoMall: (() => void) | null = null;

  public setGoMallHandler(handler: () => void): void {
    this.onGoMall = handler;
  }

  /** 打开弹窗（本体根即整窗：底板 / 关闭键 / Draggable / DialogFocusRaise 全烘在 prefab） */
  open() {
    if (this.dialogNode && isValid(this.dialogNode)) {
      if (this.dialogNode.active) {
        this.close();
      } else {
        this.dialogNode.active = true;
        LayerManager.addDialogToUILayer(this.dialogNode);
        this.observeRole(this.dialogNode);
        this.refresh();
      }
      return;
    }
    const node = this.mountPrefab();
    if (!node || !this.view) return;
    this.dialogNode = node;
    mountDialogRoot(node, () => this.close());
    const closeButton = this.view.closeButton;
    if (!closeButton) {
      node.destroy();
      this.dialogNode = null;
      this.view = null;
      throw new Error("[noble] NobleDialog.prefab 缺 closeButtonNode（fail fast）");
    }
    bindRootCloseButton(closeButton, node);
    this.observeRole(node);
    const progress = nobleProgress(StorageManager.findOnlineRole()?.rechargeTotal ?? 0);
    // 缺省选中：玩家当前档，没档则第一档，仍没有就 null
    this.selectedId = progress.current?.id ?? nobleTiers[0]?.id ?? null;
    this.buildCardPool();
    this.view.mallButton?.onTap(() => this.onGoMall?.(), this);
    this.refresh();
  }

  /** 实时刷新（#1972）：红包使用后 updateRoleData 是单一汇合点，回调按弹窗实例隔离 */
  private observeRole(dialog: Node) {
    this.unobserve?.();
    this.unobserve = null;
    const unobserve = RoleUIManager.onRoleDataChange(() => {
      if (!isValid(dialog)) {
        unobserve();
        return;
      }
      this.refresh();
    });
    this.unobserve = unobserve;
    dialog.once(Node.EventType.NODE_DESTROYED, () => {
      if (this.unobserve === unobserve) this.unobserve = null;
      if (this.dialogNode === dialog) {
        this.dialogNode = null;
        this.view = null;
        this.cards = [];
      }
    });
  }

  /** 关弹窗时收悬停提示与订阅（整窗只隐藏，重开复用） */
  close() {
    HoverTipManager.hide();
    this.unobserve?.();
    this.unobserve = null;
    if (this.dialogNode && isValid(this.dialogNode)) {
      this.dialogNode.active = false;
    }
  }

  private mountPrefab(): Node | null {
    const prefab = NobleBody.getPrefab();
    if (!prefab) {
      console.warn("NobleDialog: nobleDialogPrefab 未注入（Game.nobleDialogPrefab），本次不出窗");
      return null;
    }
    const node = mountPrefab(prefab);
    const view = node.getComponent(NobleBody);
    if (!view || !view.isComplete()) {
      console.warn("NobleDialog: prefab @property 引用不全，本次不出窗");
      node.destroy();
      return null;
    }
    this.view = view;
    return node;
  }

  /** 整体刷新：左列表 / 中栏 / 右栏 / 空态全部更新（实时订阅也走这里，弹窗已关则跳过） */
  private refresh() {
    const view = this.view;
    if (!view || !isValid(this.dialogNode)) return;
    const value = StorageManager.findOnlineRole()?.rechargeTotal ?? 0;
    const progress = nobleProgress(value);
    const selected = nobleTiers.find((t) => t.id === this.selectedId) ?? null;
    this.renderList();
    this.renderCenter(view, selected, progress.ratio);
    this.renderPrivileges(view, selected, value);
  }

  /** 用 Card.prefab 建左侧档位卡池（prefab 只留 content 容器，卡片运行时实例化） */
  private buildCardPool() {
    const content = this.view?.content;
    if (!content) {
      throw new Error("[noble] NobleDialog.prefab 引用不全：content 未绑定");
    }
    const prefab = Card.getPrefab();
    if (!prefab) {
      throw new Error("[noble] Card.prefab 未注入：Game.scene 的 cardPrefab 未绑定（fail fast）");
    }
    // 每次 open 都是新实例；仍清一次，避免异常重入叠卡。
    for (const child of content.children.slice()) {
      child.removeFromParent();
      child.destroy();
    }
    this.cards = nobleTiers.map((tier, index) => {
      const node = mountPrefab(prefab);
      const card = node.getComponent(Card);
      if (!card) {
        node.destroy();
        throw new Error("[noble] Card.prefab 缺 Card 组件");
      }
      node.name = `noble_tier_${tier.id}`;
      node.on(Node.EventType.TOUCH_END, () => {
        if (this.selectedId === tier.id) return;
        this.selectedId = tier.id;
        this.refresh();
      }, this);
      SoundManager.bindClick(node);
      blockClickThrough(node);
      content.addChild(node);
      return { node, tier, index, card };
    });
  }

  /** 只改 Card 实例的数据与选中态；底板 / 文案槽位都在 Card.prefab */
  private renderList() {
    const value = StorageManager.findOnlineRole()?.rechargeTotal ?? 0;
    for (const { tier, index, card } of this.cards) {
      // 卡片序号（Card 组件只认数字步数）：称号 / 档位 id 是 UUID 之后不能再直接用 id
      card.applyData(
        index + 1,
        tier.label,
        getText("noble_dialog_threshold", { value: tier.threshold }),
        value >= tier.threshold,
        tier.id === this.selectedId,
      );
    }
  }

  /** 中栏：档名 + 描述 + 进度条 + 进度文案（文字与进度条都是 prefab 静态节点） */
  private renderCenter(view: NobleBody, tier: NobleTierConfig | null, ratio: number) {
    if (view.nameLabel) view.nameLabel.string = tier ? tier.label : getText("noble_dialog_empty_name");
    if (view.descLabel) {
      // 描述直接取后台档位配置，不再用 label / threshold 拼固定模板；
      // 没选中档位时仍走空态文案（此时没有后台档位描述可取）。
      view.descLabel.string = tier
        ? tier.description
        : getText("noble_dialog_desc_empty", { threshold: nobleTiers[0]?.threshold ?? 0 });
    }
    if (view.progressLabel) view.progressLabel.string = this.progressText();
    view.progressView?.setProgress(ratio);
  }

  /** 进度文案（复用 nobleProgress 的口径） */
  private progressText(): string {
    const value = StorageManager.findOnlineRole()?.rechargeTotal ?? 0;
    const progress = nobleProgress(value);
    if (progress.next) {
      return getText("noble_progress", { value: progress.value, remain: progress.remain, label: progress.next.label });
    }
    if (progress.current) return getText("noble_progress_max", { value: progress.value });
    return getText("noble_progress_none", { value: progress.value });
  }

  /** 右栏四项特权 + 门槛/累计 kv（三项特权槽按节点名取，Slot 下挂 GoodSlot 填静态图或动态帧） */
  private renderPrivileges(view: NobleBody, tier: NobleTierConfig | null, value: number) {
    // 折扣展示由数字现算（#1957：数字唯一真相在库，「9 折」不再是第二份文案）
    if (view.discountLabel) {
      view.discountLabel.string = nobleDiscountLabel(tier?.discount ?? 0) || getText("noble_dialog_no_discount");
    }
    // 状态取该档第一个挂的真实 status（静态单图）；称号 / 特效只把「实体类型 + id + 图源」
    // 交给 GoodSlot，由它在快照 iconDisplay 里查动态/静态、偏移、缩放、帧率、动作分组。
    const statusId = tier?.statusIds?.[0] as StatusId | undefined;
    const status = statusId ? statuses.get(statusId) : undefined;
    this.fillPrivilegeRow(view, "row-001", {
      staticIcon: status?.icon ?? "",
      detail: status ? { title: status.label, description: status.description ?? "", rows: [] } : undefined,
      detailKey: status ? `status:${statusId}` : undefined,
    });
    this.fillPrivilegeRow(view, "row-002", {
      iconRef: tier?.title
        ? { kind: "title", refId: tier.title.id, src: tier.title.animation }
        : undefined,
      detail: tier?.title ? { title: tier.title.label, description: tier.title.description ?? "", rows: [] } : undefined,
      detailKey: tier?.title ? `title:${tier.title.id}` : undefined,
    });
    this.fillPrivilegeRow(view, "row-003", {
      iconRef: tier?.effect
        ? { kind: "effect", refId: tier.effect.id, src: tier.effect.resource }
        : undefined,
      detail: tier?.effect ? { title: tier.effect.name, description: "", rows: [] } : undefined,
      detailKey: tier?.effect ? `effect:${tier.effect.id}` : undefined,
    });
    if (view.thresholdLabel) {
      view.thresholdLabel.string = `${tier ? tier.threshold : nobleTiers[0]?.threshold ?? 0} 元`;
    }
    if (view.rechargeLabel) view.rechargeLabel.string = `${value} 元`;
  }

  /**
   * 一项特权行：row-00N 是 prefab 烘的整行（label + value/Slot.prefab）。
   * 称号 / 特效只给 GoodSlot 实体类型 + id + 图源，展示口径由它读快照配置；
   * 没有资源就把整行（连左侧文字）隐藏，不留占位；GoodSlot 复用不重复实例化。
   * 特权不是物品，名称 / 描述作为自定义详情传给 GoodSlot 内建悬停链路。
   */
  private fillPrivilegeRow(
    view: NobleBody,
    rowName: string,
    source: {
      staticIcon?: string;
      iconRef?: GoodSlotIconRef;
      detail?: { title: string; description: string; rows: import("../../../configs/good-detail-rows").GoodDetailRowValue[] };
      detailKey?: string;
    },
  ): void {
    const right = view.node.getChildByName("noble_content");
    const row = right?.getChildByName(rowName);
    const hasContent = !!source.iconRef?.src || !!source.staticIcon;
    if (!hasContent) {
      if (row) row.active = false;
      return;
    }
    if (!row) {
      throw new Error(`[noble] NobleDialog.prefab 缺特权行 ${rowName}`);
    }
    row.active = true;
    const slot = row.getChildByName("value");
    if (!slot) {
      throw new Error(`[noble] NobleDialog.prefab 特权行 ${rowName} 缺 value(Slot)`);
    }
    let goodSlot = slot.getComponentInChildren(GoodSlotView);
    if (!goodSlot) {
      const node = GoodSlotView.instantiate();
      slot.addChild(node);
      goodSlot = node.getComponent(GoodSlotView)!;
    }
    const icon = source.iconRef?.src ?? source.staticIcon ?? "";
    goodSlot.apply({
      good: { icon } as Goods,
      iconRef: source.iconRef,
      ...(source.detail ? { detail: buildEntityDetail({ icon }, source.detail.title, source.detail.description, source.detail.rows, source.iconRef) } : {}),
      detailKey: source.detailKey,
    });
  }
}
