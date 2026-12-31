import { mountPrefab } from "../../helpers/parts/dialog-primitives";
import { Color, isValid, Label, Node } from "cc";
import StorageManager from "../../core/StorageManager";
import BaseDialog, { bindRootCloseButton } from "../shell/dialog-kit";
import MallBody from "./MallBody";
import MallCard, { MallCardData } from "../card/MallCard";
import TabView from "../base/Tab";
import { hideStaticPreview } from "../../utils/node/NodeTree";
import { formatGameAmount, getMallCategories, getMallDailyLimit, getMallLifetimeLimit, getMallPrice, getMallRequiredLevel, getMallStock, isMallGoodListed, mallGoodCategoryOf } from "../../../configs/game-config";
import { getEquipmentNameParts } from "../../../configs/equipments";
import { getSellableGoods, isMallFashion } from "../../../configs/items";
import { getText } from "../../../configs/texts";
import { Goods, isDrug, isEquipment, isGift, isLevelScroll, isMoneyItem, isReturnStone, isSkillBook } from "../../../types/good";
import type { MallLimit } from "../../utils/net/ApiModels";
import { judgeLevelOf } from "../../core/level-gate";

/**
 * 商城弹窗分页档位（尺寸 / 标题 / 底板 / 关闭键全烘在 MallDialog.prefab；卡片 / 页签几何全在各自 prefab）
 *
 * 卡片骨架见 `MallCard.prefab`，分类页签见 `lib/Tab.prefab`（TabView 组件），
 * 两态底板 / 字色 / 字号 / 摆位都由 prefab 决定，TS 不写坐标与静态样式（#2213 / #2220）。
 */
const layout = {
  card: { columns: 3 },
  pagination: { rowsPerPage: 2 },
};

/**
 * 商城陈列按**售价升序**（与管理端商品列表一致），同价按 id 升序保持稳定。
 * 用折前上架价 `getMallPrice(good, 0)` 排序：贵族折扣只影响实付，不改变陈列顺序。
 */
function sortMallGoodsByPrice(goods: Goods[]): Goods[] {
  return goods.slice().sort((a, b) => {
    const byPrice = getMallPrice(a, 0) - getMallPrice(b, 0);
    if (byPrice !== 0) return byPrice;
    const left = a.id ?? "";
    const right = b.id ?? "";
    return left < right ? -1 : left > right ? 1 : 0;
  });
}

/**
 * 商城弹窗
 *
 * 商品 = 运营在管理端**手动上架**的物品（分类 + 上架清单都在服务端，快照下发）。
 * 本类只负责陈列与交互：售价 / 扣款 / 入包都在数据层。
 *
 * - 分类：顶部页签由 `lib/Tab`（TabView）按真实分类铺，点页签切分类；
 * - 列表：当前分类内分页陈列，`MallCard.prefab` 实例池按页复用，翻页只填数据；
 * - 购买：`StorageManager.buyMallGood`，服务端校验等级 / 限购 / 库存。
 *
 * 整窗关闭只隐藏、重开只刷新数据（卡片池与事件都不重建）。
 */
export default class MallDialog extends BaseDialog {
  protected retainDialogOnClose = true;

  /** 卡片网格容器（Grid Layout 排布，运行时只 addChild） */
  private cardArea: Node | null = null;
  /** 卡片池：实例化 MallCard.prefab 一次建满，翻页 / 切分类只换数据 */
  private cards: MallCard[] = [];
  private categories: Array<{ id: string; label: string }> = [];
  private activeCategory = "";
  /** 分类页签条（lib/Tab.prefab 的 TabView 组件；按数据铺页签，重开时按签名重建） */
  private tabView: TabView | null = null;
  private tabSignature = "";
  private goods: Goods[] = [];
  private page = 0;
  private pageCount = 1;
  private pageIndicator: Node | null = null;
  private emptyTip: Node | null = null;
  private limits = new Map<string, MallLimit>();
  private refreshSeq = 0;
  private view: MallBody | null = null;

  /** 打开/关闭弹窗（本体 prefab 根即整窗：底板 / 关闭键 / Draggable 全烘在 prefab） */
  open() {
    this.openStaticRoot(() => this.build(), () => this.reopen());
  }

