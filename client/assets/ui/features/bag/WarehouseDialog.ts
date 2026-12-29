import { mountPrefab } from "../../helpers/parts/dialog-primitives";
import { isValid, Label, Node } from "cc";
import StorageManager from "../../core/StorageManager";
import GameUiHelper from "../../helpers/GameUiHelper";

import RoleUIManager from "../../core/RoleUIManager";
import WarehouseGridView from "./WarehouseGridView";
import BaseDialog, { bindRootCloseButton } from "../shell/dialog-kit";
import WarehouseBody from "./WarehouseBody";
import { getText } from "../../../configs/texts";

/**
 * 仓库弹窗（#1410）
 *
 * 打开方式只有一种：点城镇地图上的「仓库管理员」NPC（行为在 configs/npcClicks 按 id 绑定）——
 * 没有底部导航入口、没有快捷键，想用仓库就得走到 NPC 面前（交互半径与寻路在 MapObjectSpawner）。
 *
 * 只负责开关与组装（整窗 prefab + 仓库格子网格 + 底部唯一按钮），并把界面操作翻译成数据层调用：
 * - 点物品（左键/触屏）与**右键** → 取出到背包：StorageManager.withdrawFromWarehouse（落点 = 背包第一个空格，服务端找）
 * - 「一键整理」→ StorageManager.tidyWarehouse（合并同类可叠加物 + 重排；服务端只验守恒）
 * - 存入在**背包弹窗**那边：背包与仓库同时开着时，右键背包物品 = 存入仓库（分流在 BagDialog.onCellAction，
 *   判据是 RoleUIManager.isWarehouseDialogOpen()）
 *
 * 弹窗与背包平级共存（都挂 UI 层，点谁谁置顶）；实例由 NPC 点击按需创建、open() 时自注册到
 * RoleUIManager（存取成功后两边网格都要刷新，refresh 未打开时自动忽略）。
 *
 * 根即整窗：`WarehouseDialog.prefab` 直接作为 dialog 根节点入 UI 层（底板 / 关闭键 /
 * Draggable / DialogFocusRaise 全在 prefab 里），不再套空宿主与内嵌壳。
 * 静态件（计数行 / 一键整理键 / 滚动视口）全在 prefab，唯一 @property 缺失直接 fail-fast，
 * 不退回代码手拼；槽位模板 `Slot.prefab` 由 `WarehouseBody.cellPrefab` 传入，
 * `WarehouseGridView` 逐格实例化挂到滚动 `content`（行列排版归 prefab 的 Layout，脚本不摆位）。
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
    this.openStaticRoot(() => this.build());
    if (this.isOpen()) {
      // 注册要在真打开之后：关闭态的实例不该占着 RoleUIManager 的刷新口
      RoleUIManager.registerWarehouseDialog(this);
    }
  }

  /** 组装整窗 prefab 与仓库格子（只走 prefab 路径，缺注入 / 引用不全 fail-fast） */
  private build(): Node {
    const prefab = WarehouseBody.getPrefab();
    if (!prefab) {
      throw new Error("WarehouseDialog.prefab 未注入：请确认 Game 场景的 warehouseDialogPrefab 字段已绑定（#1857 fail fast）");
    }
    const node = mountPrefab(prefab);
    const view = node.getComponent(WarehouseBody);
    const missing = view ? view.missingRefs() : WarehouseBody.contractFields.slice();
    if (!view || missing.length > 0) {
      node.destroy();
      throw new Error(
        `[warehouse-dialog] WarehouseDialog.prefab 引用不全：请把 ${missing.join(" / ")} 拖入 WarehouseBody 的 @property（#1857 fail fast）`,
      );
    }
    bindRootCloseButton(view.closeButton!, node);
    view.tidyButton?.onTap(() => this.tidy(), this);
    this.countLabel = view.countLabel;
    this.grid = new WarehouseGridView(view.content!, view.cellPrefab!, (row, col) => this.onCellAction(row, col));
    this.grid.refresh(StorageManager.findOnlineRole());
    this.refreshCount();
    return node;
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
