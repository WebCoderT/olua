import { mountPrefab } from "../../helpers/parts/dialog-primitives";
import { Node, isValid } from "cc";
import { CARD_COLLECTION_PAGE_SIZE, cardCollectionEntries, cardCollectionLevels, roleCards } from "../../../configs/cardCollection";
import type { CardCollectionCategory, CardCollectionEntry } from "../../../configs/cardCollection";
import LayerManager from "../../core/LayerManager";
import { RoleApi } from "../../utils/net/Api";
import { blockClickThrough } from "../../utils/input/UiHit";
import { createStaticDialogHost, mountShellBody } from "./dialog-kit";
import CardCollectionBody from "./CardCollectionBody";
import CardCollectionCard from "./CardCollectionCard";

const DIALOG_NAME = "card_collection_dialog";
const DEFAULT_CATEGORY: CardCollectionCategory = "all";

/** 分类页签文案（键来自服务端 quality 派生：apply-snapshot 的 CARD_QUALITY_CATEGORY + all） */
const CATEGORY_LABELS: Record<CardCollectionCategory, string> = {
  all: "全部",
  common: "普通",
  rare: "稀有",
  legend: "传说",
  collectible: "珍藏",
  special: "特殊",
};
const CATEGORY_KEYS = Object.keys(CATEGORY_LABELS) as CardCollectionCategory[];

function active(node: Node | null, on: boolean) {
  if (node && isValid(node)) node.active = on;
}

/**
 * 卡片收集弹窗（ GrowthEntries「卡片」入口）
 *
 * 版式 / 页签 / 10 张卡槽 / 翻页条全在 prefab。这里只做数据逻辑：按分类过滤、分页、
 * 把卡片名 / 星级 / 状态 / 图片帧写进 prefab 已有节点，切三态 `active`。
 */
export default class CardCollectionDialog {
  private dialog: Node | null = null;
  private view: CardCollectionBody | null = null;
  private category: string = DEFAULT_CATEGORY;
  private page = 0;

  constructor(private readonly roleId: string) {}

  /** 玩家持有数量由服务端按统一门槛现算；每次打开都重拉，运营改门槛后立即可见 */
  private refreshRoleCards() {
    RoleApi.cardList(this.roleId)
      .then((rows) => {
        roleCards.splice(0, roleCards.length, ...rows.map((row) => ({
          cardId: row.cardId,
          count: row.count,
          star: row.star,
          nextStar: row.nextStar,
          nextRequired: row.nextRequired,
        })));
        this.render();
      })
      .catch((error: unknown) => console.error("[card-collection] 拉卡片进度失败", error));
  }

  open() {
    if (this.isOpen()) { this.close(); return; }
    if (this.dialog && isValid(this.dialog)) {
      this.dialog.active = true;
      LayerManager.addDialogToUILayer(this.dialog);
      this.render();
      this.refreshRoleCards();
      return;
    }
    const prefab = CardCollectionBody.getPrefab();
    if (!prefab) throw new Error("CardCollectionDialog: CardCollectionDialog.prefab is not injected");
    const host = createStaticDialogHost(DIALOG_NAME);
    blockClickThrough(host);
    LayerManager.addDialogToUILayer(host);
    const node = mountPrefab(prefab);
    const view = node.getComponent(CardCollectionBody);
    if (!view || !view.isComplete()) {
      node.destroy();
      host.destroy();
      throw new Error("CardCollectionDialog: prefab @property refs incomplete");
    }
    this.dialog = host;
    this.view = view;
    host.addChild(node);
    blockClickThrough(node);
    mountShellBody(node, host);

    const tabView = view.tabView;
    if (!tabView || !tabView.isComplete()) throw new Error("CardCollectionDialog: Tab.itemPrefab 未绑定（请在编辑器里绑 TabItem.prefab）");
    tabView.setup({
      keys: CATEGORY_KEYS,
      texts: CATEGORY_KEYS.map((key) => CATEGORY_LABELS[key]),
      active: DEFAULT_CATEGORY,
      onSelect: (key) => { this.category = key; this.page = 0; this.render(); },
    });
    view.prevButton?.onTap(() => this.turn(-1), this);
    view.nextButton?.onTap(() => this.turn(1), this);
    this.render();
    this.refreshRoleCards();
  }

  close() {
    if (this.dialog && isValid(this.dialog)) this.dialog.active = false;
  }

  isOpen(): boolean {
    return !!this.dialog && isValid(this.dialog) && this.dialog.active;
  }

  private visible(): CardCollectionEntry[] {
    if (this.category === DEFAULT_CATEGORY) return cardCollectionEntries;
    return cardCollectionEntries.filter((entry) => entry.category === this.category);
  }

  private turn(delta: number) {
    const pages = Math.max(1, Math.ceil(this.visible().length / CARD_COLLECTION_PAGE_SIZE));
    this.page = Math.min(pages - 1, Math.max(0, this.page + delta));
    this.render();
  }

  private render() {
    const view = this.view;
    if (!view) return;
    const all = this.visible().map((entry): CardCollectionEntry => {
      const own = roleCards.find((row) => row.cardId === `card_${entry.id}`);
      const count = own?.count ?? 0;
      const nextRequired = own
        ? (own.nextRequired || count)
        : (cardCollectionLevels[0]?.requiredCount ?? 1);
      return {
        ...entry,
        level: own?.star ?? 0,
        upgradeCurrent: count,
        upgradeNeed: nextRequired,
      };
    });
    const pages = Math.max(1, Math.ceil(all.length / CARD_COLLECTION_PAGE_SIZE));
    this.page = Math.min(pages - 1, Math.max(0, this.page));
    const rows = all.slice(this.page * CARD_COLLECTION_PAGE_SIZE, (this.page + 1) * CARD_COLLECTION_PAGE_SIZE);

    view.tabView?.paint(this.category);
    if (view.summaryCollected) view.summaryCollected.string = String(roleCards.filter((row) => row.count > 0).length);
    if (view.summaryTotal) view.summaryTotal.string = String(cardCollectionEntries.length);
    if (view.pageCurrent) view.pageCurrent.string = String(this.page + 1);
    if (view.pageTotal) view.pageTotal.string = String(pages);

    view.slots.forEach((slot, i) => {
      const data = rows[i];
      active(slot, !!data);
      if (!data) return;
      const card = slot.getComponent(CardCollectionCard);
      if (!card || !card.isComplete()) {
        throw new Error("CardCollectionDialog: card prefab @property refs incomplete");
      }
      card.apply(data);
    });
  }
}
