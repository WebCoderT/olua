/**
 * UI 通用主题**运行时数据接口**
 *
 * #2293 零豁免：本文件不再持有静态样式（字号 / 颜色 / 尺寸 / 对齐）。
 * 飘字外观（字号 / 颜色 / 尺寸）已烘进 FloatingText prefab（唯一真相）；
 * 生成期只读镜像在 `client/tools/config-snapshots/theme.cjs`；改外观改 prefab + 重跑生成器。
 *
 * 这里只保留运行时飘字动画真正读取的**数据**：上浮 / 淡出时长、距离、出生偏移、随机抖动、字号缩放。
 */
export const uiTheme = {
  floatingText: {
    /**
     * 飘字字号随时间变化（用节点缩放实现，字号本身仍烘在 prefab）：
     * 出生按 from → popDuration 秒内弹到 peak → shrinkDuration 秒内缩回 end → 余下时间稳定在 end。
     * 单个飘字块（damage / skill / exp / combat）里另写 fontScale: {...} 可覆盖全局值。
     */
    fontScale: {
      from: 0.5,
      peak: 1.2,
      end: 1,
      popDuration: 0.3,
    },
    /** 所有飘字出生位置的随机抖动（像素）：左右 ±x、上下 ±y */
    spawnJitter: {
      x: 30,
      y: 10,
    },
    /** 伤害飘字：上浮淡出参数 */
    damage: {
      riseDuration: 0.6,
      riseDistance: 80,
      fadeDuration: 0.9,
      spawnOffsetY: 40,
    },
    /** 技能释放飘字（释放者头顶） */
    skill: {
      riseDuration: 1,
      riseDistance: 180,
      fadeDuration: 1.5,
      spawnOffsetY: 40,
      /** 从 0 弹出到 peak，再缩回 prefab 烘死的指定尺寸（end = 1），之后稳定保持到淡出 */
      fontScale: {
        from: 0,
        peak: 1.5,
        end: 1,
        popDuration: 0.3,
        shrinkDuration: 0.2,
      },
    },
    /** 经验飘字（被击杀怪物头顶） */
    exp: {
      riseDuration: 0.6,
      riseDistance: 40,
      fadeDuration: 1,
      spawnOffsetY: 40,
    },
    /** 生命回复飘字（主角头顶） */
    heal: {
      riseDuration: 0.6,
      riseDistance: 40,
      fadeDuration: 0.9,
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
