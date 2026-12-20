import { Node, Size, Vec2, Vec3 } from "cc";
import { maps, npcs } from "../../../configs/game-config";
import type { MapConfig, MapTeleportPoint } from "../../../types/map";
// 副作用导入：NPC 点击行为在 npcClicks 里登记（数据在服务端，行为留客户端）
import "../../../configs/npcClicks";
import AutoBattle from "../../core/AutoBattle";
import LayerManager from "../../core/LayerManager";
import ActorYSort from "../../core/ActorYSort";
import QuestNpcMarks from "../../core/QuestNpcMarks";
import GameUiHelper from "../../helpers/GameUiHelper";
import QuestTalk from "../../utils/net/QuestTalk";
import { markWorldInteractive } from "../../utils/input/UiHit";
import { useTeleport as useTeleportTarget } from "../../utils/map/teleportAction";
import { addObstacleCollider } from "../../utils/physics/ObstacleCollider";


/**
 * 点位可交互半径（世界像素）：NPC 点对话与传送点点击换图**共用这一个值**（#1552）
 *
 * 服务端 talk 距离闸 `QUEST_NPC_RADIUS` 同为 120（`server/src/common/constants/quest.ts`）：
 * 走到位后 talk 必过闸，不会出现「自动走过去了还是提示太远」。
 * 小地图弹窗里的走近判定读 MapPreviewDialog 的 `MARKER_STYLE.teleportNearRadius`（#1865 内联），也是 120 ——
 * 改这里必须同步那一个（`client/tools/test-map-teleports.cjs` 有守点比对两处）。
 */
const POINT_INTERACT_RADIUS = 120;

/**
 * 地图点位障碍碰撞盒（#1339 起步 100×100，#1342 高度收到 60）：100×60、占立绘最下面 60px
 * 容器锚点 0.5/0（#1451：地图点位 = 脚底，与角色节点同口径），立绘从脚下向 +y 长到 170 ——
 * 盒底边贴脚下（y=0）、盒中心 (0, +30)（#1467：#1455 曾误算成 -30，整块挂到立绘外面的脚底下方）。
 * 立绘上半身不算挡位；管理端对齐工作台画的就是这个框（比对口径见 admin SpriteAlignWorkbench）。
 *
 * **NPC 与传送点共用这一份**（#1545）：两类点位的容器几何本来就逐项同构（100×170 锚点 0.5/0），
 * 挡位也必须同值 —— 各写一套迟早漂。别给它改名回 NPC 专属。
 */
const POINT_COLLIDER_SIZE = Size.ZERO.clone().set(100, 60);
const POINT_COLLIDER_OFFSET = Vec2.ZERO.clone().set(0, 30);

/**
 * 地图对象生成器（NPC 点位 / 传送点 / 复活点）
 *
 * ## 数据来源：服务端快照，不是 TMX（#672）
 *
 * #672 之前这两样都读 TMX 的 `npc` 对象组（`class=npc` / `class=revive`）。点位改成后台
 * 在图上点放之后，TMX 只剩瓦片与碰撞 —— 再读它就会出现「后台改了点位、客户端没变」
 * 这种无法解释的现象。现在读 `configs/game-config` 的 `maps` 表（`applyMapRows` 填的），
 * 那是 `GET /game-config` 的 `maps` 段。
 *
 * 传送点（#1502）同理：外观（素材 / 光效 / 缩放偏移）在服务端由模板摊平进 `maps[].teleports`，
 * 客户端不认识「传送点管理」那张表 —— 运营改模板 / 挪门，下次进游戏就变。
 *
 * ## 坐标是**世界坐标**，不再换算
 *
 * TMX 口径是左上角原点 + y 向下，进游戏要 `mapPointToWorld` 翻一次 y；服务端存的已经是
 * 世界坐标（`cy` 为负），所以这里**直接用**。少一次换算就少一处「差一个符号」的机会。
 *
 * ## 快照没到时会怎样
 *
 * `maps` 在 Loading 阶段就已填好（`#604` 缺段直接停在 Loading 重试），所以正常进图一定有值。
 * 万一没有（比如有人绕过 Loading 直接 openScene），这里 `warn` 并**不生成任何 NPC** ——
 * 挂一个猜出来的点位比没有更糟。
 */
export default class MapObjectSpawner {
  /** 这张图的 id（`resources/map/<id>` 与快照 `maps` 表的 key） */
  private mapId: string;
  /** 复活点世界坐标（快照里没有就是 null） */
  private revivePoint: Vec3 | null = null;

