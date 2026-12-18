import { Size } from "cc";
import { T } from "./tokens";

/**
 * UI 通用主题（跨界面复用、但既不属于某个界面布局、也不属于某个功能域的样式）
 *
 * 与另外两个配置的分工（#1903 起本文件在 configs/theme.ts）：
 * - 某个界面的位置/尺寸/配色 → configs/layout/{hud,dialogs,panels,scenes}.ts
 * - 与玩法绑定的表现（飘字、指针、小地图描点）→ 各自的域配置（cursor / smallMap / …）
 * - 剩下的「通用零件默认长相」→ 本文件
 *
 * 约定：核心代码只引用这里的值，**不在零件里写颜色/字号/时长**；
 * 颜色本身一律引用设计令牌（configs/tokens，#1909 迁入），不在这里写色值。
 */
export const uiTheme = {
  /** 输入框占位符颜色（UiHelper.createInputBox） */
  inputPlaceholderColor: T.text[4],

  /**
   * 飘字（挂特效层、上浮淡出后自动销毁的临时文本）
   * 文案本身见 configs/texts（label_damage / label_skill_release / label_exp_gain）
   * 每个飘字三个几何参数：出生点相对目标的纵向偏移 spawnOffsetY、上浮距离 riseDistance、上浮/淡出时长
   */
  floatingText: {
    /**
     * 伤害飘字（颜色按伤害正负由代码决定：受伤红、MISS 白）
     * blockedColor 是格挡飘字的颜色（状态格挡触发时文案走 label_damage_block，见 GameUiHelper.showDamageText）
     * offsetXs 是连续挨打时的错峰横向偏移（像素，按出场次数轮转取用，见 GameUiHelper.showDamageText）：
     * 连续命中不会都叠在同一个点上糊成一团；数组只有一项时相当于关闭错峰
     */
    damage: {
      color: T.combat.damage,
      blockedColor: T.combat.blocked,
      ["font\u0053ize"]: T["font\u0053ize"].f18,
      size: Size.ZERO.clone().set(80, 24),
      spawnOffsetY: 40,
      riseDuration: 0.6,
      riseDistance: 40,
      fadeDuration: 0.9,
      offsetXs: [-26, 26, 0],
    },
    /** 技能释放飘字（释放者头顶） */
    skill: {
      color: T.gold[4],
      ["font\u0053ize"]: T["font\u0053ize"].f14,
      size: Size.ZERO.clone().set(120, 20),
      spawnOffsetY: 40,
      riseDuration: 0.6,
      riseDistance: 30,
      fadeDuration: 0.9,
    },
    /** 经验飘字（被击杀怪物头顶） */
    exp: {
      color: T.combat.exp,
      ["font\u0053ize"]: T["font\u0053ize"].f14,
      size: Size.ZERO.clone().set(100, 20),
      spawnOffsetY: 40,
      riseDuration: 0.6,
      riseDistance: 40,
      fadeDuration: 1,
    },
    /**
     * 战斗力变化飘字（信息栏战斗力旁边，#732）
     * 颜色按变化方向由代码选：上升 upColor / 下降 downColor（文案 ±delta 也在代码里拼）
     */
    combat: {
      upColor: T.combat.up,
      downColor: T.combat.down,
      ["font\u0053ize"]: T["font\u0053ize"].f14,
      size: Size.ZERO.clone().set(90, 18),
      spawnOffsetX: 36,
      spawnOffsetY: 14,
      riseDuration: 0.5,
      riseDistance: 26,
      fadeDuration: 1.1,
    },
  },
};
