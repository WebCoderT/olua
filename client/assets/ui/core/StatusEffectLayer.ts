import { isValid, Node } from "cc";
import { statusEffect } from "../../configs/game-config";
import type { SkillEffectConfig } from "../../types/skill";
import AnimationHelper from "../helpers/AnimationHelper";
import GameUiHelper from "../helpers/GameUiHelper";
import LayerManager from "./LayerManager";

/**
 * 身上特效挂载层（#1978 从 StatusManager 抽出）
 *
 * 一段**持续型**特效（loop 一直循环 / hold_last 播完停尾帧）挂在某个节点身上：
 * 每帧跟随宿主移动、按宿主朝向取记录里的 8 向偏移、`layer` 决定压脚下还是盖身上。
 *
 * **主角与远端玩家共用这一份**：主角的状态身上光 / 贵族常驻特效走 StatusManager（静态单例，
 * owner 是主角），远端玩家的同一套外显走 OtherPlayerManager 每视图一份实例 ——
 * 装载、挂点、朝向偏移、跟随只有这一段代码，不存在「主角一套、别人一套」的漂移
 * （与 #383 外观装配同一条纪律）。
 *
 * 槽位（slot）由调用方命名：主角用状态 id 与 `__noble_effect`，远端玩家同样式。
 * `apply(slot, null)` = 摘掉该槽；记录没变且节点健在时复用在播的特效（不闪）。
 */
export default class StatusEffectLayer {
  /** 在播的特效（槽位 -> 节点 + 记录 + 当前挂点 + 是否挂在角色节点内） */
  private effectNodes = new Map<
    string,
    { node: Node; record: SkillEffectConfig; offsetX: number; offsetY: number; direction: number; inRole: boolean }
  >();
  /** 特效跟随的宿主节点（组合根注入；特效节点在特效层，不能直接挂在宿主下） */
  private owner: Node | null = null;
  /**
   * 宿主当前朝向（参数是 `configs/animation.directions` 的下标）
   *
   * 记录的 8 向偏移按当前朝向取值 —— 写死取下标 0 会让朝下站着的人身上的光整体偏几十像素。
   */
  private facing: () => number = () => 0;

  constructor(owner: Node | null = null, facing: () => number = () => 0) {
    this.owner = owner;
    this.facing = facing;
  }

  /** 换宿主（换图重建角色节点后调用；旧特效节点已随场景销毁，这里只换跟随目标） */
  setOwner(node: Node | null) {
    this.owner = node;
  }

  /** 换朝向读取器（立刻按新朝向重摆一遍，免得第一帧还有一条按旧朝向摆着的特效） */
  setFacingProvider(getter: () => number) {
    this.facing = getter;
    for (const entry of this.effectNodes.values()) this.applyOffset(entry);
  }

  /**
   * 挂 / 换 / 摘一个槽位的特效
   *
   * - `record = null`：摘掉（没配特效 / 降档 / 配置删了）；
   * - 记录与在播的完全一致且节点健在：复用（重复刷新不闪）；
   * - 否则重建。资源空串按没配处理（引用的记录被删时安静跳过）。
   */
  apply(slot: string, record: SkillEffectConfig | null) {
    if (!record || !record.resource) {
      this.destroyEffect(slot);
      return;
    }
    const same = JSON.stringify(record) === JSON.stringify(this.recordOf(slot));
    if (same && this.effectNodes.has(slot)) return;
    this.destroyEffect(slot);
    const node = GameUiHelper.createSkillEffect(`status_effect_${slot}`);
    // 自身特效一律挂在角色节点里（BasicRole），跟角色一起参与 Y 排序、随节点移动，
    // 不再走全局 EffectLayer / EffectUnderLayer —— 只有旧 prefab 没槽位时才回落到图层。
    let inRole = false;
    if (record.layer === "under") {
      const anchor = this.effectUnderSlot();
      if (anchor) { anchor.addChild(node); inRole = true; }
      else LayerManager.addToEffectUnderLayer(node);
    } else {
      const anchor = this.effectSlot();
      if (anchor) { anchor.addChild(node); inRole = true; }
      else LayerManager.addToEffectLayer(node);
    }
    const scale = record.scale > 0 ? record.scale : 1;
    node["setScale"](scale, scale, 1);
    // 挂点一次算好（不用「先填 0 再立刻重算」）：朝向取不到就按记录的第 0 组兜底
    const entry = { node, record, inRole, ...this.offsetOf(record, this.facing()) };
    this.effectNodes.set(slot, entry);
    // 先摆到宿主当前位置，加载完成前不至于出现在原点
    this.followOwner(entry);
    AnimationHelper.loadFramesForEffect(record.resource, record.action).then((frames) => {
      // 场景可能已切换 / 槽位可能已被替换：节点失效就不再装载
      if (!isValid(node) || this.effectNodes.get(slot)?.node !== node) {
        if (isValid(node)) node.destroy();
        return;
      }
      if (!frames.length) {
        node.destroy();
        return;
      }
      // 持续表现不自行销毁（lifeSeconds 传 0）：
      // - loop：一直循环（护体光这类）
      // - hold_last：播一遍停在尾帧（脉冲类）
      // - once：技能侧是「播完即销毁」，在持续槽位上等于「亮一下就没了」→ 按停尾帧处理
      const frameRate = statusEffect.frameRate > 0 ? statusEffect.frameRate : 12;
      const clipSeconds = frames.length / frameRate;
      const mode = record.playMode === "loop" ? "loop" : "hold_last";
      AnimationHelper.playFramesWithMode(`status_effect_${slot}`, node, frames, mode, clipSeconds, 0);
    });
  }