  constructor(mapId: string) {
    this.mapId = mapId;
  }

  /** 按快照生成全部 NPC 与传送点，并记录复活点 */
  spawnAll() {
    // 换图重建：清掉上一张图的点位寻路障碍登记（NPC + 传送点；旧节点随旧地图销毁，不能留引用）
    AutoBattle.clearStaticObstacles();
    const config = maps.get(this.mapId);
    if (!config) {
      console.warn(`[MapObjectSpawner] 地图 ${this.mapId} 的配置还没到，跳过 NPC 与复活点`);
      return;
    }
    // 传送点先入层：它是地面上的门，NPC 站上来时应该压住它
    this.spawnTeleports(config);
    for (const point of config.npcs) {
      this.spawnNpc(point.npcId, Vec3.ZERO.clone().set(point.x, point.y));
    }
    this.revivePoint = config.revive ? Vec3.ZERO.clone().set(config.revive.x, config.revive.y) : null;
  }

  /** 地图的复活点（世界坐标；这张图没设复活点时 null） */
  getRevivePoint() {
    return this.revivePoint;
  }

  /**
   * 按快照摆出这张图的全部传送点（#1502）
   *
   * 素材为空的放置直接跳过（服务端允许「先放门、素材以后再配」，那时没有可画的东西）；
   * 其余交给 `createTeleportNode` 建节点，**挡位与点击交互都与 NPC 完全一致**（#1545 / #1552）：
   * 同一个 `addObstacleCollider` 盒（100×60 贴脚底）+ 同一个寻路障碍登记 + 同一个
   * `TOUCH_END → 走近判定 → 走过去再触发` 链路。
   *
   * 为什么现在要挡：触发是「走近点一下」（弹窗白点 #1541 / 世界里点门 #1552），
   * 不再需要玩家站进门里；而没有任何挡位时，角色会与门重叠、A* 路径直接穿门而过，
   * 与 NPC 的物理表现对不上（用户口径：加与 NPC 相同的碰撞区域）。
   */
  private spawnTeleports(config: MapConfig) {
    for (const point of config.teleports) {
      if (!point.src) {
        console.warn(`[MapObjectSpawner] 传送点 #${point.id}（${point.label}）没有素材，跳过`);
        continue;
      }
      const teleportNode = GameUiHelper.createTeleportNode(point);
      // 挡位与调试显示：与 spawnNpc 逐项相同（碰撞盒 / 调试范围 / 寻路障碍），改一处必须同步另一处
      addObstacleCollider(teleportNode, POINT_COLLIDER_SIZE, POINT_COLLIDER_OFFSET);
      GameUiHelper.showColliderRange(teleportNode, point.label);
      // 先入层再定位（同 spawnNpc：无父节点时 setWorldPosition 写进去的是本地坐标）
      LayerManager.addToMapLayer(teleportNode);
      teleportNode.setWorldPosition(Vec3.ZERO.clone().set(point.x, point.y));
      // 点击换图（#1552）：与 NPC 同款 —— 已在走近半径内直接换图，不在范围内先走过去、进圈再换。
      // 此前只做了显示与挡位，世界里的门点上去等于点地面（走一段就停在盒子外），只能开小地图弹窗点白点。
      teleportNode.on(Node.EventType.TOUCH_END, () => this.interactTeleport(point), this);
      // 标记为「世界侧可交互对象」：按住门不触发走路、点门不清当前攻击目标（判据与 spawnNpc 同一套）
      markWorldInteractive(teleportNode);
      // 登记进寻路障碍（#1366 / #1545）：门是物理障碍但不在碰撞网格里，A* 会径直穿门格
      AutoBattle.registerStaticObstacle(teleportNode);
    }
  }

