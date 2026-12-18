import { isValid, Node, TiledMap, TiledMapAsset, UITransform, Vec3 } from "cc";
import LayerManager from "../../core/LayerManager";
import PreloadManager from "../../core/PreloadManager";
import DropManager from "../../core/DropManager";
import MonsterManager from "../../core/MonsterManager";
import OtherPlayerManager from "../../core/OtherPlayerManager";
import AutoBattle from "../../core/AutoBattle";
import StorageManager from "../../core/StorageManager";
import MapObjectSpawner from "./MapObjectSpawner";
import CollisionAreaSpawner from "./CollisionAreaSpawner";
import CombatChannel from "../../utils/net/CombatChannel";

/**
 * 地图组件（自身即地图节点）
 * 负责地图资源加载与复活点定位，地图对象（NPC/复活点）生成交给 MapObjectSpawner、
 * 碰撞区域（配置快照里的碰撞盒）生成交给 CollisionAreaSpawner。
 * 本类只从 TMX 拿瓦片与图层 —— 地图文件只做显示（#676）。
 * **怪物不在这里生成**（#581）：本类只登记「我在哪张图」(`sendWorldJoin`)，
 * 实例由服务端按 `map_spawn_areas` 播种、经 world 帧落到 MonsterManager —— 客户端没有
 * 「没有服务端也能刷怪」这条路径了（连离线都不刷：刷出来也结算不了）
 * 地图资源由 PreloadManager 统一加载：命中缓存时在构造器里同步挂 TiledMap 并生成对象，
 * 没命中才等那一份 Promise —— 避免「HUD 已显示、地图还没铺上」的黑屏空窗。
 */
export default class GameMap extends Node {
  /** 复活点世界坐标（服务端快照给了复活点且地图加载完成后才有值） */
  private reviveWorldPosition: Vec3 | null = null;
  /** 复活点就绪回调（由组合根注入主角的定位方法，见 setReviveHandler） */
  private reviveHandler: ((worldPosition: Vec3) => void) | null = null;
  /** 本图 id（configs/map 的 key；进图播种 worldJoin 带它） */
  private onMapId: string;

  constructor() {
    super("map");
    const role = StorageManager.findOnlineRole();
    this.name = `map_${role.onMap}`;
    this.onMapId = role.onMap;
    // 清空上一张地图的怪物、掉落物与远端玩家（#324：互见的演出节点不跨图）
    MonsterManager.reset();
    DropManager.reset();
    OtherPlayerManager.reset();
    LayerManager.clearMapLayer();
    // Loading / 预加载阶段已经把 TMX 载好时**同步**挂图：进图首帧就有地面，
    // 不再多等一个 await（HUD 已显示、地图还没铺上 = 那一下黑屏）。
    // 没命中缓存则走异步补载，且与预加载共享同一个 Promise，不会重复发请求。
    const cached = PreloadManager.cachedMapAsset(this.onMapId);
    if (cached) this.applyMapAsset(cached);
    else void this.loadMap(this.onMapId);
  }

  /**
   * 异步补载地图（仅当预加载还没到位）
   * 与 PreloadManager.preloadGame 共用 loadMapAsset：地图一到就挂，不必等后面几十个帧动画目录。
   */
  private async loadMap(mapId: string) {
    const mapAsset = await PreloadManager.loadMapAsset(mapId);
    // 等待期间场景可能已被切走/销毁，别把地图挂到失效节点上
    if (!isValid(this)) return;
    this.applyMapAsset(mapAsset);
  }

