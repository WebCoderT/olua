import { instantiate, isValid, Label, Node, ScrollView, Size, Vec2 } from "cc";
import StorageManager from "../../core/StorageManager";
import GameUiHelper from "../../helpers/GameUiHelper";
import UiHelper from "../../helpers/UiHelper";
import RoleUIManager from "../../core/RoleUIManager";
import WarehouseGridView from "../panel/WarehouseGridView";
import BaseDialog from "./dialog-kit";
import WarehouseBody from "./WarehouseBody";
import { buttonTone, uiSize, warehouseDialogLayout, warehouseGridLayout } from "../../../configs/hudLayout";
import { getText } from "../../../configs/texts";

/**
 * 仓库弹窗（#1410）
 *
 * 打开方式只有一种：点城镇地图上的「仓库管理员」NPC（行为在 configs/npcClicks 按 id 绑定）——
 * 没有底部导航入口、没有快捷键，想用仓库就得走到 NPC 面前（交互半径与寻路在 MapObjectSpawner）。
 *
 * 只负责开关与组装（弹窗框 + 仓库格子网格 + 底部唯一按钮），并把界面操作翻译成数据层调用：
 * - 点物品（左键/触屏）与**右键** → 取出到背包：StorageManager.withdrawFromWarehouse（落点 = 背包第一个空格，服务端找）
 * - 「一键整理」→ StorageManager.tidyWarehouse（合并同类可叠加物 + 重排；服务端只验守恒）
 * - 存入在**背包弹窗**那边：背包与仓库同时开着时，右键背包物品 = 存入仓库（分流在 BagDialog.onCellAction，
 *   判据是 RoleUIManager.isWarehouseDialogOpen()）
 *
 * 弹窗与背包平级共存（都挂 UI 层，点谁谁置顶）；实例由 NPC 点击按需创建、open() 时自注册到
 * RoleUIManager（存取成功后两边网格都要刷新，refresh 未打开时自动忽略）。
 *
 * #1593 批 3a 起内容层优先来自 `ui/prefabs/dialogs/WarehouseDialog.prefab`（`WarehouseBody`）：
 * 滚动区 / 一键整理 / 计数行 / 页脚在 prefab 里，本类只挂格子网格；prefab 未注入或引用不全时退回手拼。
 * 两条路径都把网格挂到**滚动内容容器**上（改造前挂在视口上，28 行只能看见前 7 行且无法滚动）。
 */
export default class WarehouseDialog extends BaseDialog {
  /** 仓库格子网格 */
  private grid: WarehouseGridView | null = null;
  /** 计数行左边的「已用 / 总数 格」（每次刷新仓库都要改字，所以留引用） */
  private countLabel: Label | null = null;

  /** 仓库弹窗是否开着（RoleUIManager 供 BagDialog 右键分流判定；引用 + isValid + active 三件套） */
  isOpen(): boolean {
    return !!this.dialog && isValid(this.dialog) && this.dialog.active;
  }

  /** 打开/关闭弹窗（再点 NPC = 关） */
  open() {
    if (this.openFrame(warehouseDialogLayout, (dialog) => this.build(dialog))) {
      // 注册要在真打开之后：关闭态的实例不该占着 RoleUIManager 的刷新口
      RoleUIManager.registerWarehouseDialog(this);
    }
  }

  /** 组装弹窗框与仓库格子（静态件在 prefab / 手拼两条路径里二选一，格子网格总是运行时建） */
  private build(dialog: Node) {
    const view = this.mountPrefab(dialog);
    let host: Node | null;
    if (view) {
      host = view.content;
      // 按钮自带鼠标通道拦穿透（ToneButton.onTap），不需要再挂 blockClickThrough
      view.tidyButton?.onTap(() => this.tidy(), this);
      view.setFootTexts(getText("warehouse_foot_left"), getText("warehouse_foot_right"));
      this.countLabel = view.countLabel;
    } else {
      host = this.buildLegacy(dialog);
    }
    this.grid = new WarehouseGridView((row, col) => this.onCellAction(row, col));
    this.grid.refresh(StorageManager.findOnlineRole());
    host?.addChild(this.grid);
    this.refreshCount();
  }

  /**
   * prefab 路径：实例化本体并接管计数行引用
   *
   * @returns 成功时返回 Body；未注入 / 引用不全返回 null（调用方退回手拼）
   */
  private mountPrefab(dialog: Node): WarehouseBody | null {
    const prefab = WarehouseBody.getPrefab();
    if (!prefab) {
      console.warn("WarehouseDialog: warehouseDialogPrefab 未注入（Game.warehouseDialogPrefab），退回代码手拼（#1593）");
      return null;
    }
    const node = instantiate(prefab);
    const view = node.getComponent(WarehouseBody);
    if (!view || !view.isComplete()) {
      console.warn("WarehouseDialog: prefab @property 引用不全，退回代码手拼（#1593）");
      node.destroy();
      return null;
    }
    dialog.addChild(node);
    return view;
  }