  /** 添加 NPC（节点主体由 GameUiHelper 生成，此处只负责放置与事件绑定） */
  private spawnNpc(id: string, position: Vec3) {
    const npc = npcs.get(id);
    if (!npc) {
      // 点位上写的 NPC 在 npcs 表里查不到：多半是管理端放了已下线的 NPC，跳过而不是画个空白节点
      console.warn(`[MapObjectSpawner] NPC ${id} 不在 npcs 表里，跳过`);
      return;
    }
    const npcNode = GameUiHelper.createNpcNode(npc);
    addObstacleCollider(npcNode, POINT_COLLIDER_SIZE, POINT_COLLIDER_OFFSET);
    // 碰撞范围显示（调试用，全部碰撞体共用一套开关）
    GameUiHelper.showColliderRange(npcNode, npc.label);
    // 先入层再定位：节点无父节点时 setWorldPosition 写进去的其实是本地坐标，
    // 一旦以后地图层不再位于世界原点（或地图节点挂到别处），顺序反了就会整体偏移
    LayerManager.addToActorSortLayer(npcNode);
    npcNode.setWorldPosition(position);
    ActorYSort.register(npcNode, 0, "npc");
    // 头顶任务标记（#396：! 可接 / ? 可交付；没有任务时整块隐藏）
    QuestNpcMarks.attach(npcNode, id);
    npcNode.on(
      Node.EventType.TOUCH_END,
      () => {
        this.interactNpc(id, npcNode);
      },
      this,
    );
    // 标记为「世界侧可交互对象」：按下它是交互（点开对话/传送），世界侧不接管成「按住走路」、
    // 点它也不清掉当前攻击目标（见 LayerManager.isPointOnWorldInteractive）。
    // 标记就打在这个挂了点击监听的节点上：判定范围与它的点击范围天然一致
    markWorldInteractive(npcNode);
    // 登记进寻路障碍（#1366 / #1545）：NPC 与传送点都是物理障碍但不在碰撞网格里，
    // A* 路径会径直穿过去，角色顶着障碍一直播走路动画 —— 寻路前把它们与怪物一起烙进网格
    // （登记在 AutoBattle，换图由下一次 spawnAll 开头清）
    AutoBattle.registerStaticObstacle(npcNode);
  }

  /**
   * NPC 点击交互：在可交互范围内直接触发（点 NPC 即一次「对话」（#396），失败静默，
   * 原有点击行为照旧）；不在范围内**不提示也不弹窗**，自动寻路走近，进入范围后再触发。
   *
   * 范围口径 = 服务端 talk 距离闸 `QUEST_NPC_RADIUS`（120px，`server/src/common/constants/quest.ts`）：
   * 走到位后 talk 必过闸，不会出现「自动走过去了还是提示太远」。
   */
  private interactNpc(id: string, npcNode: Node) {
    // 快照里没有这个 id 就不响应（配置没到齐时节点也不该存在，双保险）
    if (!npcs.get(id)) return;
    const fire = () => {
      // 点 NPC 统一走 QuestTalk：配了点击功能的直接开功能窗，没配的弹对话条
      // （talk 型任务进度靠这一发推进，两条路都发；路由见 QuestTalk.report）
      QuestTalk.report(id);
    };
    const npcPos = npcNode.getWorldPosition();
    const me = AutoBattle.getRolePosition();
    if (me && Math.hypot(me.x - npcPos.x, me.y - npcPos.y) <= POINT_INTERACT_RADIUS) {
      fire();
      return;
    }
    // 走过去再触发：目标点即 NPC 点位（占位是障碍，寻路会就近停在身边），进入范围圈即触发
    const accepted = AutoBattle.requestMoveToNear(
      Vec2.ZERO.clone().set(npcPos.x, npcPos.y),
      Vec2.ZERO.clone().set(npcPos.x, npcPos.y),
      POINT_INTERACT_RADIUS,
      fire,
    );
    // 主角未就绪（死亡等）：受理不了就退回直接触发，保持旧行为可用
    if (!accepted) fire();
  }

  /**
   * 传送点点击交互（#1552）：与点 NPC 同一条路径 —— 已在走近半径内**直接换图**；
   * 不在范围内先自动走过去、进圈再换（中途手动移动 / 新寻路取消）。
   *
   * 换图参数（去哪张图 + 落点）原样来自放置行；真正切图仍走 `MapTransition.changeOnMap`，
   * 服务端 `mapEnter` 是权威（等级 / 战力 / 容量 / 代价的判定不在客户端）。
   * 行为实现在 `ui/utils/map/teleportAction.ts`，与小地图弹窗点白点共用一份。
   *
   * 主角未就绪（死亡等）时静默 —— 与点 NPC 一致：世界里点 NPC 也不弹提示。
   */
  private interactTeleport(point: MapTeleportPoint) {
    useTeleportTarget({ wx: point.x, wy: point.y, toMapId: point.toMapId, toX: point.toX, toY: point.toY }, POINT_INTERACT_RADIUS);
  }
}
