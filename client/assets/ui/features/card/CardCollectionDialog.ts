import { Node, instantiate, isValid } from "cc";
import { mountPrefab } from "../../helpers/parts/dialog-primitives";
import { CARD_COLLECTION_PAGE_SIZE, cardCollectionEntries, cardCollectionLevels, roleCards } from "../../../configs/cardCollection";
import type { CardCollectionCategory, CardCollectionEntry } from "../../../configs/cardCollection";
import { RoleApi } from "../../utils/net/Api";
import BaseDialog, { bindRootCloseButton } from "../shell/dialog-kit";
import CardCollectionBody from "./CardCollectionBody";
import CardCollectionCard from "./CardCollectionCard";

/** 分类页签文案（键来自服务端 quality 派生：apply-snapshot 的 CARD_QUALITY_CATEGORY；默认打开第一档） */
const CATEGORY_LABELS: Record<CardCollectionCategory, string> = {
  common: "普通",
  rare: "稀有",
  legend: "传说",
  collectible: "珍藏",
  special: "特殊",
};
const CATEGORY_KEYS = Object.keys(CATEGORY_LABELS) as CardCollectionCategory[];
const DEFAULT_CATEGORY: CardCollectionCategory = CATEGORY_KEYS[0];

function active(node: Node | null, on: boolean) {
  if (node && isValid(node)) node.active = on;
}

/**
 * 卡片收集弹窗（GrowthEntries「卡片」入口）
 *
 * 根即整窗：`CardCollectionDialog.prefab` 根即底板，关闭键 / Draggable / DialogFocusRaise /
 * 分类页签 / 汇总数字 / 翻页条全烘在 prefab，所需对象全由 `CardCollectionBody.@property` 传入；
 * 8 张卡片由 `cardPrefab` 实例化后复用，翻页只填数据、不建不销毁。
 *
 * 本类只做数据逻辑：按分类过滤、分页、拉服务端持有进度、把卡片名 / 星级 / 状态 / 图片帧
 * 写进卡片组件；缺注入或 `@property` 不全直接 fail fast，不退回代码手拼 UI。
 */
export default class CardCollectionDialog extends BaseDialog {
  protected retainDialogOnClose = true;

  private view: CardCollectionBody | null = null;
  /** 从 `cardPrefab` 实例化的固定 8 张卡（首次建窗后复用） */
  private slots: Node[] = [];
  private category: CardCollectionCategory = DEFAULT_CATEGORY;
  private page = 0;

  constructor(private readonly roleId: string) {
    super();
  }

  /** 打开 / 关闭（重复点即关闭；缓存复用，重开只重拉 + 刷新） */
  open() {
    this.openStaticRoot(
      () => this.build(),
      () => {
        this.render();
        this.refreshRoleCards();
      },
    );
  }

  /** 首次建窗：挂 prefab 根作为整窗，绑关闭键 / 页签 / 翻页 / 8 张卡槽，填数据 */
  private build(): Node {
    const node = this.mountBody();
    const view = node.getComponent(CardCollectionBody);
    if (!view) throw new Error("CardCollectionDialog: CardCollectionBody 组件缺失（#1857 fail fast）");
    this.view = view;
    bindRootCloseButton(view.closeButton!, node);

    const tabView = view.tabView;
    if (!tabView) throw new Error("CardCollectionDialog: TabView 组件缺失（请确认 tabViewNode 指向 Tab.prefab 实例）");
    tabView.setup({
      keys: CATEGORY_KEYS,
      texts: CATEGORY_KEYS.map((key) => CATEGORY_LABELS[key]),
      active: DEFAULT_CATEGORY,
      onSelect: (key) => { this.category = key; this.page = 0; this.render(); },
    });
    view.prevButton?.onTap(() => this.turn(-1), this);
    view.nextButton?.onTap(() => this.turn(1), this);
    this.createSlots(view);
    this.render();
    this.refreshRoleCards();
    return node;
  }

  /**
   * 实例化本体 prefab（根即整窗）
   *
   * 只走 prefab 一条路径；未注入或 `@property` 残缺直接抛错，只列真正缺的字段。
   */
  private mountBody(): Node {
    const prefab = CardCollectionBody.getPrefab();
    if (!prefab) {
      throw new Error("CardCollectionDialog.prefab 未注入：请确认 Game 场景的 cardCollectionDialogPrefab 字段已绑定（#1857 fail fast）");
    }
    const node = mountPrefab(prefab);
    const view = node.getComponent(CardCollectionBody);
    const missing = view ? view.missingRefs() : CardCollectionBody.contractFields.slice();
    if (!view || missing.length > 0) {
      node.destroy();
      throw new Error(
        `[card-collection] CardCollectionDialog.prefab 引用不全：请把 ${missing.join(" / ")} 拖入 CardCollectionBody 的 @property`
        + "（closeButton 拖 DialogCloseButton 里的 cc.Button；cardPrefab 拖 CardCollectionCard.prefab；#1857 fail fast）",
      );
    }
    return node;
  }

  /** 从 cardPrefab 实例化固定 8 张卡片放进 content（一次建好，之后翻页只换数据） */
  private createSlots(view: CardCollectionBody) {
    if (this.slots.length > 0) return;
    if (!view.contentNode || !view.cardPrefab) return;
    for (let i = 0; i < CARD_COLLECTION_PAGE_SIZE; i++) {
      const card = instantiate(view.cardPrefab);
      const body = card.getComponent(CardCollectionCard);
      const missing = body ? body.missingRefs() : CardCollectionCard.contractFields.slice();
      if (!body || missing.length > 0) {
        card.destroy();
        throw new Error(`[card-collection] CardCollectionCard.prefab 引用不全：请补拖 ${missing.join(" / ")}`);
      }
      card.active = false;
      view.contentNode.addChild(card);
      this.slots.push(card);
    }
  }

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

  private visible(): CardCollectionEntry[] {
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
      const own = roleCards.find((row) => row.cardId === entry.id);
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

    this.slots.forEach((slot, i) => {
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
