import type { WorldMonster } from "../world-monster";

/**
 * 一个 Room = 「一份跑起来的世界」（#809）
 *
 * 改造前这些字段是 `WorldService` 里五个平行的 `Map<"zone:map", …>`（怪物表 / 观看者 /
 * 无人时刻 / 发牌序号 / 裁剪宽限期）。它们**本来就应该是一份东西** —— 拆成五个 Map 的
 * 直接后果是：任何一处新增字段都要记得在「加载 / 卸载 / 代际作废 / 重载」四个地方同步
 * 增删，漏一个就是「内存里有这间房、序号却从 1 重来」这类脏状态。收进一个对象之后
 * 生命周期只有一个入口（`RoomManager.ensure` / `destroy`）。
 *
 * **slot 三种形态**见 `common/utils/room-key.util`：`"0"` 公共线 / `"1"..` 分线 /
 * `"i<seq>"` 副本。第③刀只产出 `"0"`，但字段与键一次到位。
 */
export interface Room {
  /** `<zoneId>:<mapId>:<slot>`（`room-key.util` 是唯一生成处） */
  roomId: string;
  zoneId: number;
  mapId: string;
  slot: string;
  /** 实例表（权威状态本体；内存形态，落盘见 WorldMonsterRow） */
  monsters: Map<string, WorldMonster>;
  /** 正在看这间房的账号（广播与空闲回收的唯一依据） */
  viewers: Set<string>;
  /** 变成无人观看的时刻（毫秒）；有人看时为 null */
  emptySince: number | null;
  /** 发牌序号（instanceId 的 `_n` 段；加载时从库里最大值续起，重启不重号） */
  seq: number;
  /**
   * 密度裁剪的宽限期截止时刻（毫秒）
   *
   * 合并区会把源区实例整批改牌搬进目标区（24 只 > 目标 12 只）。那是**一次搬迁**，
   * 不是「配置改小了」—— 立刻裁掉一半等于把源区那份世界状态扔掉。宽限期内不裁。
   */
  trimGraceUntil: number;
  /**
   * 每个刷怪区的下一个刷新检查点（毫秒；#1559）
   *
   * 键是 `map_spawn_areas.id`。房间加载 / 重播时初始化成「下一个未来点」，
   * 所以 9:40 启动不会立刻刷一次，间隔 1 小时就等 10:00。
   */
  refreshAt: Map<string, number>;
  /** 容量（`map_rules.max_players_per_room`，0 = 不限）；第③刀只记录，不据此拒人 */
  capacity: number;
  /**
   * 固定怪物房（副本地图上的副本房）
   *
   * true = 本房按副本地图（`maps.type = DUNGEON`）的刷怪区一次铺满、数量固定：不刷新 / 补缺 /
   * 裁剪（`refreshSpawnAreas` / `alignTrim` 直接跳过），死亡不重生（怪物带 `noRespawn`）。
   * 其它图上手开的测试场仍是 false，沿用普通地图刷怪区那套（刷新 / 重生照旧）。
   */
  fixedMonsters: boolean;
  /**
   * 上一次「空房低频 tick」的时刻（毫秒；#1001）
   *
   * 只对**空房**有意义：#1559 起空房也跑定时刷新与裁剪（地图常驻），这个时刻只节制
   * 「旧式逐只重生」（没有归属区的老实例）—— 配了 `simulateWhenEmpty` 的图按
   * `EMPTY_ROOM_TICK_MS` 推进一次。放房间上而不是全局一个计时器：每间房的节拍互不相干，
   * 一张图的开线 / 卸载不该牵动别的图。
   */
  lastEmptyTickAt: number;
}


/**
 * 这间房是否已满（容量 0 = 不限）
 *
 * **第③刀不据此拒人** —— 分线还没做，满了也没有第二条线可去，按它拒人就是把玩家
 * 挡在门外。真正拒人属于第④刀（`mapEnterResult{ reason:"full" }`）。
 */
export function roomIsFull(room: Room): boolean {
  return room.capacity > 0 && room.viewers.size >= room.capacity;
}

