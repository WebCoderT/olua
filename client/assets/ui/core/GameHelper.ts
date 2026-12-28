import { plainPoint3, engineVec3 } from "../utils/map/MapPointMath";
import { Camera, Vec3 } from "cc";
import { TextRef } from "../../types/common";
import { Equipment } from "../../types/good";
import { Role } from "../../entities/Role";
import { OECCUPATION, SEX } from "../../types/role";
import { mapLabelOf, maps } from "../../configs/game-config";
import { getText, textRef } from "../../configs/texts";
import { MapId } from "../../types/map";
import { judgeLevelOf } from "./level-gate";

/**
 * 游戏工具（静态类）
 * 负责坐标系换算与装备校验（战斗属性/战斗力的计算在服务端，#541 —— 客户端只消费 roleUpdate 帧）
 */
export default class GameHelper {
  static camera: Camera | null = null;

  /** 初始化游戏全局工具 */
  static init(camera: Camera) {
    this.camera = camera;
  }

  /**
   * 屏幕坐标转世界坐标
   * 用途：把指针位置（屏幕坐标）换算到某个 UI 容器的本地坐标，例如拖动中的物品幽灵图标
   * 注意：反方向（世界 → 屏幕）**没有**配对接口，也不该有 —— 相机 worldToScreen 给出的是物理像素口径，
   * 与 UI 的设计坐标系差一个 view 缩放系数，拿它去摆 UI 会严重偏移（详情弹窗踩过这个坑）：
   * 要在屏幕中心系里定位一个界面元素，一律用「元素世界坐标 − LayerManager.UILayer 世界坐标」
   * （见 ui/utils/layout/ScreenLayout.getPopupPosition 与 dialog-builder.placeGoodDetailDialog）
   * @param screenPos 屏幕坐标（物理像素，与 EventMouse/EventTouch 的 getLocation 同口径）
   */
  static screenPositionToWorldPosition(screenPos: Vec3) {
    const worldPos = engineVec3(plainPoint3());
    // 相机未就绪（进场景之前）时退回原点，调用方按父节点坐标系摆放即可，不会崩
    if (!this.camera) return worldPos;
    this.camera.screenToWorld(screenPos, worldPos);
    return worldPos;
  }

  /** 角色是否能穿上装备 */
  static checkRoleCanUseEquipment(equipment: Equipment, role: Role | null) {
    return this.getEquipmentRejectReason(equipment, role) === null;
  }

  /**
   * 取装备不可穿戴的原因（可穿戴返回 null）
   * 判定项与顺序：等级 → 性别 → 职业
   * 只产出「用哪条文案 + 参数」（TextRef），具体中文取自 configs/texts，方便提示层直接展示
   * **等级比的是累计等级**（`judgeLevelOf`，#2047）：服务端 `equipRefusalOf` 的调用处传的是
   * `totalLevelOf(level, rebornOffset)`，转生后当前等级会掉回去 —— 比 `role.level` 会让
   * 3 转 300 级（累计 1000）的玩家穿不上 400 级装备（服务端其实放行）。
   * @param equipment 待校验装备
   * @param role 当前角色（显式传入 —— StorageManager 与本模块不再互相 import，#1115 批次 6）
   */
  static getEquipmentRejectReason(equipment: Equipment, role: Role | null): TextRef | null {
    if (!role) return textRef("reject_no_role");
    if (equipment.level > judgeLevelOf(role)) return textRef("reject_equip_level", { level: equipment.level });
    if (equipment.sex !== role.sex && equipment.sex !== SEX.ALL) {
      return textRef("reject_equip_sex", { sex: getText(equipment.sex === SEX.BOY ? "label_sex_boy" : "label_sex_girl") });
    }
    if (equipment.occupation !== role.occupation && equipment.occupation !== OECCUPATION.ALL) return textRef("reject_equip_occupation");
    return null;
  }

