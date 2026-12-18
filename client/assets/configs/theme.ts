/**
 * UI 通用主题**运行时数据接口**
 *
 * #2293 零豁免：本文件不再持有静态样式（字号 / 颜色 / 尺寸 / 对齐）。
 * 飘字外观（字号 / 颜色 / 尺寸）已烘进 FloatingText prefab（唯一真相）；
 * 生成期只读镜像在 `client/tools/config-snapshots/theme.cjs`；改外观改 prefab + 重跑生成器。
 *
 * 这里只保留运行时飘字动画真正读取的**数据**：上浮 / 淡出时长、距离、出生偏移、错峰偏移序列。
 */
export const uiTheme = {
  floatingText: {
    /** 伤害飘字：连续挨打的错峰横向偏移 + 上浮淡出参数 */
    damage: {
      offsetXs: [-26, 26, 0],
      riseDuration: 0.6,
      riseDistance: 40,
      fadeDuration: 0.9,
      spawnOffsetY: 40,
    },
    /** 技能释放飘字（释放者头顶） */
    skill: {
      riseDuration: 0.6,
      riseDistance: 30,
      fadeDuration: 0.9,
      spawnOffsetY: 40,
    },
    /** 经验飘字（被击杀怪物头顶） */
    exp: {
      riseDuration: 0.6,
      riseDistance: 40,
      fadeDuration: 1,
      spawnOffsetY: 40,
    },
    /** 战斗力变化飘字（信息栏战斗力旁） */
    combat: {
      riseDuration: 0.5,
      riseDistance: 26,
      fadeDuration: 1.1,
      spawnOffsetX: 36,
      spawnOffsetY: 14,
    },
  },
};