  /** 复用缓存弹窗：重读上架清单与限购，卡片只填数据不重建 */
  private reopen() {
    this.refreshSeq += 1;
    const signature = this.loadCatalog();
    // TabView.setup 内部按数量复用 / 重建页签；签名变化时重铺，否则只重画选中态
    if (signature !== this.tabSignature && this.tabView && isValid(this.tabView.node)) {
      this.tabSignature = signature;
      this.applyTabs();
    } else {
      this.refreshTabs();
    }
    this.page = 0;
    this.renderPage(0);
    void this.loadLimits(this.refreshSeq);
  }

  /** 重读分类与上架清单，返回页签签名（文案 / 顺序变了才需要重建页签） */
  private loadCatalog(): string {
    this.categories = getMallCategories().map((row) => ({ id: row.id, label: row.label }));
    this.activeCategory = this.categories[0]?.id ?? "";
    this.goods = sortMallGoodsByPrice(getSellableGoods().filter((good) => isMallGoodListed(good.id ?? "")));
    this.pageCount = this.pageCountOf(this.activeCategory);
    return this.categories.map((category) => `${category.id}:${category.label}`).join("|");
  }

  /** 弹窗节点已失效（场景切换）时清引用，下次打开按全量重建走 */
  protected reset() {
    this.cards = [];
    this.goods = [];
    this.categories = [];
    this.tabView = null;
    this.tabSignature = "";
    this.activeCategory = "";
    this.page = 0;
    this.pageCount = 1;
    this.cardArea = null;
    this.pageIndicator = null;
    this.emptyTip = null;
    this.limits = new Map();
    this.view = null;
  }

  /** 组装弹窗：本体 prefab（根即整窗）+ 分类页签 + 卡片池 */
  private build(): Node {
    const node = this.mountPrefab();

    // 必须先于 applyTabs：页签是按 this.categories 建的
    this.refreshSeq += 1;
    this.tabSignature = this.loadCatalog();
    this.tabView = this.view!.tabView;
    this.applyTabs();
    this.renderPage(0);
    void this.loadLimits(this.refreshSeq);
    return node;
  }

  /**
   * 实例化本体 prefab 并接管静态件引用
   *
   * 页签容器 / 卡片网格 / 空态 / 分页五件都是实体节点，这里只接线。
   * prefab 未注入或缺件直接抛错 —— 不再保留手拼兜底（两套真相）。
   */
  private mountPrefab(): Node {
    const prefab = MallBody.getPrefab();
    if (!prefab) throw new Error("MallDialog: mallDialogPrefab 未注入（Game.mallDialogPrefab）");
    const node = mountPrefab(prefab);
    const view = node.getComponent(MallBody);
    if (!view || !view.isComplete() || !view.closeButton) {
      node.destroy();
      throw new Error("MallDialog: MallBody @property 引用不全（含 DialogCloseButton 拖入）");
    }
    bindRootCloseButton(view.closeButton, node);
    this.view = view;
    // 静态样例只在卡片区 / 列表里还有；页签条由 lib/Tab 按数据铺，本身是空锚点
    hideStaticPreview(view.cardGridNode);
    hideStaticPreview(view.list);
    this.cardArea = view.cardGridNode;
    this.emptyTip = view.emptyTip ? view.emptyTip.node : null;
    this.pageIndicator = view.pageIndicator ? view.pageIndicator.node : null;
    view.firstPageButton?.onTap(() => this.renderPage(0), this);
    view.prevPageButton?.onTap(() => this.renderPage(this.page - 1), this);
    view.nextPageButton?.onTap(() => this.renderPage(this.page + 1), this);
    view.lastPageButton?.onTap(() => this.renderPage(this.pageCount - 1), this);
    return node;
  }

  /** 拉一次限购 / 库存并重绘当前页（失败时保持着配置视图，不影响陈列与购买） */
  private async loadLimits(seq = this.refreshSeq) {
    const limits = await StorageManager.loadMallLimits();
    if (seq !== this.refreshSeq || !this.dialog || !isValid(this.dialog)) return;
    this.limits = limits;
    this.renderPage(this.page);
  }

