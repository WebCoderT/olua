import { Node } from "cc";
import { mountPrefab } from "../../helpers/parts/dialog-primitives";
import GameUiHelper from "../../helpers/GameUiHelper";
import StorageManager from "../../core/StorageManager";
import { judgeLevelOf } from "../../core/level-gate";
import { mapLabelOf, mapLevelLocked, mapTypeGroups, maps } from "../../../configs/game-config";
import { getText } from "../../../configs/texts";
import type { MapId } from "../../../types/map";
import MapTeleportBody, { type MapGroupData } from "./MapTeleportBody";
import BaseDialog, { bindRootCloseButton } from "../shell/dialog-kit";

/**
 * 地图传送弹窗（根即整窗，#2202）
 *
 * 按**类型**分组展示地图：每个分组一个标题 + 网格排列的按钮，内容区纵向滚动。
 * 每个地图是一个**按钮格**（#1205）：中间是按钮，下方一行「进入所需等级」（`Lv.N` /「不限」）。
 * 没达到等级的图切成 prefab 预置的**锁定态**（暗底按钮 + 警告色等级行），点了只提示原因、
 * 不发传送（判定口径见 `mapLevelLocked`：不限等级与「角色等级未知」都不锁 —— 宁可放行让服务端拒，
 * 也别把能进的图误置灰）。
 *
 * 内容区是**滚动视图**（不是高度自适应的容器）：视口与纵向 Layout 尺寸全烘在
 * `MapTeleportDialog.prefab` 里，分组再多也只是滑。
 *
 * 数据全部来自服务端配置快照（#573）：分组顺序与标题是 `mapTypeGroups`，每张图的名字与
 * 进入条件是 `maps` —— 客户端不再维护任何一张图的配置。快照为空时不渲染空白弹窗，
 * 直接告诉玩家稍后再试。
 *
 * 运营在管理端「玩法配置」里取消勾选「传送 NPC 可传送」的图（`maps[].allowTeleport === false`）
 * 不进弹窗 —— 只管陈列，世界里的传送点 / 直接换图不受影响。
 *
 * ## prefab 是唯一实现（#1582 → #1788 → #2202）
 *
 * `ui/features/map-teleport/MapTeleportDialog.prefab` 根即整窗：底板 / 关闭键 / 视口 / 内容容器
 * 全烘在根上，分组标题与网格模板由 `@property` 传入。本类只做两件事：把服务端快照整理成数据
 * （`buildGroups`）、交给 `MapTeleportBody.render` 按模板铺进 `content`。
 * prefab 未注入或 `@property` 引用不全时 fail-fast，不退回代码手拼。
 */
export default class MapTeleportDialog extends BaseDialog {
  /** 打开弹窗（重复点即关；BaseDialog 管整窗输入独占与关闭广播） */
  open() {
    // 配置还没到（快照失败 / 刚启动）：不渲染空弹窗，给一句能看懂的提示
    if (maps.size === 0) {
      GameUiHelper.createTip("map_config_loading_tip");
      return;
    }
    this.openStaticRoot(() => this.build());
  }

  /** 首次建窗：挂 prefab 根作为整窗，填数据并绑关闭键（缺件 fail-fast） */
  private build(): Node {
    const node = this.mountBody();
    const view = node.getComponent(MapTeleportBody);
    if (!view) throw new Error("[map-teleport] MapTeleportBody 组件缺失（#1857 fail fast）");
    view.render(this.buildGroups());
    bindRootCloseButton(view.closeButton!, node);
    return node;
  }

  /**
   * 实例化本体 prefab（根即整窗）
   *
   * 只走 prefab 一条路径；未注入或 `@property` 残缺直接抛错，只列真正缺的字段。
   */
  private mountBody(): Node {
    const prefab = MapTeleportBody.getPrefab();
    if (!prefab) {
      throw new Error("MapTeleportDialog.prefab 未注入：请确认 Game 场景的 mapTeleportDialogPrefab 字段已绑定（#1857 fail fast）");
    }
    const node = mountPrefab(prefab);
    const view = node.getComponent(MapTeleportBody);
    const missing = view ? view.missingRefs() : MapTeleportBody.contractFields.slice();
    if (!view || missing.length > 0) {
      node.destroy();
      throw new Error(
        `[map-teleport] MapTeleportDialog.prefab 引用不全：请把 ${missing.join(" / ")} 拖入 MapTeleportBody 的 @property`
        + "（closeButton 拖 DialogCloseButton 里的 cc.Button；groupTitlePrefab / gridPrefab 拖对应模板 prefab，#1857 fail fast）",
      );
    }
    return node;
  }

  /**
   * 把服务端快照整理成「分组 → 格子」的数据
   *
   * 只算数据，不碰节点：分组顺序 / 标题来自 `mapTypeGroups`，名字与进入等级来自 `maps`，
   * 是否锁定按**角色累计等级**现判（`judgeLevelOf`，#2047/#2103），点下去做什么也在这里定
   * （锁定只提示原因，不发传送）。
   */
  private buildGroups(): MapGroupData[] {
    // 等级门槛比的是**累计等级**（`judgeLevelOf`，#2047/#2103）：转生后当前等级会掉回去，
    // 比 `role.level` 会把服务端其实放行的图锁上（10 转 60 级 = 累计 3360，登月阁 2 层门槛 121，
    // 用当前等级判就整段误锁）。角色数据没到（null）时给 0，交给 `mapLevelLocked` 的
    // 「角色等级未知不判」口径 —— 宁可放行让服务端拒，也别把能进的图置灰。
    const role = StorageManager.findOnlineRole();
    const roleLevel = role ? judgeLevelOf(role) : 0;
    // 当前所在地图（稿 35：置金 + 标「当前」；点了只提示，不再发一次传送）
    const currentMapId = role?.onMap ?? "";
    // 按地图类型分桶（保持服务端下发的注册顺序）
    // 运营在管理端「玩法配置」取消勾选「传送 NPC 可传送」的图不进弹窗 —— 只影响这里陈列，
    // 世界里的传送点 / 直接换图不受影响。判定口径只有 maps 快照的 allowTeleport 一项。
    const grouped = new Map<string, MapId[]>();
    maps.forEach((config, id) => {
      if (config.allowTeleport === false) return;
      const ids = grouped.get(config.type) ?? [];
      ids.push(id);
      grouped.set(config.type, ids);
    });
    return mapTypeGroups.map((group) => ({
      type: group.type,
      label: group.label,
      cells: (grouped.get(group.type) ?? []).map((id) => {
        // 进入所需等级（服务端 `maps.level`，0 = 不限）：负数 / 小数按 0 / 向下取整归一
        const required = Math.max(0, Math.floor(maps.get(id)?.level ?? 0));
        const locked = mapLevelLocked(required, roleLevel);
        const current = id === currentMapId;
        const currentMap = mapLabelOf(id);
        const explain = current
          ? // 已经在这张图：只说一句，别再发一次传送（白跑一趟动画）
            getText("map_teleport_current_tip", { map: currentMap })
          : locked
            ? // 没达到等级：只解释原因，不发传送（服务端也会拒，但按下那一刻就该明白为什么）
              getText("map_teleport_locked_tip", { level: `${required}`, map: currentMap })
            : "";
        return {
          mapId: id,
          label: mapLabelOf(id),
          levelText: required > 0 ? getText("map_teleport_level", { level: `${required}` }) : getText("map_teleport_unlimited"),
          locked,
          current,
          onTap: () => {
            if (explain) {
              GameUiHelper.createTipText(explain);
              return;
            }
            StorageManager.changeOnMap(id as MapId);
          },
        };
      }),
    }));
  }
}
