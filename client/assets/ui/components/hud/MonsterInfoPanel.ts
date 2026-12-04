import { instantiate, isValid, Node, Prefab } from "cc";
import MonsterManager from "../../core/MonsterManager";
import MonsterInfoPanelView from "./MonsterInfoPanelView";

/**
 * 怪物信息面板组件（自身即容器节点，位于 UI 中间顶部）
 * 动态创建：选中怪物时由创建器（RoleUIManager 注入）new 出来，取消选中或目标失效时由 RoleUIManager 销毁
 * 展示内容：底板 + 左侧头像框（帧随怪物变）+ 名称 + 等级 + 血量（矢量血条）+ 血量文字
 *
 * 版式只有一份在 `ui/prefabs/hud/MonsterInfoPanel.prefab`（#1632 批 3 / #1913 全量 prefab 化）：
 * 根定位（屏幕上方居中）、底板 / 名称 / 等级 / 血条槽 / 血量文字 / 头像框全在 prefab，
 * 换目标只改文案、液面与头像帧（不再清空重建）。缺注入或缺件时面板空置并告警
 * （与 MessageLog 同口径：缺件只该少一个 HUD 件，不该崩进不去游戏）；
 * 旧「每次全量重建」路径已退役（#1913）。
 */
export default class MonsterInfoPanel extends Node {
  /** 由 Game 场景在 start 时注入（同其它 HUD 固定件口径，不走 resources.load） */
  private static prefab: Prefab | null = null;
  public static setPrefab(prefab: Prefab | null): void {
    MonsterInfoPanel.prefab = prefab;
  }

  /** prefab 路径的外观零件（缺注入时是 null） */
  private view: MonsterInfoPanelView | null = null;
  /** 当前选中的怪物节点 */
  private target: Node | null = null;

  constructor(target: Node) {
    super("monster_info");
    // 宿主只是动态创建的容器：位置（0/484）与尺寸真相都在 prefab 实例上，代码不再定位/定尺寸
    this.view = MonsterInfoPanel.mount(this);
    this.select(target);
  }

  /** 挂 prefab；缺注入 / 缺件返回 null（面板空置并告警，不再退回代码绘制） */
  private static mount(host: Node): MonsterInfoPanelView | null {
    const prefab = MonsterInfoPanel.prefab;
    if (!prefab) {
      console.warn("[monster-info] prefab 未注入：请确认 Game 场景的 monsterInfoPanelPrefab 字段已绑定");
      return null;
    }
    const instance = instantiate(prefab) as Node;
    const view = instance.getComponent(MonsterInfoPanelView);
    if (!view || !view.isComplete()) {
      console.warn("[monster-info] prefab 缺 MonsterInfoPanelView 或零件未绑，面板保持空置");
      instance.destroy();
      return null;
    }
    host.addChild(instance);
    return view;
  }

  /** 切换展示的怪物（同一面板复用），只填文案、液面与头像帧，静态件不重建 */
  select(target: Node) {
    this.target = target;
    const monster = isValid(target) ? MonsterManager.getMonsterData(target) : null;
    if (!monster || !this.view) return;
    this.view.setMonster(monster.label, `${monster.level} 级`, `${monster.hp} / ${monster.maxHp}`, monster.hp / monster.maxHp);
    // 头像帧随怪物变（几何/描边在 prefab，运行时只换 spriteFrame）
    this.view.setAvatar(monster.icon);
  }

  /** 面板节点是否仍存活（Node 子类无 node 属性，供管理器校验并清理引用） */
  isValidNode(): boolean {
    return isValid(this);
  }

  /**
   * 每帧刷新血量
   * @returns 是否仍需显示：返回 false 表示选中目标已死亡/移除，面板将被销毁
   */
  update(): boolean {
    if (!this.target || !isValid(this.target)) return false;
    const monster = MonsterManager.getMonsterData(this.target);
    if (!monster) return false;
    this.view?.setHp(monster.hp / monster.maxHp, `${monster.hp} / ${monster.maxHp}`);
    return true;
  }
}
