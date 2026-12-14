import {instantiate, Node, Size} from "cc";
import StorageManager from "../../core/StorageManager";
import BaseDialog from "./dialog-kit";
import { appendCheckGrid } from "../panel/CheckRow";
import { items } from "../../../configs/items";
import { isDrug, isEquipment, isLevelScroll, isMoneyItem, isRedPacket } from "../../../types/good";
import { getText } from "../../../configs/texts";
import { T } from "../../../configs/tokens";
import * as AutoBagPrefs from "../../core/storage/auto-bag-prefs";
import AutoUseBody from "./AutoUseBody";
import { hideStaticPreview } from "../../utils/node/NodeTree";

/**
 * 弹窗骨架与清单几何（原 configs/layout/dialogs/economy.ts 的 autoUseDialogLayout，#1871 内联）
 *
 * 静态件（说明行 / 清单滚动区 / 空态）已全部烘进 `AutoUseDialog.prefab`
 * （几何真相在 gen-simple-list-dialog-prefabs.cjs 的快照常量），运行时只剩：
 * openFrame 外壳三样 + 勾选网格几何（`appendCheckGrid` 生成，一行三列 #1304）。
 */
const AUTO_USE_FRAME = {
  name: "auto_use_dialog",
  title: getText("auto_use_title"),
  size: new Size(520, 420),
  /** 勾选清单（内容宽 = width − padding×2）；name 同时是勾选行节点名前缀，与 prefab 的滚动区节点同名 */
  list: { name: "auto_use_list", width: 478, padding: 3, columns: 3, columnGap: 6, rowHeight: 24, fontSize: T.fontSize.f12, color: T.text[1] },
};

/**
 * 自动使用弹窗（#1278；#2033 红包入列）
 *
 * 可使用物品的勾选清单：药品 / 货币道具 / 升级卷轴 / 红包逐项（**装备不进清单** ——
 * 自动穿戴是角色信息弹窗里的独立开关，勾了就自动穿，混在这里会让「穿戴」和「消耗」两种
 * 语义挤在同一个动作里）。材料「暂未开放使用」，天然不进候选。
 *
 * 语义（挂在 RoleUIManager.refreshBag 汇聚点上，见 AutoBagService.onBagChanged）：
 * 勾选后**背包里只要有就自动使用** —— 药品沿用「血蓝不满才喝」预检（满血满蓝本来
 * 就会被拒，自动路径静默跳过不刷提示）；货币 = 入账、卷轴 = +1 级；
 * 红包 = 按比例换算入账 + 累进充值额度（服务端按单 id 冷却节流，一批只用一颗，
 * 剩下的等下一轮扫描 —— 与手动连点同一安全边界）。
 * 勾选偏好存本机、按角色分键（auto-bag-prefs），改动即落盘。
 *
 * #1593 批 3a 起内容层优先来自 `ui/prefabs/dialogs/AutoUseDialog.prefab`（`AutoUseBody`）：
 * 说明行 / 滚动区 / 空态在 prefab 里，本类只填勾选网格；prefab 未注入或引用不全时退回手拼。
 */
export default class AutoUseDialog extends BaseDialog {

  /** 打开/关闭弹窗（BaseDialog.toggle 语义：开着再点即关） */
  open() {
    this.openFrame(
      {
        name: AUTO_USE_FRAME.name,
        title: AUTO_USE_FRAME.title,
        size: AUTO_USE_FRAME.size,
      },
      (dialog) => this.build(dialog),
    );
  }

  private build(dialog: Node) {
    const role = StorageManager.findOnlineRole();
    if (!role) return;
    const useIds = AutoBagPrefs.getUseIds(role.id);
    // 可使用物品滚动清单（物品总表按注册序：药品 → 货币 → 卷轴 → 红包；装备与材料过滤掉）
    const usable = Array.from(items.values()).filter(
      (good) => !!good.id && !isEquipment(good) && (isDrug(good) || isMoneyItem(good) || isLevelScroll(good) || isRedPacket(good)),
    );
    const view = this.mountPrefab(dialog, usable.length === 0);
    if (!view) throw new Error("[auto-use] AutoUseDialog.prefab not injected: Game.scene autoUseDialogPrefab unbound (#1857 fail fast)");
    const content = view.content;
    if (!content || !usable.length) return;
    hideStaticPreview(content);
    // 一行三列（#1304）：物品一多，单列要滚很久；勾选行本身仍是整行可点的 CheckRow
    appendCheckGrid(content, {
      namePrefix: `${AUTO_USE_FRAME.list.name}_`,
      rowPrefix: `${AUTO_USE_FRAME.list.name}_grid`,
      items: usable.map((good) => ({ key: good.id as string, text: good.label, checked: useIds.has(good.id as string) })),
      spec: {
        width: AUTO_USE_FRAME.list.width - AUTO_USE_FRAME.list.padding * 2,
        columns: AUTO_USE_FRAME.list.columns,
        columnGap: AUTO_USE_FRAME.list.columnGap,
        rowHeight: AUTO_USE_FRAME.list.rowHeight,
        fontSize: AUTO_USE_FRAME.list.fontSize,
        color: AUTO_USE_FRAME.list.color,
      },
      onToggle: (id, checked) => {
        const ids = AutoBagPrefs.getUseIds(role.id);
        if (checked) ids.add(id);
        else ids.delete(id);
        AutoBagPrefs.setUseIds(role.id, ids);
      },
    });
  }

  /**
   * prefab 路径：实例化本体、写说明行与空态
   *
   * @returns 成功时返回 Body（内容容器从 `view.content` 取）；未注入 / 引用不全返回 null
   */
  private mountPrefab(dialog: Node, empty: boolean): AutoUseBody | null {
    const prefab = AutoUseBody.getPrefab();
    if (!prefab) {
      console.warn("AutoUseDialog: autoUseDialogPrefab 未注入（Game.autoUseDialogPrefab），退回代码手拼（#1593）");
      return null;
    }
    const node = instantiate(prefab);
    const view = node.getComponent(AutoUseBody);
    if (!view || !view.isComplete()) {
      console.warn("AutoUseDialog: prefab @property 引用不全，退回代码手拼（#1593）");
      node.destroy();
      return null;
    }
    view.setHint(getText("auto_use_hint"));
    if (empty) view.setEmpty(true, getText("auto_use_empty_list"));
    else view.setEmpty(false);
    dialog.addChild(node);
    return view;
  }
}
