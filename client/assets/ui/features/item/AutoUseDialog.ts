import { mountPrefab } from "../../helpers/parts/dialog-primitives";
import { Node } from "cc";
import StorageManager from "../../core/StorageManager";
import BaseDialog, { bindRootCloseButton } from "../shell/dialog-kit";
import { appendCheckGrid } from "../shell/CheckRow";
import { items } from "../../../configs/items";
import { isDrug, isEquipment, isLevelScroll, isMoneyItem, isRedPacket } from "../../../types/good";
import { getText } from "../../../configs/texts";
import * as AutoBagPrefs from "../../core/storage/auto-bag-prefs";
import AutoUseBody from "./AutoUseBody";
import { hideStaticPreview } from "../../utils/node/NodeTree";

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
 * 本体是 `ui/features/item/AutoUseDialog.prefab`（根即整窗）：说明行 / 清单视口 /
 * 空态 / 勾选行骨架都在 prefab 里，本类只填数据；缺 prefab 或缺件直接 fail-fast。
 */
export default class AutoUseDialog extends BaseDialog {
  /** 打开/关闭弹窗（BaseDialog.toggle 语义：开着再点即关） */
  open() {
    this.openStaticRoot(() => this.build());
  }

  private build(): Node {
    const role = StorageManager.findOnlineRole();
    if (!role) throw new Error("[auto-use] 未找到在线角色，无法打开自动使用弹窗");
    const useIds = AutoBagPrefs.getUseIds(role.id);
    // 可使用物品滚动清单（物品总表按注册序：药品 → 货币 → 卷轴 → 红包；装备与材料过滤掉）
    const usable = Array.from(items.values()).filter(
      (good) => !!good.id && !isEquipment(good) && (isDrug(good) || isMoneyItem(good) || isLevelScroll(good) || isRedPacket(good)),
    );
    const view = this.mountBody();
    const content = view.content;
    if (!content || !usable.length) return view.node;
    if (!view.checkRowPrefab) throw new Error("[auto-use] CheckRow.prefab 未注入（AutoUseBody.checkRowPrefab）");
    hideStaticPreview(content);
    // 内容容器已在 prefab 里排成三列 GRID；这里只实例化行 + 填数据（#2213）
    appendCheckGrid(content, {
      namePrefix: "auto_use_list_",
      prefab: view.checkRowPrefab,
      items: usable.map((good) => ({ key: good.id as string, text: good.label, checked: useIds.has(good.id as string) })),
      onToggle: (id, checked) => {
        const ids = AutoBagPrefs.getUseIds(role.id);
        if (checked) ids.add(id);
        else ids.delete(id);
        AutoBagPrefs.setUseIds(role.id, ids);
      },
    });
    return view.node;
  }

  /** 以 prefab 根为整窗：实例化本体、绑关闭键、写说明行；缺件直接 fail-fast */
  private mountBody(): AutoUseBody {
    const prefab = AutoUseBody.getPrefab();
    if (!prefab) {
      throw new Error("[auto-use] AutoUseDialog.prefab 未注入：Game.scene autoUseDialogPrefab unbound (#1857 fail fast)");
    }
    const root = mountPrefab(prefab);
    const view = root.getComponent(AutoUseBody);
    if (!view || !view.isComplete() || !view.closeButton) {
      root.destroy();
      throw new Error("[auto-use] AutoUseDialog.prefab 引用不全：请逐项拖入 AutoUseBody 的 @property（hintNode / scroll / content / closeButtonNode / checkRowPrefab）");
    }
    bindRootCloseButton(view.closeButton, root);
    view.setHint(getText("auto_use_hint"));
    return view;
  }
}
