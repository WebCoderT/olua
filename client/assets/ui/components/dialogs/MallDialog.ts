import { mountPrefab } from "../../helpers/parts/dialog-primitives";
import { Color, isValid, Label, Node, Size } from "cc";
import StorageManager from "../../core/StorageManager";
import BaseDialog from "./dialog-kit";
import MallBody from "./MallBody";
import MallCard, { MallCardData } from "./MallCard";
import MallTab from "./MallTab";
import { hideStaticPreview } from "../../utils/node/NodeTree";
import { bindGoodHoverDetail } from "../../helpers/parts/dialog-builder";
import { formatGameAmount, getMallCategories, getMallDailyLimit, getMallPrice, getMallRequiredLevel, getMallStock, isMallGoodListed, mallGoodCategoryOf } from "../../../configs/game-config";
import { getEquipmentNameParts } from "../../../configs/equipments";
import { getSellableGoods, isMallFashion } from "../../../configs/items";
import { getText } from "../../../configs/texts";
import { Goods, isEquipment, isSkillBook } from "../../../types/good";
import type { MallLimit } from "../../utils/net/ApiModels";
import { judgeLevelOf } from "../../core/level-gate";

/**
 * 商城弹窗布局（只留运行时还需要的壳参数与分页档位；卡片 / 页签几何全在 prefab）
 *
 * 标准弹窗框 600×480。卡片骨架见 `MallCard.prefab`，分类页签见 `MallTab.prefab`，
 * 两态底板 / 字色 / 字号 / 摆位都由 prefab 决定，TS 不写坐标与静态样式（#2213 / #2220）。
 */
const layout = {
  name: "mall_dialog",
  title: getText("mall_dialog_title"),
  size: Size.ZERO.clone().set(600, 480),
  card: { columns: 3 },
  pagination: { rowsPerPage: 2 },
};

/**
 * 商城里的时装按**实际展示价**（折前商城价）升序排列，同价按 id。
 * 装备 / 药品保持原来的分类顺序，只在时装段内部重排，避免跨品类顺序漂移。
 */
function sortFashionGoodsByPrice(goods: Goods[]): Goods[] {
  const firstFashion = goods.findIndex((good) => isMallFashion(good));
  if (firstFashion < 0) return goods;
  const before = goods.slice(0, firstFashion);
  const fashions = goods.slice(firstFashion).sort((a, b) => {
    const byPrice = getMallPrice(a, 0) - getMallPrice(b, 0);
    if (byPrice !== 0) return byPrice;
    const left = a.id ?? "";
    const right = b.id ?? "";
    return left < right ? -1 : left > right ? 1 : 0;
  });
  return before.concat(fashions);
}

