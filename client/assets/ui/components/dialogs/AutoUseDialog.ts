import { instantiate, Node, ScrollView, Size, Vec2 } from "cc";
import StorageManager from "../../core/StorageManager";
import GameUiHelper from "../../helpers/GameUiHelper";
import UiHelper from "../../helpers/UiHelper";
import BaseDialog from "./dialog-kit";
import { appendCheckGrid } from "../panel/CheckRow";
import { items } from "../../../configs/items";
import { isDrug, isEquipment, isLevelScroll, isMoneyItem } from "../../../types/good";
import { autoUseDialogLayout } from "../../../configs/hudLayout";
import { getText } from "../../../configs/texts";
import * as AutoBagPrefs from "../../core/storage/auto-bag-prefs";
import AutoUseBody from "./AutoUseBody";

/**
 * 自动使用弹窗（#1278）
 *
 * 可使用物品的勾选清单：药品 / 货币道具 / 升级卷轴逐项（**装备不进清单** ——
 * 自动穿戴是角色信息弹窗里的独立开关，勾了就自动穿，混在这里会让「穿戴」和「消耗」两种
 * 语义挤在同一个动作里）。材料「暂未开放使用」，天然不进候选。
 *
 * 语义（挂在 RoleUIManager.refreshBag 汇聚点上，见 AutoBagService.onBagChanged）：
 * 勾选后**背包里只要有就自动使用** —— 药品沿用「血蓝不满才喝」预检（满血满蓝本来
 * 就会被拒，自动路径静默跳过不刷提示）；货币 = 入账、卷轴 = +1 级。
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
        name: autoUseDialogLayout.name,
        title: autoUseDialogLayout.title,
        eyebrow: autoUseDialogLayout.eyebrow,
        size: autoUseDialogLayout.size,
      },
      (dialog) => this.build(dialog),
    );
  }

  private build(dialog: Node) {
    const role = StorageManager.findOnlineRole();
    if (!role) return;
    const layout = autoUseDialogLayout;
    const useIds = AutoBagPrefs.getUseIds(role.id);
    // 可使用物品滚动清单（物品总表按注册序：药品 → 货币 → 卷轴；装备与材料过滤掉）
    const usable = Array.from(items.values()).filter(
      (good) => !!good.id && !isEquipment(good) && (isDrug(good) || isMoneyItem(good) || isLevelScroll(good)),
    );
    const view = this.mountPrefab(dialog, usable.length === 0);
    const content = view ? view.content : this.buildLegacy(dialog, usable.length === 0);
    if (!content || !usable.length) return;
    // 一行三列（#1304）：物品一多，单列要滚很久；勾选行本身仍是整行可点的 CheckRow
    appendCheckGrid(content, {
      namePrefix: `${layout.list.name}_`,
      rowPrefix: `${layout.list.name}_grid`,
      items: usable.map((good) => ({ key: good.id as string, text: good.label, checked: useIds.has(good.id as string) })),
      spec: {
        width: layout.list.size.width - layout.list.padding * 2,
        columns: layout.list.columns,
        columnGap: layout.list.columnGap,
        rowHeight: layout.list.rowHeight,
        fontSize: layout.list.fontSize,
        color: layout.list.color,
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

  /**
   * 代码手拼路径（prefab 未注入时的兜底）：说明行 + 滚动清单（空列表时补空态）
   *
   * @returns 勾选网格要挂的内容容器；空列表时返回 null（没有网格可填）
   */
  private buildLegacy(dialog: Node, empty: boolean): Node | null {
    const layout = autoUseDialogLayout;
    // 顶部说明行
    dialog.addChild(
      UiHelper.createLabel(
        `${layout.name}_hint`,
        getText("auto_use_hint"),
        layout.hint.color,
        layout.hint.fontSize,
        new Vec2(0, layout.hint.y),
        new Size(layout.hint.width, layout.hint.height),
      ),
    );
    if (empty) {
      dialog.addChild(
        UiHelper.createLabel(
          `${layout.name}_empty`,
          getText("auto_use_empty_list"),
          layout.emptyTip.color,
          layout.emptyTip.fontSize,
          layout.emptyTip.position,
          layout.emptyTip.size,
        ),
      );
      return null;
    }
    const list = GameUiHelper.createScrollView(layout.list.name, layout.list.position, layout.list.size, layout.list.rowSpacing, layout.list.padding);
    dialog.addChild(list);
    return list.getComponent(ScrollView)?.content ?? null;
  }
}
