import { mountPrefab } from "../../helpers/parts/dialog-primitives";
import { isValid, Node } from "cc";
import StorageManager from "../../core/StorageManager";
import BaseDialog, { bindRootCloseButton } from "../shell/dialog-kit";
import FashionBody from "./FashionBody";
import FashionCard, { FashionCardData } from "../card/FashionCard";
import { hideStaticPreview } from "../../utils/node/NodeTree";
import { T } from "../../../configs/tokens";
import { FashionDataEntry, formatGameAmount, getFashion } from "../../../configs/game-config";
import { formatAttributeValue } from "../../helpers/parts/item-parts";
import type { GoodDetailRowValue } from "../../../configs/good-detail-rows";
import { refreshInAlign } from "../../utils/net/ConfigLoader";

/**
 * 弹窗业务文案（整窗尺寸 / 标题 / 底板 / 关闭键全烘在 `FashionDialog.prefab`）
 *
 * 卡片骨架见 `FashionCard.prefab`，网格布局烘在 `fashion_list_content`，TS 不写坐标与静态样式（#2222）。
 */
const layout = {
  /** `locked_status` 常驻文字：只看解锁与否，解锁写渠道、未解锁写提示 */
  statusText: {
    unlocked: "已解锁",
    locked: "未解锁",
  },
  /** 按钮文字：穿戴 / 脱下 / 购买价（未拥有的按渠道分流，#596）；按钮承载全部点击 */
  buttonText: {
    unwear: "脱下",
    wear: "穿戴",
    /** 未拥有但可购买（upgrade 渠道且 sellPrice > 0），{price} = 售价 */
    buyable: "{price} 绑定元宝",
    /** 未开放渠道（grant / unavailable / 0 价 upgrade）：按钮禁点、图标置灰 */
    locked: "未解锁",
  },
  /** 顶部提示文案（{label} 替换为时装名） */
  currentText: { worn: "当前穿戴：{label}", none: "当前没有穿时装" },
  /** 获得渠道中文名（与管理端 FASHION_CHANNEL_LABELS 同口径） */
  channelText: {
    upgrade: "商城购买",
    grant: "系统赠送",
    unavailable: "无法获取",
  },
  /** 历史配色快照登记：lockedTint 已烘进 FashionCard.prefab 的锁定态图标 / 名称，运行时不写色 */
  lockedTint: T.text[4]};

/**
 * 时装弹窗（#377 陈列与穿脱；#596 拥有清单与购买）
 *
 * 与「换装备」最大的区别：**只换外观，不换数值** —— 属性、血量、战斗力都由装备决定，
 * 穿脱时装不重算任何数值。
 *
 * - 列表：`FashionCard.prefab` 实例池按快照铺进 Grid Layout 容器，整批刷新只换数据 / 显隐；
 * - 拥有的时装：点卡片穿上 / 脱下（点已穿戴的那张 = 脱下）；
 * - 未拥有的时装按获取渠道分流（acquireChannel，#596）：upgrade 且有售价 → 显示价格并购买，
 *   其余 → 置灰「未开放」；
 * - 顶部一行显示当前穿戴；外观会在关弹窗前就生效（地图上的主角与内观同步刷新）。
 */
export default class FashionDialog extends BaseDialog {
  /** 卡片网格容器（Grid Layout 排布，运行时只 addChild） */
  private cardGrid: Node | null = null;
  /** 卡片池：实例化 FashionCard.prefab 一次建满，整批刷新只换数据 */
  private cards: FashionCard[] = [];
  /** 本体组件（prefab 未注入 / 缺件直接抛错，不留手拼路径） */
  private view: FashionBody | null = null;

  /** 打开/关闭弹窗（本体即整窗：打开时建窗，重开时只刷新数据） */
  open() {
    this.openStaticRoot(() => this.build(), () => this.refresh());
  }

  /** 首次建窗：挂 prefab + 绑关闭键 + 填数据，整窗形态返回本体根 */
  private build(): Node {
    const view = this.mountBody();
    this.refresh();
    // 内观对齐「开弹窗就再拉一次」（与 RoleInfoDialog 同口径）：管理端保存后不用重进图就能看到
    void refreshInAlign().then(() => {
      if (isValid(view.node) && isValid(this.cardGrid)) this.refresh();
    });
    return view.node;
  }

  /**
   * 挂本体 prefab 并接管整窗关闭键
   *
   * 当前穿戴行 / 内观预览 / 卡片网格 / 卡片 prefab 都是实体节点与资源引用，这里只接线。
   * prefab 未注入或缺件直接抛错 —— 不再保留手拼兜底（两套真相）。
   */
  private mountBody(): FashionBody {
    const prefab = FashionBody.getPrefab();
    if (!prefab) throw new Error("FashionDialog: fashionDialogPrefab 未注入（Game.fashionDialogPrefab）");
    const node = mountPrefab(prefab);
    const view = node.getComponent(FashionBody);
    if (!view || !view.isComplete() || !view.closeButton) {
      node.destroy();
      throw new Error("FashionDialog: FashionBody @property 引用不全（closeButtonNode / currentLabelNode / clothShowNode / scroll / content / cardGridNode / cardPrefab 必填）");
    }
    bindRootCloseButton(view.closeButton, node);
    this.view = view;
    // 编辑器里的嵌套样例只在编辑器可见，运行时隐藏，避免与真实卡片叠两份
    hideStaticPreview(view.cardGridNode);
    this.cardGrid = view.cardGridNode;
    return view;
  }

