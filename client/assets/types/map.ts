import { Vec3 } from "cc";

// npc接口
export interface NPC {
  // 名称
  label: string;
  // 地址
  src: string;
  // 放大倍率
  scale?: Vec3;
  // 位置
  position?: Vec3;
  // 点击事件
  onClick?: Function;
}

/**
 * NPC 数据条目（configs/npc 的 npcData）
 * id 只做关联（服务端 map_npcs / 掉落 / 任务里都用它），不参与数值计算
 */
export interface NpcData extends NPC {
  /** NPC 编号（唯一） */
  id: string;
  /** 入口功能绑定（#1369：'' = 没绑；title 称号 / soul 战魂 / rank 军衔 —— 点击直开对应弹窗） */
  feature: string;
  /** 对话文案（来自快照 npcs.dialog；openDungeon 点时先显示它，talk 回来再刷新） */
  dialog: string;
  /** feature = 'openDungeon' 时关联的副本定义 id（其余功能为空串） */
  dungeonId: string;
}

/** 地图编号
 *
 * **不再是一串字面量联合类型**（#573）：地图清单的真相是服务端下发的配置
 * （行由资源清单 seed 出来）。客户端要是还枚举着 "0".."10"，加一张图就得改客户端代码 +
 * 重打包 —— 那正是这次搬迁要去掉的东西。这里只是 `resources/map/<id>/<id>.tmx` 的目录名。
 */
export type MapId = string;

/** NPC 点位（世界坐标：#672 起由管理端在地图上点放） */
export interface MapNpcPoint {
  /** NPC id（`npcs` 表的主键） */
  npcId: string;
  /** 世界坐标 x（原点 = 地图左上角） */
  x: number;
  /** 世界坐标 y（y 轴向上，故为负） */
  y: number;
}

/** 复活点（世界坐标；一张图最多一个） */
export interface MapRevivePoint {
  x: number;
  y: number;
}

/**
 * 地图上的一处传送点（#1502：外观在服务端摊平，客户端不查模板表）
 *
 * 坐标是世界坐标（原点 = 地图左上角、y 轴向上故为负），进图直接摆节点。
 * `posX / posY` 只是外观微调（模板上的偏移），**门开在哪由 `x / y` 决定** ——
 * 别把偏移算进触发点，那是两件事。
 *
 * `toMapId / toX / toY` 随快照一起下来、但目前客户端只有「看得见」这一半在等服务端拍板
 * （踩上去触发换图还没接，docs/19 §9.13），渲染只用到外观与坐标。
 */
export interface MapTeleportPoint {
  /** 放置 id（同一张图内唯一，服务端分配的行 id） */
  id: string;
  /** 显示名（运营填的「东门」「西门」这类） */
  label: string;
  /** 传送点世界坐标 x */
  x: number;
  /** 传送点世界坐标 y（为负） */
  y: number;
  /** 目标图 id（踩上去要去的那张图） */
  toMapId: string;
  /** 落点世界坐标 x */
  toX: number;
  /** 落点世界坐标 y */
  toY: number;
  /** 素材图集目录（resources 相对路径，如 teleport/00003；空串 = 不画） */
  src: string;
  /** 附加光效图集路径（空串 = 不播） */
  effect: string;
  /** 横向缩放（1 = 原尺寸） */
  scaleX: number;
  /** 纵向缩放 */
  scaleY: number;
  /** 相对点位的横向偏移（像素） */
  posX: number;
  /** 相对点位的纵向偏移（像素） */
  posY: number;
}

/**
 * 刷怪区（世界坐标；#1778 起带名字与宽高）
 *
 * 地图弹窗要画「这块地的四个角」和中心两行字（区域名 + 该区怪物等级），所以需要 `w` / `h`；
 * 名字是运营在管理端填的 `map_spawn_areas.name`（同图唯一）。
 *
 * **仍然不含数量与刷新间隔**：怪物实例由服务端按区域播种，客户端只收结果（`world` 帧）。
 * 等级也不在这里 —— 由 `monsterKey` 去 `monsterRuntime` 查（与怪物头顶同一个来源）。
 */
