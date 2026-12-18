/**
 * 描边小图标数据（#1075 尾批）
 *
 * **数据来源**：`design/olua-ui/screens/*.html` 里的内联 `<svg class="ic" viewBox="0 0 24 24"
 * fill="none" stroke-width="1.7">` —— 原样抄 path/circle/rect，不要手调坐标；
 * 稿子改了就把这里跟着改，别在代码里另画一套近似图形。
 *
 * 运行时绘制能力（Graphics 现画 SVG path）暂时放置，重开条件：要把矢量图标接回运行时 UI 时，
 * 需同时恢复绘制实现（24 视图 → 像素、只描边不填充、椭圆弧采样折线）与调用方 / prefab 接线；
 * 在那之前这里只作数据清单，不要在 TS 里留未调用的绘制实现。
 *
 * 底栏八个入口图标已图片化（`resources/ui/icon/nav-*.png`，帧烘在 prefab 里），
 * 那批 `navRole / navBag / navSkill / navGroup / navFriend / navMall / navLottery /
 * navSettings` 矢量数据随 `navIconOf` 一起下线 —— 别再往这里加导航图标。
 */

/** 单个矢量图标的几何数据（24 视图坐标系） */
export interface VectorIconShape {
  /** `<circle cx cy r>`，单位是 24 视图 */
  circles?: [number, number, number][];
  /** `<rect x y width height rx>`，单位是 24 视图 */
  rects?: [number, number, number, number, number][];
  /** `<path d="...">` 的原始 d */
  paths?: string[];
}

export const icons = {
  /** 小地图标题条：下拉箭头（稿 .map-head 的内联 svg `M6 9l6 6 6-6`） */
  headChevron: {
    paths: ["M6 9l6 6 6-6"],
  },
} satisfies Record<string, VectorIconShape>;
