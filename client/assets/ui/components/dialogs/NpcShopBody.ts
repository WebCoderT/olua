import { _decorator, Component, Label, Node, Prefab } from "cc";
import UiHelper from "../../helpers/UiHelper";

const { ccclass, property } = _decorator;

/**
 * NPC 商店窗本体 prefab 的运行时契约（#1820 设计稿，#1825 卡片化；#1877 迁自
 * configs/layout/dialogs/economy.ts，本文件即单一真相）
 *
 * 静态件（余额胶囊 / 滚动列表 / 空态提示）在 `ui/prefabs/dialogs/NpcShopDialog.prefab`，
 * 组件引用走本组件的 @property。
 *
 * ⚠️ 卡片不在本体里（张数随货单变），滚动框里只有**一枚** `NpcShopCardRow.prefab` 实例
 * 当编辑器样板（#1667）—— 卡槽清单由 `NpcShopDialog.setGoods` 运行时按货单填 / 隐藏。
 */
export const npcShopDialogPrefab = {
  name: "NpcShopDialog",
  nodes: {
    bindGold: "npc_shop_bind_gold",
    list: "npc_shop_list",
    content: "npc_shop_list_content",
    emptyTip: "npc_shop_empty_tip",
  },
};

/**
 * NPC 商店窗**本体**组件（#1820 设计稿）
 *
 * 本体是 `ui/prefabs/dialogs/NpcShopDialog.prefab`，由 Game 场景的
 * `Game.npcShopDialogPrefab` 静态注入。外壳由 `GameUiHelper.createDialog` 实例化
 * `DialogFrame.prefab`（prefab 里那枚真壳实例只管编辑器所见，#1717）。
 *
 * 承载壳内的固定件：绑定元宝胶囊文字、商品滚动列表（视口 + 内容容器）、空态提示、
 * 卡片行 prefab 引用（`@property({type: Prefab})`，#1655：行 prefab 的引用挂本体
 * prefab 的字段上，编辑器选中根节点就能看到并点过去）。
 *
 * 卡片行不在本体里（行数随货单变），滚动框里只有一枚 `NpcShopCardRow.prefab` 实例当
 * 编辑器样板（#1667）；运行时 `NpcShopDialog.setGoods` 先清空内容容器再按 cardRowPrefab
 * 逐枚重建。本组件自己不做任何业务 —— 数据接口全在 NpcShopDialog 上。
 */
@ccclass("NpcShopBody")
export default class NpcShopBody extends Component {
  /** 由 Game 场景在 start 时把 prefab 注入进来 */
  private static prefab: Prefab | null = null;
  public static setPrefab(prefab: Prefab | null): void {
    NpcShopBody.prefab = prefab;
  }
  public static getPrefab(): Prefab | null {
    return NpcShopBody.prefab;
  }

  /** 绑定元宝数字（购买 / 打开时由 NpcShopDialog.setBalance 刷新） */
  @property({ type: Node })
  public bindGoldNode: Node | null = null;
  /** `bindGold` 的 Label（#1676：文字是 `TextLabel.prefab` 实例，Label 现取） */
  public get bindGold(): Label | null {
    return this.bindGoldNode?.getComponent(Label) ?? null;
  }

  /** 商品滚动列表视口（`lib/ScrollArea.prefab` 实例根） */
  @property({ type: Node })
  public listNode: Node | null = null;
  /** 内容容器（行挂这里；挂在视口上不参与排布也不随内容滚动，#1593） */
  @property({ type: Node })
  public listContentNode: Node | null = null;

  /** 空态提示（货单为空 / 还没接数据源时显示；prefab 里默认隐藏） */
  @property({ type: Node })
  public emptyTipNode: Node | null = null;
  /** `emptyTip` 的 Label（#1676：文字是 `TextLabel.prefab` 实例，Label 现取） */
  public get emptyTip(): Label | null {
    return this.emptyTipNode?.getComponent(Label) ?? null;
  }

  /** 卡片行 prefab（行里烘 4 个卡槽；引用挂本体字段，编辑器里可点开，#1825 卡片化） */
  @property({ type: Prefab })
  public cardRowPrefab: Prefab | null = null;

  protected onLoad() {
    this.getComponentsInChildren(Label).forEach((label) => UiHelper.applyDefaultFont(label));
    // 空态提示默认 `active: false`（货单为空时才亮）—— 关着的节点进不了
    // `getComponentsInChildren` 的遍历，字体得单独补一次，否则它一亮起来就是系统字体
    if (this.emptyTip) UiHelper.applyDefaultFont(this.emptyTip);
  }

  /** @property 引用是否齐全（缺一个就退回空态，不许半残 prefab 打开后缺件） */
  public isComplete(): boolean {
    return [
      this.bindGold,
      this.listNode,
      this.listContentNode,
      this.emptyTip,
      this.cardRowPrefab,
    ].every((field) => !!field);
  }

  /** 契约节点名单（告警文案用，与本文件的 npcShopDialogPrefab.nodes 同源（#1877 迁入）） */
  public static get contractNames(): string {
    return Object.keys(npcShopDialogPrefab.nodes)
      .map((key) => npcShopDialogPrefab.nodes[key])
      .join(" / ");
  }
}
