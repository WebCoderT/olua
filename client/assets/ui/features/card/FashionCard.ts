import { _decorator, Component, Label, Node, Sprite } from "cc";
import type { Goods } from "../../../types/good";
import GoodSlotView from "../base/GoodSlotView";
import { buildEntityDetail } from "../../helpers/parts/dialog-builder";
import type { GoodDetailRowValue } from "../../../configs/good-detail-rows";
import ToneButton from "../base/ToneButton";

const { ccclass, property } = _decorator;

/** 一张时装卡的动态数据（静态外观 / 几何 / 字号 / 配色全烘在 FashionCard.prefab） */
export interface FashionCardData {
  /** 时装 id（事件回调按槽位现取，不闭包捕获旧数据） */
  id: string;
  /** 图标资源路径（随快照下发，空串表示不显示） */
  icon: string;
  /** 名称（调用方按快照拼好） */
  name: string;
  /** locked_status 常驻文字：已解锁写解锁渠道，未解锁写获取提示 */
  status: string;
  /** 穿戴按钮文字（穿戴 / 脱下 / 购买价格 …，调用方按渠道算好） */
  buttonText: string;
  /** 悬停详情的介绍（调用方按快照拼好） */
  description: string;
  /** 悬停详情的属性行（调用方按快照拼好；零值战斗属性由详情弹窗自动隐藏） */
  detailRows: GoodDetailRowValue[];
  /** 未拥有：图标与按钮置灰、按钮禁点 */
  locked: boolean;
}

/** 卡片回调（业务在 FashionDialog，卡片不认识衣柜 / 服务端） */
export interface FashionCardHandlers {
  onTap: () => void;
}

/**
 * 时装卡（`ui/features/card/FashionCard.prefab` 的组件）
 *
 * prefab 里四件静态件：Slot 图标宿主、名字 TextLabel、`locked_status` TextLabel、
 * 一枚 PrimaryButton 操作按钮；全部外观 / 几何 / 字号 / 配色由 prefab 决定。
 * `apply()` 只在 Slot 下挂 GoodSlot 填图、写名字 / 状态字 / 按钮字、切置灰与可用态，
 * 不碰几何 / 字号 / 静态配色。
 *
 * `locked_status` 一直显示（prefab 常驻 active），代码只换文字；按钮承载穿 / 脱 / 买
 * 的全部点击，卡片本身不再单独绑点击。未解锁时 GoodSlot 图标置灰、按钮禁点（灰字）。
 */
@ccclass("FashionCard")
export default class FashionCard extends Component {
  @property({ type: Node })
  public iconNode: Node | null = null;
  @property({ type: Node })
  public nameNode: Node | null = null;
  @property({ type: Node })
  public nameLockedNode: Node | null = null;
  @property({ type: Node })
  public stateNode: Node | null = null;

  public get nameLabel(): Label | null {
    return this.nameNode?.getComponent(Label) ?? null;
  }
  /** locked_status 文字：prefab 常驻 active，本类只改 string */
  public get statusLabel(): Label | null {
    return this.nameLockedNode?.getComponent(Label) ?? null;
  }
  public get button(): ToneButton | null {
    return this.stateNode?.getComponent(ToneButton) ?? null;
  }

  private iconPath = "";
  /** 悬停详情签名：图标 / 文案 / 属性行任一变化都要重绑，避免购买 / 穿脱后详情还是旧内容 */
  private detailSignature = "";
  private tapHandler: (() => void) | null = null;
  private bound = false;

  /** `@property` 是否齐全（缺一件就由调用方 fail-fast，不留手拼兜底） */
  public isComplete(): boolean {
    return !!(
      this.iconNode &&
      this.nameLabel &&
      this.statusLabel &&
      this.button
    );
  }

  /** 只写动态数据 / 切可用态 / 绑一次事件 */
  public apply(data: FashionCardData, handlers: FashionCardHandlers): void {
    this.ensureBound();
    this.tapHandler = handlers.onTap;

    // 图标与详情只在内容真的变了时才重填 GoodSlot；换状态只改灰度，不重新加载
    const signature = JSON.stringify([data.icon, data.name, data.description, data.detailRows]);
    if (this.iconPath !== data.icon || this.detailSignature !== signature) {
      this.iconPath = data.icon;
      this.detailSignature = signature;
      this.fillIcon(data, signature);
    }
    this.setIconGrayscale(data.locked);

    if (this.nameLabel) this.nameLabel.string = data.name;
    // locked_status 一直显示，只换文字（不碰 active）
    if (this.statusLabel) this.statusLabel.string = data.status;
    if (this.button) {
      this.button.setText(data.buttonText);
      this.button.setInteractable(!data.locked);
    }
  }

  /**
   * 图标槽：宿主 Slot 由 prefab 拥有，代码只在它下面挂一枚 GoodSlot 填图。
   * 悬停详情走 GoodSlot 内建链路，完整介绍 / 状态 / 售价 / 渠道 / 属性行由调用方给。
   */
  private fillIcon(data: FashionCardData, signature: string): void {
    const slot = this.iconNode;
    if (!slot) return;
    let view = slot.getComponentInChildren(GoodSlotView);
    if (!view) {
      const node = GoodSlotView.instantiate();
      slot.addChild(node);
      view = node.getComponent(GoodSlotView)!;
    }
    const detail = buildEntityDetail({ icon: data.icon }, data.name, data.description, data.detailRows);
    view.apply({
      good: data.icon ? { icon: data.icon } as Goods : null,
      detail,
      detailKey: `fashion:${data.id}:${signature}`,
    });
  }

  /** 未解锁把 GoodSlot 的 good_icon 置灰（与技能列表未学习同口径），不动宿主 Slot */
  private setIconGrayscale(on: boolean): void {
    const view = this.iconNode?.getComponentInChildren(GoodSlotView);
    if (!view) return;
    const sprite = view.getIconNode().getComponent(Sprite);
    if (sprite) sprite.grayscale = on;
  }

  /** 按钮点击只绑一次：回调存字段，整批刷新换数据时只换字段不重绑 */
  private ensureBound(): void {
    if (this.bound) return;
    this.bound = true;
    const button = this.button;
    if (button) button.onTap(() => this.tapHandler?.(), this);
  }
}
