import { mountPrefab } from "../../helpers/parts/dialog-primitives";
import { isValid, Label, Node, Size } from "cc";
import StorageManager from "../../core/StorageManager";
import GameUiHelper from "../../helpers/GameUiHelper";

import RoleUIManager from "../../core/RoleUIManager";
import WarehouseGridView from "../panel/WarehouseGridView";
import BaseDialog from "./dialog-kit";
import WarehouseBody from "./WarehouseBody";
import { hideStaticPreview } from "../../utils/node/NodeTree";
import { getText } from "../../../configs/texts";

/**
 * openFrame 外壳入参（原 configs/layout/dialogs/economy.ts 的 warehouseDialogLayout，#1869 内联）
 *
 * 骨架照抄背包弹窗：同宽同高 600×460。弹窗静态件（计数行 / 一键整理键 / 页脚带 /
 * 滚动视口）已全部烘进 `WarehouseDialog.prefab`（几何真相在 gen-simple-list-dialog-prefabs.cjs
 * 的快照常量），运行时只需要外壳三样。
 */
const WAREHOUSE_FRAME = {
  name: "warehouse_dialog",
  title: getText("warehouse_dialog_title"),
  size: Size.ZERO.clone().set(600, 460),
};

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
 * 滚动区 / 一键整理 / 计数行在 prefab 里，本类只挂格子网格；prefab 未注入或引用不全时退回手拼。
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
    if (this.openFrame(WAREHOUSE_FRAME, (dialog) => this.build(dialog))) {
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
      this.countLabel = view.countLabel;
    } else {
      throw new Error("[warehouse] WarehouseDialog.prefab not injected: Game.scene warehouseDialogPrefab unbound (#1857 fail fast)");
    }
    hideStaticPreview(host);
    this.grid = new WarehouseGridView((row, col) => this.onCellAction(row, col));
    this.grid.refresh(StorageManager.findOnlineRole());
    host?.addChild(this.grid);
    this.refreshCount();
  }

  /** 计数行刷新（prefab 路径接管实体 Label；服务端改容量自动跟上） */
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
    this.countLabel.string = getText("warehouse_count_line", { used, total });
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
    const node = mountPrefab(prefab);
    const view = node.getComponent(WarehouseBody);
    if (!view || !view.isComplete()) {
      console.warn("WarehouseDialog: prefab @property 引用不全，退回代码手拼（#1593）");
      node.destroy();
      return null;
    }
    dialog.addChild(node);
    return view;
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

  /** 关闭弹窗（销毁与清弹窗引用在 BaseDialog.close） */
  protected onClose() {
    this.grid = null;
    this.countLabel = null;
  }
}
