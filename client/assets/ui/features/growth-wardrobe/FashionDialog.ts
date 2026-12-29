import { mountPrefab } from "../../helpers/parts/dialog-primitives";
import { isValid, Node, Size } from "cc";
import StorageManager from "../../core/StorageManager";
import BaseDialog from "../shell/dialog-kit";
import FashionBody from "./FashionBody";
import FashionCard, { FashionCardData } from "../card/FashionCard";
import { hideStaticPreview } from "../../utils/node/NodeTree";
import { T } from "../../../configs/tokens";
import { FashionDataEntry, formatGameAmount } from "../../../configs/game-config";

/**
 * 弹窗布局（只留运行时还需要的壳参数与业务文案；卡片 / 网格几何全在 prefab）
 *
 * 标准弹窗框 600×460。卡片骨架见 `FashionCard.prefab`，网格布局烘在
 * `FashionDialog.prefab` 的 `fashion_list_content`，TS 不写坐标与静态样式（#2222）。
 */
const layout = {
  name: "fashion_dialog",
  title: "时装",
  size: Size.ZERO.clone().set(600, 460),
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

  /** 打开/关闭弹窗 */
  open() {
    this.openFrame(layout, (dialog) => this.build(dialog));
  }

  private build(dialog: Node) {
    this.mountPrefab(dialog);
    this.refresh();
  }

  /**
   * 挂本体 prefab
   *
   * 当前穿戴行 / 卡片网格 / 卡片 prefab 都是实体节点与资源引用，这里只接线。
   * prefab 未注入或缺件直接抛错 —— 不再保留手拼兜底（两套真相）。
   */
  private mountPrefab(dialog: Node): void {
    const prefab = FashionBody.getPrefab();
    if (!prefab) throw new Error("FashionDialog: fashionDialogPrefab 未注入（Game.fashionDialogPrefab）");
    const node = mountPrefab(prefab);
    const view = node.getComponent(FashionBody);
    if (!view || !view.isComplete()) {
      node.destroy();
      throw new Error("FashionDialog: FashionBody @property 引用不全（cardGridNode / cardPrefab 必填）");
    }
    this.view = view;
    // 编辑器里的嵌套样例只在编辑器可见，运行时隐藏，避免与真实卡片叠两份
    hideStaticPreview(view.cardGridNode);
    this.cardGrid = view.cardGridNode;
    dialog.addChild(node);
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
    return {
      id: fashion.id,
      icon: fashion.icon,
      name: fashion.label,
      status,
      buttonText,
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
