import GameUiHelper from "../../helpers/GameUiHelper";
import GameHelper from "../GameHelper";
import SceneManager from "../SceneManager";
import { MapId } from "../../../types/map";
import CombatChannel, { type MapEnterResult } from "../../utils/net/CombatChannel";
import RealtimeClient from "../../utils/net/RealtimeClient";
import RoleCache from "./role-cache";

/**
 * 传送标记的有效期（毫秒）
 *
 * 传送 → Loading（加载新地图资源）→ Game.start，正常几秒到十几秒。超过这个时长说明
 * 那次进图中途失败了（配置没就绪被弹回 Loading、场景被切走），标记该作废 ——
 * 否则下次从登录进来会莫名其妙响一声传送音。60 秒足够盖住最慢的一次资源加载。
 */
const TELEPORT_MARK_TTL_MS = 60000;

/**
 * 道具使用的连点节流（#847 / #848）
 *
 * **权威冷却在服务端**（药品读 `drugs.cooldown` 秒、货币道具固定 1 秒，超了回 20030 / 20031
 * 带剩余毫秒）。这里只做一件小事：一秒内对**同一个道具**的重复点击不再发请求，
 * 免得玩家连点时被同一个提示刷屏。键里带物品 id，所以先红后蓝照样能用。
 *

/**
 * 地图切换（#1115 批次 6 自 StorageManager 拆出）：
 * 本地预检 → 服务端判定 → 放行才切图（#606 三段，顺序有意义）。
 */
export default class MapTransition {
  /**
   * 「这次进游戏场景是传送过来的」时间戳（0 = 不是传送，#685）
   *
   * 传送音不能点在传送那一刻响（那时还在 Loading 场景里转圈，玩家听不出是传送还是加载），
   * 要等角色真的出现在新地图上。而「进游戏场景」这件事本身分不出是登录进来的还是传送进来的，
   * 所以由 `changeOnMap` 留一个标记、`Game.start` 在角色显示出来后取走。
   */
  private static teleportArrivedAt = 0;

  /** 标记「接下来这次进图是传送」（由 changeOnMap 调用） */
  private static markTeleportArrival() {
    this.teleportArrivedAt = Date.now();
  }

  /**
   * 取走传送标记（只在 `Game.start` 里调一次）
   *
   * 带有效期作废（见 TELEPORT_MARK_TTL_MS）：进图流程中途失败时这个标记不该留到下一次进图，
   * 否则登录进来也会莫名其妙响一声传送音。
   */
  static consumeTeleportArrival(): boolean {
    const pending = this.teleportArrivedAt > 0 && Date.now() - this.teleportArrivedAt < TELEPORT_MARK_TTL_MS;
    this.teleportArrivedAt = 0;
    return pending;
  }
  /** 正在等服务端放行的一次换图（`null` = 当前没有；防止连点重复发意图） */
  private static mapEnterPending = false;

  /**
   * 下次进图的落点（世界坐标；`changeOnMap` 带落点时写入，#1541）
   *
   * 用途只有一种：**从传送点进来的**，站运营在管理端配的 `toX / toY`，而不是该图复活点。
   * 只由客户端写（`MapPreviewDialog.useTeleport` → `changeOnMap`），`GameMap` 进图定位时取走即清 ——
   * 位置只有这一处来源，不让前后端各写一份（`docs/19` §9.13）。
   */
  private static pendingLanding: { x: number; y: number } | null = null;
  /** 落点写入时间（与传送标记同一个有效期：进图失败不至于留到下一次登录） */
  private static landingAt = 0;

  /**
   * 跳转地图（所有传送入口都经过这里）
   *
   * 三段，顺序有意义（#606）：
   *
   * 1. **本地预检**：读配置快照判一次，不满足立刻提示 —— 不联也能给反馈，不必等一个往返；
   * 2. **服务端判定**：权威在服务端（改包跳过第 1 步也没用）。通道不在线时退回老行为
   *    （本地判据说了算），通道在就发 `mapEnter` 等 `mapEnterResult`；
   * 3. **放行才切图**：被拒就按服务端给的那一项提示（文案仍是客户端这份），原地不动。
   *
   * 为什么不能「先切图、等服务端拒绝再退回」：切场景会先卸掉旧场景再加载新图，
   * 等 world 帧回来人已经站在一张空图里了 —— 回滚代价远大于先问一句。
   *
   * @param mapId   目标图
   * @param landing 进图后的落点（世界坐标；传送点的 `toX / toY`）。不传 = 该图复活点。
   *                落点在**放行之后**才记下（被拒就不该留），见 `applyMapChange`。
   */
  static changeOnMap(mapId: MapId, landing?: { x: number; y: number }) {
    // ① 进入限制校验：等级/战斗力未达标时提示原因，不切换地图
    const role = RoleCache.findOnlineRole();
    // ① 进入限制校验：等级/战斗力未达标时提示原因，不切换地图
    const reason = GameHelper.getMapEnterRejectReason(mapId, role);
    if (reason) {
      GameUiHelper.createTip(reason.key, reason.params);
      return;
    }
    if (!role) return;
    // 传送点就在脚下：不必问服务端（老行为照样重进一次场景）
    if (role.onMap === mapId) {
      MapTransition.applyMapChange(mapId, landing);
      return;
    }
    // 上一次判定还没回来，忽略这次连点（否则两个回调都会去切场景）
    if (MapTransition.mapEnterPending) return;
    // 通道不在线：退回老行为，本地判据说了算（断线也有得玩）
    if (!CombatChannel.active) {
      MapTransition.applyMapChange(mapId, landing);
      return;
    }
    // ② 服务端判定（超时 / 通道掉线由 CombatChannel 兜底成放行 —— 本地判据已经过了）
    MapTransition.mapEnterPending = true;
    CombatChannel.requestMapEnter(mapId, (result: MapEnterResult) => {
      MapTransition.mapEnterPending = false;
      if (!result.ok) {
        // ③ 被拒：按服务端指出缺的那一项提示（文案 key 与本地预检同一套）
        const reject = GameHelper.mapEnterRejectText(result);
        if (reject) GameUiHelper.createTip(reject.key, reject.params);
        return;
      }
      MapTransition.applyMapChange(mapId, landing);
    });
  }