  /** 每帧驱动：朝向变了换一组偏移；挂图层的还要跟随宿主世界坐标（挂角色内的自动跟随） */
  tick() {
    if (this.effectNodes.size) {
      const position = this.owner && isValid(this.owner) ? this.owner.getWorldPosition() : null;
      for (const entry of this.effectNodes.values()) {
        if (!isValid(entry.node)) continue;
        if (!this.applyOffset(entry) && !position) continue;
        if (entry.inRole) {
          // 挂在角色节点内：本地坐标 = 相对角色原点的偏移，父节点移动自动跟随
          entry.node.setPosition(entry.offsetX, entry.offsetY, 0);
        } else if (position) {
          // 回落全局图层：按世界坐标跟随
          entry.node.setWorldPosition(position.x + entry.offsetX, position.y + entry.offsetY, position.z);
        }
      }
    }
  }

  /** 摘掉全部特效（换图 reset / 远端玩家离场） */
  destroyAll() {
    for (const slot of Array.from(this.effectNodes.keys())) this.destroyEffect(slot);
  }

  /** 当前槽位在播的记录（「没变就不重建」的判据；没挂返回 null） */
  private recordOf(slot: string): SkillEffectConfig | null {
    return this.effectNodes.get(slot)?.record ?? null;
  }

  private destroyEffect(slot: string) {
    const entry = this.effectNodes.get(slot);
    this.effectNodes.delete(slot);
    if (entry && isValid(entry.node)) entry.node.destroy();
  }

  /**
   * 挂点 = 全局基准（`configs/effect` 的 `statusEffect.offset`）+ 记录里该朝向的偏移
   *
   * 记录是技能特效库里的那一行，状态侧没有自己的偏移列 —— 同一套特效在技能伴随
   * 与状态身上摆的是同一个位置。
   */
  private offsetOf(record: SkillEffectConfig, direction: number) {
    const offset = record.offsets[direction] ?? { x: 0, y: 0 };
    return {
      offsetX: statusEffect.offset.x + (Number(offset.x) || 0),
      offsetY: statusEffect.offset.y + (Number(offset.y) || 0),
      direction,
    };
  }

  private applyOffset(entry: { record: SkillEffectConfig; offsetX: number; offsetY: number; direction: number }): boolean {
    const direction = this.facing();
    if (direction === entry.direction) return false;
    const next = this.offsetOf(entry.record, direction);
    entry.direction = next.direction;
    entry.offsetX = next.offsetX;
    entry.offsetY = next.offsetY;
    return true;
  }

  /** 脚下特效槽：BasicRole.prefab 里的空节点，渲染顺序排在身体之前 */
  private effectUnderSlot(): Node | null {
    if (!this.owner || !isValid(this.owner)) return null;
    return this.owner.getChildByName("effect_under_slot") ?? this.owner;
  }

  /** 身上特效槽：BasicRole.prefab 里的空节点，渲染顺序排在身体之后（盖在角色身上） */
  private effectSlot(): Node | null {
    if (!this.owner || !isValid(this.owner)) return null;
    return this.owner.getChildByName("effect_slot");
  }

  private followOwner(entry: { node: Node; offsetX: number; offsetY: number; inRole: boolean }) {
    if (!this.owner || !isValid(this.owner) || !isValid(entry.node)) return;
    if (entry.inRole) {
      // 挂在角色内：本地坐标 = 相对角色原点的偏移
      entry.node.setPosition(entry.offsetX, entry.offsetY, 0);
    } else {
      const position = this.owner.getWorldPosition();
      entry.node.setWorldPosition(position.x + entry.offsetX, position.y + entry.offsetY, position.z);
    }
  }
}