export interface MapSpawnAreaPoint {
  monsterKey: string;
  /** 区域名（管理端填的，地图上第一行文字；空串 = 老数据，显示怪物名兜底） */
  name: string;
  cx: number;
  cy: number;
  /** 区域宽（世界坐标） */
  w: number;
  /** 区域高（世界坐标） */
  h: number;
}

/**
 * 碰撞多边形（世界坐标；#676 起由管理端绘制，#1190 起从矩形升级为多边形）
 *
 * **可以超出地图边界**：每张图四面围墙本来就画在图外（`x = -64`、宽 8320），
 * 那是「把玩家关在图里」的手段 —— 别在下游加「在不在图内」的过滤，那会让围墙失效、
 * 玩家直接走出去。
 */
/**
 * 碰撞多边形（#1190：从矩形升级为任意简单多边形）
 *
 * `points` 是顶点序列 `[x, y][]`（服务端快照原样下发，世界坐标：原点 = 地图左上角、
 * y 轴向上故 y 为负；按绘制顺序、首尾自动闭合、不自交 —— 服务端入库时已校验）。
 * 客户端两处读：生成静态物理碰撞体（`CollisionAreaSpawner`）、自动战斗的静态障碍（A* 烙格）。
 */
export interface MapCollisionPolygon {
  /** 顶点序列 [x, y][]（世界坐标） */
  points: Array<[number, number]>;
}

/**
 * 地图的玩法配置 + 点位（**运行时**填充）
 *
 * ⚠ 客户端不存这些值的出厂数据（#573 之前它们写在 `configs/map.ts` 的 mapData 里）。
 * 进游戏时 `ConfigLoader` 拉 `gameConfig.snapshot`，由 `configs/apply-snapshot` 按 id
 * 覆写进 `configs/map` 的运行时表；资源路径不在其中（由 `mapSrcOf` 按目录约定拼）。
 *
 * 点位与碰撞盒（`npcs` / `revive` / `spawnAreas` / `collisions`）也一样：#672 / #676 起
 * TMX 不再是它们的来源（地图文件里已经没有对象组了），后台改完下次进图就生效
 * （正在图里的人要换图 / 重进）。
 */
export interface MapConfig {
  /** 客户端资源路径（#1401）：出厂图 = map/<id>/<id>，派生图指向来源 TMX 目录；mapSrcOf 读它 */
  src: string;
  /** 地图名称（传送弹窗 / 小地图 / 预览图标题都读它） */
  label: string;
  /** 类型码（"0" 安全 / "1" 野外；#1177 收敛） */
  type: string;
  /** 类型名（服务端拼好的显示文案，客户端不再自己维护一份码表） */
  typeLabel: string;
  /** 进入所需等级（0 = 不限；门槛只剩这一项，#1177 删了战斗力 / 战魂阶） */
  level: number;
  /** 是否出现在传送 NPC 的地图传送弹窗里（运营在管理端「玩法配置」勾选；false = 弹窗不显示） */
  allowTeleport: boolean;
  /** NPC 点位（坐标已是世界坐标，进图直接摆节点） */
  npcs: MapNpcPoint[];
  /** 复活点（null = 这张图没有：进图不定位、死亡不在这张图复活） */
  revive: MapRevivePoint | null;
  /** 刷怪区中心（只给小地图标名字，不含尺寸与数量） */
  spawnAreas: MapSpawnAreaPoint[];
  /** 传送点（#1502：外观与坐标都由服务端下发；空数组 = 这张图没有） */
  teleports: MapTeleportPoint[];
  /** 碰撞盒（静态碰撞体 + 自动战斗的静态障碍都用它；空数组 = 这张图没有阻挡） */
  collisions: MapCollisionPolygon[];
  /**
   * 单房间人数上限（#812；0 = 不限）
   *
   * 传送弹窗显示 `23/30` 的分母。**人数那一半还没有**：真实在线人数要等服务端给出
   * 「每张图当前几人」，那是分线（#1000）的活 —— 在此之前这个值只用来显示上限。
   */
  maxPlayersPerRoom: number;
  /** 分线数量（#812；1 = 不分线）。决定要不要显示「换线」入口（真正的开线逻辑在 #1000） */
  maxChannels: number;
  /** 传送花费（#812；0 = 免费）。**只用于提前提示**，扣款以服务端为准（#1001） */
  transferCostMoney: number;
}