/**
 * 商城弹窗
 *
 * 商品 = 运营在管理端**手动上架**的物品（分类 + 上架清单都在服务端，快照下发）。
 * 本类只负责陈列与交互：售价 / 扣款 / 入包都在数据层。
 *
 * - 分类：顶部页签由 `MallTab.prefab` 实例化，点页签切分类；
 * - 列表：当前分类内分页陈列，`MallCard.prefab` 实例池按页复用，翻页只填数据；
 * - 购买：`StorageManager.buyMallGood`，服务端校验等级 / 限购 / 库存；
 * - 绑定元宝余额：购买成功后原地刷新。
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
  /** 分类页签实例（数量随快照变化，重开时按签名重建） */
  private tabs: MallTab[] = [];
  private tabsRoot: Node | null = null;
  private tabSignature = "";
  private goods: Goods[] = [];
  private page = 0;
  private pageCount = 1;
  private pageIndicator: Node | null = null;
  private bindGoldLabel: Node | null = null;
  private emptyTip: Node | null = null;
  private detailDetach: (() => void) | null = null;
  private limits = new Map<string, MallLimit>();
  private refreshSeq = 0;
  private view: MallBody | null = null;

  /** 打开/关闭弹窗 */
  open() {
    this.openFrame(layout, (dialog) => this.build(dialog), () => this.reopen());
  }

  /** 复用缓存弹窗：重读上架清单与限购，卡片只填数据不重建 */
  private reopen() {
    this.refreshSeq += 1;
    const signature = this.loadCatalog();
    if (signature !== this.tabSignature && this.tabsRoot && isValid(this.tabsRoot)) {
      this.tabs.forEach((tab) => {
        if (!isValid(tab.node)) return;
        tab.node.removeFromParent();
        tab.node.destroy();
      });
      this.tabs = [];
      this.tabSignature = signature;
      this.buildTabs(this.tabsRoot);
    } else {
      this.refreshTabs();
    }
    this.page = 0;
    this.renderPage(0);
    this.refreshBindGold();
    void this.loadLimits(this.refreshSeq);
  }

  /** 重读分类与上架清单，返回页签签名（文案 / 顺序变了才需要重建页签） */
  private loadCatalog(): string {
    this.categories = getMallCategories().map((row) => ({ id: row.id, label: row.label }));
    this.activeCategory = this.categories[0]?.id ?? "";
    this.goods = sortFashionGoodsByPrice(getSellableGoods().filter((good) => isMallGoodListed(good.id ?? "")));
    this.pageCount = this.pageCountOf(this.activeCategory);
    return this.categories.map((category) => `${category.id}:${category.label}`).join("|");
  }

  /** 关闭弹窗：收悬停详情；节点与卡片池留给下次重开复用 */
  protected onClose() {
    this.closeDetail();
  }

  /** 弹窗节点已失效（场景切换）时清引用，下次打开按全量重建走 */
  protected reset() {
    this.closeDetail();
    this.cards = [];
    this.goods = [];
    this.categories = [];
    this.tabs = [];
    this.tabsRoot = null;
    this.tabSignature = "";
    this.activeCategory = "";
    this.page = 0;
    this.pageCount = 1;
    this.cardArea = null;
    this.pageIndicator = null;
    this.bindGoldLabel = null;
    this.emptyTip = null;
    this.limits = new Map();
    this.view = null;
  }

  /** 组装弹窗：标准框 + 本体 prefab + 分类页签 + 卡片池 */
  private build(dialog: Node) {
    dialog.getChildByName(`${layout.name}_close_button`)?.on(Node.EventType.TOUCH_END, () => this.close(), this);
    this.mountPrefab(dialog);

    // 必须先于 buildTabs：页签是按 this.categories 建的
    this.refreshSeq += 1;
    this.tabSignature = this.loadCatalog();
    this.tabsRoot = this.view!.tabsRoot;
    this.buildTabs(this.tabsRoot);
    this.renderPage(0);
    this.refreshBindGold();
    void this.loadLimits(this.refreshSeq);
  }

  /**
   * 挂本体 prefab
   *
   * 余额胶囊 / 页签容器 / 卡片网格 / 空态 / 分页五件都是实体节点，这里只接线。
   * prefab 未注入或缺件直接抛错 —— 不再保留手拼兜底（两套真相）。
   */
  private mountPrefab(dialog: Node): void {
    const prefab = MallBody.getPrefab();
    if (!prefab) throw new Error("MallDialog: mallDialogPrefab 未注入（Game.mallDialogPrefab）");
    const node = mountPrefab(prefab);
    const view = node.getComponent(MallBody);
    if (!view || !view.isComplete()) {
      node.destroy();
      throw new Error("MallDialog: MallBody @property 引用不全（cardGrid / cardPrefab / tabPrefab 必填）");
    }
    this.view = view;
    // 旧内联样例与新嵌套样例都隐藏；运行时看到的只有数据填出来的卡片 / 页签
    hideStaticPreview(view.tabsRoot);
    hideStaticPreview(view.cardGridNode);
    hideStaticPreview(view.list);
    this.cardArea = view.cardGridNode;
    this.tabsRoot = view.tabsRoot;
    this.emptyTip = view.emptyTip ? view.emptyTip.node : null;
    this.pageIndicator = view.pageIndicator ? view.pageIndicator.node : null;
    this.bindGoldLabel = view.bindGold ? view.bindGold.node : null;
    view.firstPageButton?.onTap(() => this.renderPage(0), this);
    view.prevPageButton?.onTap(() => this.renderPage(this.page - 1), this);
    view.nextPageButton?.onTap(() => this.renderPage(this.page + 1), this);
    view.lastPageButton?.onTap(() => this.renderPage(this.pageCount - 1), this);
    dialog.addChild(node);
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
          : "mall_good_kind_drug";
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
    const stock = limit?.stock ?? getMallStock(id);
    const sold = limit?.sold ?? 0;
    const bits: string[] = [];
    if (dailyLimit > 0) bits.push(getText("mall_daily_bought", { bought: dailyBought, limit: dailyLimit }));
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
    const buttonText = levelLocked
      ? getText("mall_level_lock", { level: requiredLevel })
      : soldOut
        ? getText("mall_sold_out")
        : dailyFull
          ? getText("mall_daily_full")
          : getText("label_mall_buy");
    return {
      goodId: good.id ?? "",
      icon: good.icon,
      name: parts.label,
      nameColor: parts.color,
      kind: parts.extra,
      kindColor: parts.extraColor,
      stats: this.limitBitsOf(good),
      price: priceText,
      buttonText,
      locked: levelLocked || soldOut || dailyFull,
    };
  }

  /** 购买：回执带着买完之后的限购数，就地更新并重绘当前页 */
  private async buy(goodId: string) {
    const limits = await StorageManager.buyMallGood(goodId);
    if (!limits) return;
    this.limits.set(limits.goodId, limits);
    this.refreshBindGold();
    this.renderPage(this.page);
  }

  /** 分类页签：一枚 prefab 实例化 N 份，挂到横向 Layout 容器上 */
  private buildTabs(parent: Node) {
    this.tabs = this.categories.map((category) => {
      const prefab = this.view?.tabPrefab;
      if (!prefab) throw new Error("MallDialog: tabPrefab 未绑定");
      const node = mountPrefab(prefab);
      const tab = node.getComponent(MallTab);
      if (!tab || !tab.isComplete()) {
        node.destroy();
        throw new Error("MallDialog: MallTab @property 引用不全");
      }
      parent.addChild(node);
      return tab;
    });
    this.refreshTabs();
  }

  /** 切到某分类：换当前页签高亮、重算页数并回到第一页 */
  private switchCategory(categoryId: string) {
    if (this.activeCategory === categoryId) return;
    this.activeCategory = categoryId;
    this.refreshTabs();
    this.pageCount = this.pageCountOf(categoryId);
    this.renderPage(0);
  }

  /** 页签高亮：两态底板 / 两档字色都烘在 prefab，这里只切 active */
  private refreshTabs() {
    this.tabs.forEach((tab, index) => {
      const category = this.categories[index];
      if (!category || !isValid(tab.node)) return;
      tab.apply(category.label, category.id === this.activeCategory, () => this.switchCategory(category.id));
    });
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
    this.closeDetail();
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
        onHover: () => this.openDetail(good, card.iconNode ?? card.node),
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

  /** 刷新绑定元宝余额（购买成功后调用） */
  private refreshBindGold() {
    const role = StorageManager.findOnlineRole();
    if (!this.bindGoldLabel || !isValid(this.bindGoldLabel) || !role) return;
    const label = this.bindGoldLabel.getComponent(Label);
    if (label) label.string = getText("label_bind_gold", { value: formatGameAmount(role.bindGold) });
  }

  /** 悬停详情：编排走 bindGoodHoverDetail，翻页 / 关窗时主动收 */
  private openDetail(good: Goods, anchor: Node) {
    this.closeDetail();
    this.detailDetach = bindGoodHoverDetail(anchor, good);
  }

  private closeDetail() {
    this.detailDetach?.();
    this.detailDetach = null;
  }
}
