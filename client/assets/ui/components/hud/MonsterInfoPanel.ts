import { Color, instantiate, isValid, Label, Node, Prefab, UITransform } from "cc";
import { T } from "../../../configs/hudLayout";
import MonsterManager from "../../core/MonsterManager";
import GameUiHelper from "../../helpers/GameUiHelper";
import MonsterInfoPanelView from "./MonsterInfoPanelView";
import { MONSTER_PANEL } from "../../helpers/parts/monster-parts";

/** 面板背景节点名（旧路径重建动态内容时保留） */
const BACKGROUND_NAME = "monster_info_background";

/**
 * 怪物信息面板组件（自身即面板节点，位于 UI 中间顶部）
 * 动态创建：选中怪物时由创建器（RoleUIManager 注入）new 出来，取消选中或目标失效时由 RoleUIManager 销毁
 * 展示内容：矢量底板（新稿：暗底朱红描边）+ 左侧头像 + 名称 + 等级 + 血量（矢量血条）+ 技能
 *
 * 版式只有一份在 `ui/prefabs/hud/MonsterInfoPanel.prefab`（#1632 批 3）：底板 / 名称 / 等级 / 血条槽 /
 * 血量文字在 prefab，换目标只改文案与液面（不再清空重建）；**头像与技能行仍运行时生成**
 * （头像帧、技能清单随怪物变）。缺注入或缺件时退回旧的「每次全量重建」路径。
 */
/** 面板固定位置（屏幕上方居中；静态定位，非样式） */
const PANEL_POSITION = { x: 0, y: 484 };

export default class MonsterInfoPanel extends Node {
  /** 由 Game 场景在 start 时注入（同其它 HUD 固定件口径，不走 resources.load） */
  private static prefab: Prefab | null = null;
  public static setPrefab(prefab: Prefab | null): void {
    MonsterInfoPanel.prefab = prefab;
  }

  /** prefab 路径的外观零件（缺注入时是 null） */
  private view: MonsterInfoPanelView | null = null;
  /** 旧路径的血量刷新入口（血条 setProgress + 血量文字） */
  private legacy: { setProgress: (p: number) => void; hpText: Label } | null = null;
  /** 当前选中的怪物节点 */
  private target: Node | null = null;

  constructor(target: Node) {
    super("monster_info");
    // 位置固定在屏幕上方（静态定位）；尺寸真相 = prefab 实例（prefab 改尺寸即生效）
    const transform = this.addComponent(UITransform);
    this.setPosition(PANEL_POSITION.x, PANEL_POSITION.y, 0);
    this.view = MonsterInfoPanel.mount(this);
    if (this.view) {
      const instanceSize = this.view.node.getComponent(UITransform)?.contentSize;
      if (instanceSize && instanceSize.width > 0) transform.setContentSize(instanceSize);
    } else {
      // 旧路径：底板现拼（尺寸/边框/底色见 MONSTER_PANEL）
      transform.setContentSize(MONSTER_PANEL.size);
      this.addChild(GameUiHelper.createGlassPlate(BACKGROUND_NAME, MONSTER_PANEL.size, 6, MONSTER_PANEL.border, MONSTER_PANEL.fill));
    }
    this.select(target);
  }

  /** 挂 prefab（优先）；缺注入 / 缺件返回 null，由调用方退回旧拼装 */
  private static mount(host: Node): MonsterInfoPanelView | null {
    const prefab = MonsterInfoPanel.prefab;
    if (!prefab) {
      console.warn("[monster-info] prefab 未注入：请确认 Game 场景的 monsterInfoPanelPrefab 字段已绑定");
      return null;
    }
    const instance = instantiate(prefab) as Node;
    const view = instance.getComponent(MonsterInfoPanelView);
    if (!view || !view.isComplete()) {
      console.warn("[monster-info] prefab 缺 MonsterInfoPanelView 或零件未绑，退回代码绘制");
      instance.destroy();
      return null;
    }
    host.addChild(instance);
    return view;
  }

  /** 切换展示的怪物（同一面板复用），按怪物数据重建内容 */
  select(target: Node) {
    this.target = target;
    const monster = isValid(target) ? MonsterManager.getMonsterData(target) : null;
    const layout = MONSTER_PANEL;
    this.clearContent();
    if (!monster) return;
    // 左侧头像（帧随怪物变 → 始终运行时生成）
    this.addChild(GameUiHelper.createMonsterAvatar(monster));
    const rate = monster.hp / monster.maxHp;
    if (this.view) {
      // prefab 路径：名称 / 等级 / 血量 / 液面一次填齐，静态件不重建
      this.view.setMonster(monster.label, `${monster.level} 级`, `${monster.hp} / ${monster.maxHp}`, rate);
    } else {
      // 旧路径：名称（左对齐）与等级（右对齐，新稿同行）
      this.addChild(GameUiHelper.createText("monster_name", monster.label, layout.name.fontSize, layout.name.position, layout.name.size, layout.name.color, Label.HorizontalAlign.LEFT));
      this.addChild(GameUiHelper.createText("monster_level", `${monster.level} 级`, layout.level.fontSize, layout.level.position, layout.level.size, layout.level.color));
      // 血量条（矢量，朱红填充；加高到 14：血量文字直接盖在条内居中，对齐新稿）
      const hpBar = GameUiHelper.createVectorBar("monster_hp", rate, layout.hpBar.position, layout.hpBar.size, T.ember[2]);
      this.addChild(hpBar.node);
      // 血量文字（与血条同位置：盖在条上居中）
      const hpText = GameUiHelper.createText("monster_hp_text", `${monster.hp} / ${monster.maxHp}`, layout.hpText.fontSize, layout.hpText.position, layout.hpText.size, Color.WHITE).getComponent(Label)!;
      this.addChild(hpText.node);
      this.legacy = { setProgress: hpBar.setProgress, hpText };
    }
    // 技能行（怪物未配置技能则不渲染）
    // 怪物技能挂载映射在服务端（monster_skills 表），客户端快照还没有这段 —— 先给空清单（本行历史上也一直为空）
    this.addChild(GameUiHelper.createMonsterSkillRow([]));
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
    const text = `${monster.hp} / ${monster.maxHp}`;
    const rate = monster.hp / monster.maxHp;
    if (this.view) {
      this.view.setHp(rate, text);
      return true;
    }
    const legacy = this.legacy;
    if (!legacy) return true;
    legacy.setProgress(rate);
    legacy.hpText.string = text;
    return true;
  }

  /**
   * 清理动态内容（头像 / 技能行 / 旧路径的四件），保留面板底板与 prefab 实例
   *
   * prefab 路径下静态件挂在实例节点 `view.node` 下，整体跳过即可。
   */
  private clearContent() {
    const keep = new Set<Node>();
    const plate = this.getChildByName(BACKGROUND_NAME);
    if (plate) keep.add(plate);
    if (this.view) keep.add(this.view.node);
    this.children.slice().forEach((child) => {
      if (keep.has(child)) return;
      child.destroy();
    });
    this.legacy = null;
  }
}