  /**
   * 代码手拼路径（prefab 未注入时的兜底）：底部按钮 + 滚动区 + 计数行 + 页脚
   *
   * @returns 网格要挂的内容容器
   */
  private buildLegacy(dialog: Node): Node | null {
    // 底部唯一按钮「一键整理」（仓库没有自动回收 / 自动使用 / 丢弃 —— 那些都是背包的玩法）
    const tidyButton = GameUiHelper.createToneButton(
      warehouseDialogLayout.tidyButton.name,
      getText("label_warehouse_tidy"),
      warehouseDialogLayout.tidyButton.position,
      warehouseDialogLayout.buttonSize,
      uiSize.middleButtonFontSize,
      buttonTone.ghost,
    );
    tidyButton.on(Node.EventType.TOUCH_END, () => this.tidy(), this);
    dialog.addChild(tidyButton);
    // 28 行 × 11 列装不进可视区：网格（内容自适应高度）装进滚动视图向下滚
    // padding 3 = 四边留出边框余量，首行/左右边框不压在 mask 裁剪线上（#1104 同款坑）
    const scroll = GameUiHelper.createScrollView(
      warehouseDialogLayout.grid.name,
      warehouseDialogLayout.grid.position,
      warehouseDialogLayout.grid.size,
      warehouseGridLayout.rowSpacing,
      3,
    );
    dialog.addChild(scroll);
    // 计数行 + 页脚（稿 05-bag 的 .count-line 与 .panel-foot 同款）
    this.buildCountAndFoot(dialog);
    return scroll.getComponent(ScrollView)?.content ?? null;
  }

  /** 一键整理：整理算法不改动存储时会返回 false，这里补一句反馈，免得玩家以为按钮没反应 */
  private tidy() {
    void StorageManager.tidyWarehouse().then((changed) => {
      if (!changed) GameUiHelper.createTip("bag_tidy_noop_tip");
    });
  }

  /** 刷新仓库（物品变更后调用，弹窗未打开时忽略） */
  refresh() {
    if (!this.isOpen()) return;
    this.grid?.refresh(StorageManager.findOnlineRole());
    this.refreshCount();
  }

  /** 点击仓库格子 → 取出到背包（落点与成败都在数据层，本类不分流） */
  private onCellAction(row: number, col: number) {
    void StorageManager.withdrawFromWarehouse(row, col);
  }

  /**
   * 计数行与页脚（代码手拼路径；与背包弹窗同款几何，文案换成仓库口径）
   *
   * 计数行：左边「已用 / 总数 格」（实时算，见 refreshCount），右边一行操作提示；
   * BaseDialog 的 foot 块要求 footTexts，本弹窗故意不给 —— 与背包一致在这里手工建，文案走 warehouse_*。
   */
  private buildCountAndFoot(dialog: Node) {
    const line = warehouseDialogLayout.countLine;
    const countNode = UiHelper.createLabel(
      "warehouse_count_label",
      "",
      line.color,
      line.fontSize,
      new Vec2(line.leftX, line.y),
      new Size(line.width, line.height),
      Label.HorizontalAlign.LEFT,
    );
    this.countLabel = countNode.getComponent(Label);
    dialog.addChild(countNode);
    dialog.addChild(
      UiHelper.createLabel(
        "warehouse_count_hint",
        getText("warehouse_count_hint"),
        line.color,
        line.fontSize,
        new Vec2(line.rightX, line.y),
        new Size(line.width, line.height),
        Label.HorizontalAlign.RIGHT,
      ),
    );
    dialog.addChild(
      GameUiHelper.createDialogFoot(
        "warehouse_foot",
        warehouseDialogLayout.size.width,
        warehouseDialogLayout.foot,
        getText("warehouse_foot_left"),
        getText("warehouse_foot_right"),
      ),
    );
  }

  /**
   * 刷新计数行：已用格数 / 仓库格子总数
   *
   * 都从 `role.warehouse` 现算（服务端权威，客户端零副本）：不写死 308，
   * 服务端改容量时这里自动跟上。
   */
  private refreshCount() {
    if (!this.countLabel || !isValid(this.countLabel.node)) return;
    const warehouse = StorageManager.findOnlineRole()?.warehouse ?? [];
    let total = 0;
    let used = 0;
    for (const row of warehouse) {
      for (const cell of row) {
        total += 1;
        if (cell) used += 1;
      }
    }
    this.countLabel.string = getText("bag_count_line", { used, total });
  }

  /** 关闭弹窗（销毁与清弹窗引用在 BaseDialog.close） */
  protected onClose() {
    this.grid = null;
    this.countLabel = null;
  }
}