  /**
   * 取进入地图的限制原因（满足条件返回 null）
   *
   * 判定项与顺序：等级 → 战斗力 → 战魂等级（服务端 `MapService.enterRejectOf` 是同一套顺序）。
   * **这里只是提前提示**：权威判定在服务端（#606：`mapEnter` 预判 + `worldJoin` 落地复判），
   * 客户端这份读的是配置快照 —— 改包跳过它也进不去，只会收到服务端那帧 `mapEnterResult`
   * （提示文案同样取下面这一套 key，见 `mapEnterRejectText`）。
   *
   * 配置还没拉到（快照失败 / 刚启动）时**不拦**：那时 `maps` 是空的，拦下来只会把
   * 「其实能进」的图也挡住；服务端那道门会给出准确原因。
   *
   * 数值 `0` 表示不限制（安全地图就是 0/0/0），所以判据是「> 0 且 > 角色值」。
   * **等级比的是累计等级**（`judgeLevelOf`，#2047）：服务端 `enterRejectOf` 收到的是
   * `totalLevelOf(level, rebornOffset)`，转生后当前等级会掉回去，比 `role.level` 会把
   * 「转生前就进得去」的图重新锁上（客户端拦住，服务端其实放行）。
   *
   * @param mapId 目标地图编号
   * @param role 当前角色（显式传入 —— StorageManager 与本模块不再互相 import，#1115 批次 6）
   */
  static getMapEnterRejectReason(mapId: MapId, role: Role | null): TextRef | null {
    if (!role) return textRef("reject_no_role");
    const config = maps.get(mapId);
    if (!config) return null;
    const map = mapLabelOf(mapId);
    // 副本地图（maps.type = "3"）只能从副本入口进；已经在自己那场副本里（onMap 就是这张图）放行
    if (config.type === "3" && role.onMap !== mapId) return textRef("reject_map_dungeon");
    // 门槛只剩等级一项（#1177）：战斗力 / 战魂阶已删
    if (config.level > 0 && config.level > judgeLevelOf(role)) return textRef("reject_map_level", { map, level: config.level });
    return null;
  }

  /**
   * 服务端拒绝换图时该提示什么（#606）
   *
   * 服务端只给「缺哪一项 / 要求值 / 图名」三件套，**文案 key 与本地预检同一套** ——
   * 两条路给玩家看的必须是同一句话，否则同一次拒绝会出现两种口径。
   * `field` 认不出来（服务端加了新门槛而客户端还没更新）时返回 null：宁可不提示，
   * 也不显示一句「地图进不去」这种什么都没说的废话。
   */
  static mapEnterRejectText(result: { field?: "level" | "unknown" | "start" | "dungeon"; need?: number; mapLabel?: string }): TextRef | null {
    const map = result.mapLabel ?? "";
    const need = result.need ?? 0;
    if (result.field === "level") return textRef("reject_map_level", { map, level: need });
    // 两种「不是数值门槛」的拒绝（#859）：图不存在 / 还没有位置记录（只准进新手村）
    if (result.field === "unknown") return textRef("reject_map_missing");
    if (result.field === "start") return textRef("reject_map_start");
    // 副本地图只能从副本入口进
    if (result.field === "dungeon") return textRef("reject_map_dungeon");
    return null;
  }

  /**
   * 副本进入被服务端拒绝时的文案（字段口径见 realtime.protocol 的 RealtimeDungeonEnterResultMessage）
   *
   * 服务端只给 `field` / `need` / `label`，客户端按自己的文案 key 提示；每个 field 都给
   * 一句能说清原因的话（与服务端 `dungeonEnterFailText` 同一套判据），不再把多种拒绝
   * 糊成「该副本暂未开放」或「需要组队」。副本名为空时兜底「该副本」，不出现「「」」。
   */
  static dungeonEnterRejectText(result: {
    label?: string;
    field?: string;
    need?: number;
  }): TextRef {
    const need = result.need ?? 0;
    const label = result.label || "该副本";
    switch (result.field) {
      case "unknown": return textRef("reject_dungeon_unknown");
      case "level": return textRef("reject_dungeon_level", { label, level: need });
      case "disabled": return textRef("reject_dungeon_disabled", { label });
      case "closed": return textRef("reject_dungeon_closed", { label });
      case "expired": return textRef("reject_dungeon_expired", { label });
      case "limit": return textRef("reject_dungeon_limit", { label, need });
      case "member_limit": return textRef("reject_dungeon_member_limit", { label, need });
      case "party": return textRef("reject_dungeon_party", { label });
      case "players": return textRef("reject_dungeon_players", { label, need });
      case "zone": return textRef("reject_dungeon_zone");
      case "combat": return textRef("reject_dungeon_combat");
      case "full": return textRef("reject_dungeon_full", { label, need });
      case "forbidden": return textRef("reject_dungeon_forbidden", { label });
      default: return textRef("dungeon_enter_reject", { label });
    }
  }

}