  /**
   * 卡片名称与品质行
   *
   * · 装备：三段名（前缀 + 本体 + 后缀），名称与品质行用**快照里的前缀色** —— 运营可改品质配色，
   *   这属于数据驱动的状态色，不是静态 UI 样式；
   * · 非装备：名称 / 类别行都不写颜色，直接用 prefab 烘好的字色。
   */
  private nameOf(good: Goods): { label: string; color: Color | null; extra: string; extraColor: Color | null } {
    if (!isEquipment(good)) {
      const kindKey = isSkillBook(good)
        ? "mall_good_kind_skill_book"
        : isMallFashion(good)
          ? "mall_good_kind_fashion"
          : isGift(good)
            ? "mall_good_kind_gift"
            : isMoneyItem(good)
              ? "mall_good_kind_money"
              : isDrug(good)
                ? "mall_good_kind_drug"
                : isReturnStone(good)
                  ? "mall_good_kind_return_stone"
                  : isLevelScroll(good)
                    ? "mall_good_kind_scroll"
                    : "mall_good_kind_item";
      return { label: good.label, color: null, extra: getText(kindKey), extraColor: null };
    }
    const parts = getEquipmentNameParts(good);
    return {
      label: parts.label,
      color: parts.prefix.color,
      extra: `${parts.prefix.label}${parts.suffix.label}`,
      extraColor: parts.prefix.color,
    };
  }

  /** 限购 / 库存行：配置从快照读，今天买了几个从服务端回执读 */
  private limitBitsOf(good: Goods): string {
    const id = good.id ?? "";
    const limit = this.limits.get(id);
    const dailyLimit = limit?.dailyLimit ?? getMallDailyLimit(id);
    const dailyBought = limit?.dailyBought ?? 0;
    const lifetimeLimit = limit?.lifetimeLimit ?? getMallLifetimeLimit(id);
    const lifetimeBought = limit?.lifetimeBought ?? 0;
    const stock = limit?.stock ?? getMallStock(id);
    const sold = limit?.sold ?? 0;
    const bits: string[] = [];
    if (dailyLimit > 0) bits.push(getText("mall_daily_bought", { bought: dailyBought, limit: dailyLimit }));
    if (lifetimeLimit > 0) bits.push(getText("mall_lifetime_bought", { bought: lifetimeBought, limit: lifetimeLimit }));
    if (stock >= 0) bits.push(getText("mall_stock_left", { count: Math.max(0, stock - sold) }));
    return bits.join(getText("mall_extra_sep"));
  }

  /** 当前分类的商品（没建分类 = 全空；快照没到同样空） */
  private goodsOf(categoryId: string): Goods[] {
    if (!categoryId) return [];
    return this.goods.filter((good) => mallGoodCategoryOf(good.id ?? "") === categoryId);
  }

  /** 某分类的总页数（空分类也按 1 页算，页脚显示「第 1 / 1 页」） */
  private pageCountOf(categoryId: string): number {
    return Math.max(1, Math.ceil(this.goodsOf(categoryId).length / this.pageSize()));
  }

  /** 实例化一张卡片：骨架全在 prefab，缺件 fail-fast */
  private createCard(): MallCard {
    const prefab = this.view?.cardPrefab;
    if (!prefab) throw new Error("MallDialog: cardPrefab 未绑定");
    const node = mountPrefab(prefab);
    const card = node.getComponent(MallCard);
    if (!card || !card.isComplete()) {
      node.destroy();
      throw new Error("MallDialog: MallCard @property 引用不全");
    }
    return card;
  }

  /** 一张卡的动态数据（价格 / 锁定文案都在这里算好，卡片不认识业务） */
  private cardDataOf(good: Goods, roleLevel: number): MallCardData {
    const parts = this.nameOf(good);
    const discount = StorageManager.findOnlineRole()?.nobleDiscount ?? 0;
    const payable = getMallPrice(good, discount);
    const listed = getMallPrice(good, 0);
    const priceText =
      discount > 0 && discount < 1 && payable !== listed
        ? getText("mall_price_discount", { value: formatGameAmount(payable), original: formatGameAmount(listed) })
        : getText("mall_price", { value: formatGameAmount(payable) });

    const requiredLevel = getMallRequiredLevel(good.id ?? "");
    const levelLocked = requiredLevel > roleLevel;
    const limit = this.limits.get(good.id ?? "");
    const soldOut = limit ? limit.stock >= 0 && limit.sold >= limit.stock : getMallStock(good.id ?? "") === 0;
    const dailyFull = limit ? limit.dailyLimit > 0 && limit.dailyBought >= limit.dailyLimit : false;
    const lifetimeFull = limit ? limit.lifetimeLimit > 0 && limit.lifetimeBought >= limit.lifetimeLimit : false;
    const buttonText = levelLocked
      ? getText("mall_level_lock", { level: requiredLevel })
      : soldOut
        ? getText("mall_sold_out")
        : dailyFull
          ? getText("mall_daily_full")
          : lifetimeFull
            ? getText("mall_lifetime_full")
            : getText("label_mall_buy");
    return {
      goodId: good.id ?? "",
      good,
      name: parts.label,
      nameColor: parts.color,
      kind: parts.extra,
      kindColor: parts.extraColor,
      stats: this.limitBitsOf(good),
      price: priceText,
      buttonText,
      locked: levelLocked || soldOut || dailyFull || lifetimeFull,
    };
  }