  /** 实例化一张卡片：骨架全在 prefab，缺件 fail-fast */
  private createCard(): FashionCard {
    const prefab = this.view?.cardPrefab;
    if (!prefab) throw new Error("FashionDialog: cardPrefab 未绑定");
    const node = mountPrefab(prefab);
    const card = node.getComponent(FashionCard);
    if (!card || !card.isComplete()) {
      node.destroy();
      throw new Error("FashionDialog: FashionCard @property 引用不全");
    }
    return card;
  }

  /**
   * 整体刷新（穿/脱/购买之后调用）：当前穿戴提示 + 卡片状态全部重算
   *
   * 卡片位置由 `fashion_list_content` 的 Grid Layout 排，TS 不写坐标。
   */
  private refresh() {
    const role = StorageManager.findOnlineRole();
    const grid = this.cardGrid;
    if (!role || !grid || !isValid(grid)) return;
    const wardrobe = StorageManager.getFashionWardrobe();
    const worn = StorageManager.getWornFashion();
    const currentText = worn ? layout.currentText.worn : layout.currentText.none;
    this.view?.setCurrent(currentText.replace("{label}", worn?.label ?? ""));
    // 左侧穿戴预览跟随当前穿戴时装的内观图与对齐几何（没穿 / 无内观资源则隐藏）
    const wornEntry = worn ? getFashion(worn.id) : null;
    this.view?.setClothPreview(wornEntry?.in || null, wornEntry);

    while (this.cards.length < wardrobe.length) {
      const card = this.createCard();
      this.cards.push(card);
      grid.addChild(card.node);
    }
    this.cards.forEach((card, index) => {
      if (!isValid(card.node)) return;
      const fashion = wardrobe[index];
      card.node.active = Boolean(fashion);
      if (!fashion) return;
      const data = this.cardDataOf(fashion, worn?.id ?? null);
      card.apply(data, { onTap: () => this.tap(fashion) });
    });
  }

  /** 一张卡的动态数据（状态字 / 按钮文字在这里算好，卡片不认识业务） */
  private cardDataOf(fashion: FashionDataEntry, wornId: string | null): FashionCardData {
    const owned = StorageManager.ownsFashion(fashion.id);
    const equipped = fashion.id === wornId;
    const buyable = !owned && fashion.acquireChannel === "upgrade" && (fashion.sellPrice ?? 0) > 0;
    // 状态字只看解锁与否；解锁的写渠道来源，未解锁的写「未解锁」
    const unlocked = owned || equipped;
    const status = unlocked
      ? `${layout.statusText.unlocked}`
      : layout.statusText.locked;
    // 按钮：穿 / 脱 / 购买价 / 未解锁；未解锁（拿不到）时禁点 + 图标置灰
    let buttonText: string;
    if (equipped) buttonText = layout.buttonText.unwear;
    else if (owned) buttonText = layout.buttonText.wear;
    else if (buyable) buttonText = layout.buttonText.buyable.replace("{price}", formatGameAmount(fashion.sellPrice ?? 0));
    else buttonText = layout.buttonText.locked;
    // 悬停详情的具体信息全来自服务端快照（与装备详情弹窗同一套行口径）
    const attrs = fashion.attributes;
    const rows: GoodDetailRowValue[] = [
      { key: "bound", value: status },
    ];
    if ((fashion.sellPrice ?? 0) > 0) {
      rows.push({ key: "sellPrice", value: `${formatGameAmount(fashion.sellPrice ?? 0)} 绑定元宝` });
    }
    rows.push({ key: "source", value: layout.channelText[fashion.acquireChannel] ?? fashion.acquireChannel });
    rows.push({ key: "physicalAttack", value: formatAttributeValue(attrs?.physicalAttack ?? [0, 0]) });
    rows.push({ key: "magicAttack", value: formatAttributeValue(attrs?.magicAttack ?? [0, 0]) });
    rows.push({ key: "taoistAttack", value: formatAttributeValue(attrs?.taoistAttack ?? [0, 0]) });
    rows.push({ key: "maxHp", value: String(attrs?.maxHp ?? 0) });
    rows.push({ key: "physicalDefense", value: formatAttributeValue(attrs?.physicalDefense ?? [0, 0]) });
    rows.push({ key: "magicDefense", value: formatAttributeValue(attrs?.magicDefense ?? [0, 0]) });
    rows.push({ key: "taoistDefense", value: formatAttributeValue(attrs?.taoistDefense ?? [0, 0]) });
    rows.push({ key: "hpRecover", value: String(attrs?.hpRecover ?? 0) });
    return {
      id: fashion.id,
      icon: fashion.icon,
      name: fashion.label,
      status,
      buttonText,
      description: fashion.description ?? "",
      detailRows: rows,
      locked: !owned && !equipped && !buyable,
    };
  }

  /** 点卡片：已穿戴 → 脱下；已拥有 → 穿上；可购买 → 购买（成功后整批刷新） */
  private tap(fashion: FashionDataEntry) {
    const owned = StorageManager.ownsFashion(fashion.id);
    const equipped = fashion.id === StorageManager.getWornFashion()?.id;
    const buyable = !owned && fashion.acquireChannel === "upgrade" && (fashion.sellPrice ?? 0) > 0;
    if (equipped) {
      void StorageManager.unwearFashion().then((ok) => ok && this.refresh());
    } else if (owned) {
      void StorageManager.wearFashion(fashion.id).then((ok) => ok && this.refresh());
    } else if (buyable) {
      void StorageManager.buyFashion(fashion.id).then((ok) => ok && this.refresh());
    }
  }

  /** 关闭后释放引用（销毁与清弹窗引用在 BaseDialog.close） */
  protected reset() {
    this.cards = [];
    this.cardGrid = null;
    this.view = null;
  }
}