  /** 资源到位后一次性挂图：组件、图层锚点、地图对象与落点定位都在同一帧完成 */
  private applyMapAsset(mapAsset: TiledMapAsset) {
    // 重复初始化时先移除旧组件
    this.getComponent(TiledMap)?.destroy();
    // 原点 = 地图左上角（#566）：锚点取 (0,1)，瓦片就铺在 x∈[0,W]、y∈[-H,0] ——
    // 于是 Tiled 坐标只用把 y 取反，不再需要「减半宽、翻半高」的偏移（见 MapPointMath）。
    // **必须在 tmxAsset 赋值之前设**：引擎在赋值那一刻同步 `_buildLayerAndGroup()` → `_syncAnchorPoint()`，
    // 按当时的锚点算好每个图层节点的锚点与 leftDownToCenter（瓦片顶点的平移量）；
    // 赋值之后再改，只会改到本节点，图层仍按旧锚点绘制 —— 表现是「地图整体偏移半张图」。
    const transform = this.getComponent(UITransform) ?? this.addComponent(UITransform);
    transform.setAnchorPoint(0, 1);
    const tiledMap = this.addComponent(TiledMap);
    tiledMap.tmxAsset = mapAsset;
    // 建完图必须让每个图层补算一次自己的锚点偏移（TiledLayer.leftDownToCenter）——漏了就是**整屏黑**：
    // 图层只在 onEnable 里注册 ANCHOR_CHANGED 监听，而此刻地图节点还没进场景（addToMapLayer 在下面），
    // 建图时图层未启用 → 地图 `_syncAnchorPoint()` 改锚点时没人接事件 → leftDownToCenter 停在按默认锚点
    // 0.5 算的 (W/2, H/2)，瓦片照旧铺在中心；而坐标换算已按左上角把角色送到 (x, -y)（0 号图复活点
    // 4100,4736 → 4100,-4736），那个点正好在「错位的图」之外。手动改一次锚点之所以能看见，就是补上了这次重算。
    for (const layer of tiledMap.getLayers()) {
      (layer as unknown as { _syncAnchorPoint(): void })._syncAnchorPoint();
    }
    // 关闭引擎的瓦片裁剪（TiledMap.enableCulling 默认 true）——这是「传送后整张地图一片黑、动一下才恢复」的根因：
    // 裁剪范围（可见瓦片行列）由 TiledLayer.updateCulling 在「相机节点 TRANSFORM_CHANGED」时**同步**重算，
    // 而它用的是相机视图矩阵（camera.screenToWorld），此刻矩阵还没跟上本帧的位置变化（引擎自己也把首次裁剪
    // 延后一帧，注释即 "delay 1 frame, since camera's matrix data is dirty"）。
    // 于是瞬移/传送这种跨屏跳变会把裁剪范围算成**跳变前**的位置 → 目标区域整片瓦片不在裁剪矩形内，不渲染（黑屏）；
    // 之后再移动一下（相机再次变化）才重算出正确范围，画面才恢复。
    // 引擎文档亦写明「瓦片地图采用了摄像机的话需要手动关闭裁剪，否则渲染会出错」，本工程相机正是跟随角色移动的。
    // 代价可忽略：本工程地图为 2 层 64×64（每层 4096 格，共 1 个批次/层），关闭后每帧全量提交，
    // 屏幕外的格子在裁剪阶段被丢弃，实测开销远小于「传送后黑屏」的体验损失。
    tiledMap.enableCulling = false;
    LayerManager.addToMapLayer(this);
    // 按服务端快照的 NPC 点位生成 NPC（碰撞区与 NPC 的碰撞范围显示都在生成流程内完成）
    const objectSpawner = new MapObjectSpawner(this.onMapId);
    objectSpawner.spawnAll();
    // 按快照里的碰撞盒生成静态碰撞体（#676 起 TMX 里已经没有 collision 对象组）
    new CollisionAreaSpawner(this.onMapId).spawnAll();
    // 进图登记（#35 / #493）：**无条件**发，且要在任何「通道是否在线」的判断之前 ——
    // RealtimeClient.start() 是异步的（取票据 → 握手 → welcome），建图常常比它快；
    // sendWorldJoin 内部先记 lastJoin 再发，未连接时发送是 no-op，连上后 welcome 会补发。
    // 怪物实例由服务端播种并以 world 帧回来（MonsterManager.applyWorldState），这里不生成任何怪。
    CombatChannel.sendWorldJoin(this.onMapId);
    // 自动战斗的寻路网格以这张地图为基准（换图后旧网格作废，挂机目标重新选取）
    AutoBattle.setMap(this as Node, this.onMapId);
    // 定位优先级（#1541 / #1812）：
    // ① 本次换图的显式落点（传送门 `toX/toY`、回城石复活点；取走即清，不会留到下次）；
    // ② 服务端记下的上次落点（仅同图、坐标有限 —— 老档 / 跨图 / 脏数据一律不算）；
    // ③ 该图复活点。显式落点优先，避免持久坐标盖掉运营配的传送目的地。
    const landing = StorageManager.consumeMapLanding();
    const restored = this.restoredPosition();
    this.goToRevivePoint(
      landing ? Vec3.ZERO.clone().set(landing.x, landing.y, 0) : (restored ?? objectSpawner.getRevivePoint()),
    );
  }

  /**
   * 注册复活点定位回调（组合根创建主角后调用）
   * 地图资源是异步加载的，而主角在地图构造之后创建，「谁后就绪谁触发」：
   * 地图已就绪时注册即立刻回调一次，避免地图先加载完导致定位丢失
   * @param handler 复活点世界坐标的接收者（主角的传送方法）
   */
  setReviveHandler(handler: (worldPosition: Vec3) => void) {
    this.reviveHandler = handler;
    if (this.reviveWorldPosition) handler(this.reviveWorldPosition);
  }

  /**
   * 回到复活点（安全复活）：把主角传送到当前地图的复活点
   * 进入地图时已定位过一次（setReviveHandler 的立即回调），死亡后选「安全复活」时再次触发
   * 地图未标复活点时不做任何事（不移动）
   */
  revive() {
    if (!this.reviveWorldPosition) return;
    this.reviveHandler?.(this.reviveWorldPosition);
  }

  /**
   * 服务端记下的上次落点（#1812）
   *
   * 只在「同图 + 有限坐标」时采用：跨图的旧落点不能把人放到这张图上，
   * 老档没有字段 / 脏数据则回落复活点。这里不做碰撞夹取 —— 坐标进存档前已经过
   * 服务端位移仲裁；地图改版后万一落在障碍里，下一条被接受的 pos 帧会纠正。
   */
  private restoredPosition(): Vec3 | null {
    const last = StorageManager.findOnlineRole()?.lastPosition;
    if (!last || last.mapId !== this.onMapId) return null;
    if (!Number.isFinite(last.x) || !Number.isFinite(last.y)) return null;
    return Vec3.ZERO.clone().set(last.x, last.y, 0);
  }

  /**
   * 前往复活点：把快照给的复活点（世界坐标）交给主角
   *
   * #672 起复活点由管理端在地图上点放（`maps.revive_cx/cy`），快照下发时已经是世界坐标，
   * 这里**不再换算**（TMX 那条 `mapPointToWorld` 的路随点位一起下架了）。
   * 地图没设复活点时只提示、不打断后续流程（否则会连带阻断地图对象生成）
   * @param reviveWorld 复活点世界坐标，没有复活点时为 null
   */
  private goToRevivePoint(reviveWorld: Vec3 | null) {
    if (!reviveWorld) {
      console.warn(`${this.name} 没有复活点：在管理端「地图管理 → 设复活点」里点一下，保存即时生效`);
      return;
    }
    this.reviveWorldPosition = reviveWorld;
    this.reviveHandler?.(this.reviveWorldPosition);
  }
}
