import { isValid, Node, Prefab } from "cc";
import GameUiHelper from "../../helpers/GameUiHelper";
import MonsterManager from "../../core/MonsterManager";
import OtherPlayerManager from "../../core/OtherPlayerManager";
import { roleLevelText } from "../../core/role-level-text";
import { isSelectableTargetAlive } from "../../core/target-validity";
import { getText } from "../../../configs/texts";
import MonsterInfoPanelView from "./MonsterInfoPanelView";

/**
 * 怪物信息面板组件（自身即容器节点，位于 UI 中间顶部）
 * 动态创建：选中怪物时由创建器（RoleUIManager 注入）new 出来，取消选中或目标失效时由 RoleUIManager 销毁
 * 展示内容：底板 + 左侧头像框（帧随目标变）+ 名称 + 等级 + 血量（矢量血条）+ 血量文字
 *
 * 目标有两种（#2131 起）：怪物（读 `MonsterManager` 的实例数据）与**远端玩家**（读互见视图
 * `OtherPlayerManager.infoOfNode`）。玩家的等级走全客户端统一的显示串（`roleLevelText`，
 * 形如 `0转15级[15级]`），血量取互见帧的 hp / maxHp；头像按性别取默认图（互见帧不带职业，
 * 重开条件见 `infoOfNode` 的注释）。存活判据与选中状态 / 光圈 / 自动战斗共用一处
 * （`ui/core/target-validity`）—— 只认怪物数据的话，点人选中一帧就被清掉（#2131 的根因）。
 *
 * 版式只有一份在 `ui/features/map-world/MonsterInfoPanel.prefab`（#1632 批 3 / #1913 全量 prefab 化）：
 * 根定位（屏幕上方居中）、底板 / 名称 / 等级 / 血条槽 / 血量文字 / 头像框全在 prefab，
 * 换目标只改文案、液面与头像帧（不再清空重建）。缺注入或缺件时面板空置并告警
 * （缺件只该少一个 HUD 件，不该崩进不去游戏）；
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
  /** 当前选中的目标节点（怪物或远端玩家） */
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
    const instance = GameUiHelper.mountPrefabRoot(prefab);
    if (!instance) return null;
    const view = instance.getComponent(MonsterInfoPanelView);
    if (!view || !view.isComplete()) {
      console.warn("[monster-info] prefab 缺 MonsterInfoPanelView 或零件未绑，面板保持空置");
      instance.destroy();
      return null;
    }
    host.addChild(instance);
    return view;
  }

  /** 切换展示的目标（同一面板复用），只填文案、液面与头像帧，静态件不重建 */
  select(target: Node) {
    this.target = target;
    if (!this.view || !isValid(target)) return;
    const monster = MonsterManager.getMonsterData(target);
    if (monster) {
      const hp = MonsterInfoPanel.hpDisplay(monster.hp, monster.maxHp);
      this.view.setMonster(monster.label, getText("label_level_value", { level: monster.level }), hp.text, hp.rate);
      // 头像按目标资源 key 换图（几何/描边在 prefab，运行时只传数据）
      this.view.setAvatar(monster.icon);
      return;
    }
    const player = OtherPlayerManager.infoOfNode(target);
    if (!player) return;
    const hp = MonsterInfoPanel.hpDisplay(player.hp, player.maxHp);
    // 等级走全客户端统一显示串（#2097）：转生玩家只写当前等级会把人看回「3 级」
    this.view.setMonster(player.name, roleLevelText(player), hp.text, hp.rate);
    // 互见帧只带性别、不带职业（#2131 暂时放置）：按性别取默认头像（1 号职业的头像），
    // 重开条件 = 互见帧补 `oc` 字段后改用真实职业头像
    this.view.setAvatar(`ui/avatar/1-${player.sex}`);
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
    // 存活判据与选中状态 / 光圈 / 自动战斗同一处（#2131）：怪物看血量、玩家看互见视图
    if (!isSelectableTargetAlive(this.target)) return false;
    const monster = MonsterManager.getMonsterData(this.target);
    if (monster) {
      const hp = MonsterInfoPanel.hpDisplay(monster.hp, monster.maxHp);
      this.view?.setHp(hp.rate, hp.text);
      return true;
    }
    const player = OtherPlayerManager.infoOfNode(this.target);
    if (!player) return false;
    const hp = MonsterInfoPanel.hpDisplay(player.hp, player.maxHp);
    this.view?.setHp(hp.rate, hp.text);
    return true;
  }

  /**
   * 血条的液面比例与文案（分母兜底 1）
   *
   * 分母来自两处（怪物配置 / 互见帧），都可能出现 0（旧档 / 首见还没取到属性）——
   * 不兜底就是 `NaN` 液面：矢量条画不出来，文字变成「100 / 0」。
   */
  private static hpDisplay(hp: number, maxHp: number): { rate: number; text: string } {
    const total = Math.max(1, maxHp);
    return { rate: hp / total, text: `${hp} / ${total}` };
  }
}
