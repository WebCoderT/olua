#!/usr/bin/env node
/**
 * 生成期只读镜像：设计令牌的字号阶 / 间距阶（#2293）
 *
 * 这两组是设计令牌**数据**，只对稿（design/olua-ui/tokens.css）与生成器有意义；
 * 运行时代码不再消费 `T.fontSize` / `T.spacing`（静态外观已烘进 prefab）。
 * 生成器用 `lib/prefab-builder.cjs` 的 TOKENS 镜像；此文件是 test-token-parity
 * 对稿守点的唯一真相。改字号 / 间距：改这里 + tokens.css + 重跑生成器。
 */
module.exports = {
  fontSize: {
    f10: 10, f11: 11, f12: 12, f13: 13, f14: 14, f16: 16, f18: 18, f20: 20,
    f24: 24, f28: 28, f32: 32, f40: 40, f56: 56, f72: 72,
  },
  spacing: {
    sp1: 2, sp2: 4, sp3: 6, sp4: 8, sp5: 10, sp6: 12, sp7: 14,
    sp8: 16, sp9: 20, sp10: 24, sp11: 28, sp12: 32, sp13: 40, sp14: 48,
    sp15: 64, sp16: 80,
    padDialog: 20, padDialogY: 14, gapRow: 6, gapCard: 10, gapSlot: 3,
    colGap: 18, hudEdge: 24,
  },
};