  /** 真正切图（服务端已放行或通道不可用时的本地路径） */
  private static applyMapChange(mapId: MapId, landing?: { x: number; y: number }) {
    const role = RoleCache.findOnlineRole();
    if (!role) return;
    // 落点：**放行之后**才记（被拒的换图不该影响下一次进图）；每次切图都覆盖，
    // 不带落点的新图必须把上一次的清掉，否则会站在上一扇门的落点上
    MapTransition.pendingLanding = landing ? { x: landing.x, y: landing.y } : null;
    MapTransition.landingAt = landing ? Date.now() : 0;
    // 更改所在地图
    role.onMap = mapId;
    // 保存
    RoleCache.updateOnlineRole(role);
    // 传送成功音（#685）：**不在这里响**。此处到新地图出现还隔着 Loading 场景的资源加载，
    // 现在响等于「点了传送就有声音」，玩家听不出成功。留标记，等 Game.start 把角色摆出来再播
    // （见 consumeTeleportArrival）
    MapTransition.markTeleportArrival();
    // 切图保活（2026-12-16）：旧 Game 场景卸载时会 stop() 断开 WS，服务端据此清空角色状态
    // （离线不保留 buff），导致重连后状态/属性加成全丢。这里标记本次场景重载不断连，
    // socket 跨场景存活；新场景 start() 幂等复用，并自动重发 worldJoin 换图。
    RealtimeClient.keepAliveOnSceneReload();
    // 重新进入游戏场景，走过渡场景完成新地图资源加载后再进入
    SceneManager.loadScene("Game");
  }

  /**
   * 服务端把角色挪到了另一张图（测试指令进副本 / 副本收场送回原图）
   *
   * 与 `changeOnMap` 的差别只有一步：**不问 `mapEnter`、不自己发 `worldJoin` 请求** ——
   * 服务端已经把人落地了并推了一帧新图的 `world`，本地要做的只是跟着换场景。
   * 重载后的 `GameMap` 照常发 `worldJoin`：服务端发现人已经在那张图的副本房间里会留在
   * 原来那一场（见 `RealtimeService` 的 worldJoin），不会被拽回公共线。
   *
   * @returns true = 本次确实发起了切图（调用方不用再把这份旧图的 world 快照套到旧场景上）
   */
  static relocateByServer(mapId: string): boolean {
    if (!mapId) return false;
    const role = RoleCache.findOnlineRole();
    if (!role) return false;
    // 服务端换位后，任何还在等的换图意图都已作废，重连补发也不该再指旧图（#2404）
    CombatChannel.cancelMapEnter();
    CombatChannel.syncLastJoin(mapId);
    // 已经在目标图（同一张图内的房间变化）：不用重载场景，照常把 world 快照交给管理器
    if (role.onMap === mapId) return false;
    role.onMap = mapId as MapId;
    RoleCache.updateOnlineRole(role);
    // 与 applyMapChange 同一套保活：切场景重载不断开 WS（服务端记得这个观看者）
    RealtimeClient.keepAliveOnSceneReload();
    SceneManager.loadScene("Game");
    return true;
  }

  /**
   * 取走「这次进图的落点」（`GameMap` 定位前调一次，取走即清）
   *
   * 带有效期（与传送标记同一个 TTL）：进图流程中途失败时不该让下一次登录踩在上一次的门上。
   */
  static consumeLanding(): { x: number; y: number } | null {
    const landing = MapTransition.pendingLanding;
    const fresh = landing && MapTransition.landingAt > 0 && Date.now() - MapTransition.landingAt < TELEPORT_MARK_TTL_MS;
    MapTransition.pendingLanding = null;
    MapTransition.landingAt = 0;
    return fresh ? landing : null;
  }
}