  /** 购买：回执带着买完之后的限购数，就地更新并重绘当前页 */
  private async buy(goodId: string) {
    const limits = await StorageManager.buyMallGood(goodId);
    if (!limits) return;
    this.limits.set(limits.goodId, limits);
    this.renderPage(this.page);
  }

  /** 分类页签：把真实分类交给 lib/Tab 组件铺页签（尺寸 / 两态外观全在 prefab） */
  private applyTabs() {
    const tabView = this.tabView;
    if (!tabView || !isValid(tabView.node)) return;
    if (!tabView.isComplete()) throw new Error("MallDialog: Tab.itemPrefab 未绑定（请在编辑器里绑 TabItem.prefab）");
    tabView.setup({
      keys: this.categories.map((category) => category.id),
      texts: this.categories.map((category) => category.label),
      active: this.activeCategory,
      onSelect: (key) => this.switchCategory(key),
    });
  }

  /** 切到某分类：换当前页签高亮、重算页数并回到第一页 */
  private switchCategory(categoryId: string) {
    if (this.activeCategory === categoryId) return;
    this.activeCategory = categoryId;
    this.refreshTabs();
    this.pageCount = this.pageCountOf(categoryId);
    this.renderPage(0);
  }

  /** 页签高亮：只重画选中态（TabView.paint 内部切 tone，不重建） */
  private refreshTabs() {
    if (this.tabView && isValid(this.tabView.node)) this.tabView.paint(this.activeCategory);
  }

  /** 每页件数 = 列数 × 每页行数 */
  private pageSize() {
    return layout.card.columns * layout.pagination.rowsPerPage;
  }

  /**
   * 切到某一页：页码夹进合法范围后，把池化卡片换数据 + 显隐。
   * 卡片位置由 `mall_card_grid` 的 Grid Layout 排，TS 不写坐标。
   */
  private renderPage(page: number) {
    const area = this.cardArea;
    if (!area || !isValid(area)) return;
    this.page = Math.min(Math.max(page, 0), this.pageCount - 1);
    const start = this.page * this.pageSize();
    const roleLevel = judgeLevelOf(StorageManager.findOnlineRole());
    const pageGoods = this.goodsOf(this.activeCategory).slice(start, start + this.pageSize());
    if (this.emptyTip && isValid(this.emptyTip)) this.emptyTip.active = pageGoods.length === 0;

    while (this.cards.length < this.pageSize()) {
      const card = this.createCard();
      this.cards.push(card);
      area.addChild(card.node);
    }
    this.cards.forEach((card, index) => {
      if (!isValid(card.node)) return;
      const good = pageGoods[index];
      card.node.active = Boolean(good);
      if (!good) return;
      const data = this.cardDataOf(good, roleLevel);
      card.apply(data, {
        onBuy: () => void this.buy(data.goodId),
      });
    });
    this.refreshPagination();
  }

  /** 刷新页码文字与首/末页按钮的可用状态（禁用态外观由 ToneButton 组件按 prefab 档位画） */
  private refreshPagination() {
    if (this.pageIndicator && isValid(this.pageIndicator)) {
      const label = this.pageIndicator.getComponent(Label);
      if (label) label.string = getText("mall_page_indicator", { page: this.page + 1, total: this.pageCount });
    }
    const atFirstPage = this.page <= 0;
    const atLastPage = this.page >= this.pageCount - 1;
    this.view?.firstPageButton?.setInteractable(!atFirstPage);
    this.view?.prevPageButton?.setInteractable(!atFirstPage);
    this.view?.nextPageButton?.setInteractable(!atLastPage);
    this.view?.lastPageButton?.setInteractable(!atLastPage);
  }
}
