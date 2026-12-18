import { Size } from "cc";
import { uiImages } from "./images";
import { T } from "./tokens";

/**
 * 场景界面（登录 / 选角 / 加载）的**运行时数据接口**
 *
 * #2293 零豁免：本文件不再持有静态 UI 样式（字号 / 几何 / 间距 / 配色 / 绘制）。
 * 这些静态件已烘进 Login.scene / RoleSelector.scene / Loading.scene（唯一真相），
 * 生成期只读镜像在 `client/tools/config-snapshots/scenes.cjs`；改版面改那里 + 重跑生成器。
 *
 * 这里只保留运行时组件真正读取的**数据**：文案 key、枚举/职业键、图标资源、轮播时长、
 * 帧率与缩放系数。这些是数据与玩法参数，不是样式写入；组件据此填动态文本 / 换帧 / 绑事件。
 *
 * 坐标系：舞台中心为原点，1920×1080 单分辨率（见 ScreenLayout.designResolution）。
 */

//#region 登录场景

/** 登录界面运行时数据（静态外观见 Login.scene） */
export const loginLayout = {
  /** 背景图（场景底图，资源路径数据） */
  background: uiImages.loginBackground,
  /**
   * 职业标签调色板：运行时按选中态给标签文字 / 图标着色（状态色，数据接口）。
   * 值引用设计令牌 configs/tokens，这里只是「登录页语义 → 令牌」的映射。
   */
  palette: {
    ink: T.text[1],
    muted: T.text[3],
  },
  /** 顶栏 / 面板入口图标（两态换图，资源路径数据） */
  topbar: {
    music: { icon: uiImages.loginSpeakerIcon, iconOff: uiImages.loginSpeakerOffIcon },
    version: { textKey: "login_version_label" },
  },
  panel: {
    eye: { icon: uiImages.loginEyeIcon, iconOn: uiImages.loginEyeOnIcon },
    remember: { checkbox: { icon: uiImages.loginCheckboxIcon, iconChecked: uiImages.loginCheckboxCheckedIcon } },
  },
  /** 职业标签（顺序与场景静态件一一对应；key/labelKey/descKey/icon 都是数据） */
  hero: {
    classTabs: {
      classes: [
        { key: "warrior", labelKey: "login_class_warrior", descKey: "login_class_desc_warrior", icon: uiImages.loginClassWarriorIcon },
        { key: "mage", labelKey: "login_class_mage", descKey: "login_class_desc_mage", icon: uiImages.loginClassMageIcon },
        { key: "taoist", labelKey: "login_class_taoist", descKey: "login_class_desc_taoist", icon: uiImages.loginClassTaoistIcon },
      ],
    },
    /** 公告轮播：时长（毫秒）是数据，公告文案由 texts + 服务端公告决定 */
    notice: { rollMs: 3000, fadeMs: T.duration.dur2 },
  },
  /** 底部协议入口文案 key（顺序同场景静态件） */
  bottombar: { links: ["login_link_agreement", "login_link_privacy", "login_link_minor"] },
};

//#endregion

//#region 选角场景

/** 角色卡里的一项信息（职业色点 / 性别 / 等级）在左栏 chips 里的排布 */
export interface RoleChipLayout {
  /** 名称（构建时用来找节点） */
  key: string;
  size: Size;
}

/** 选角界面运行时数据（静态外观见 RoleSelector.scene / prefab） */
export const roleSelectorLayout = {
  /** 背景图（资源路径数据） */
  background: uiImages.loginBackground,
  /** 职业面板文案 key（运行时按等级填） */
  hero: {
    sub: { textKey: "role_select_sub" },
    chips: { emptyKey: "role_select_chip_empty" },
  },
  /** 角色卡缩略立绘的缩放系数（数据接口，prefab 槽位已定） */
  roster: { card: { preview: { scale: 0.5 } } },
  /** 中间立绘缩放系数 */
  stageChar: { scale: 1.9 },
  /** 帧动画帧率（角色卡缩略 / 中间立绘 / 选中展示 / 选中特效） */
  previewFrameRate: 8,
  selection: { showFrameRate: 8, effect: { frameRate: 12 } },
};

//#endregion

//#region 加载场景

/** 加载界面运行时数据（静态外观见 Loading.scene） */
export const loadingLayout = {
  /** 背景图（资源路径数据） */
  background: uiImages.loginBackground,
  /** 中央进度环：刻度旋转时长（毫秒）——播动画用，数据 */
  ticks: { rotateMs: 26000 },
  /**
   * 绘制载体（LoadingProgressView）需要的几何与状态色数据接口。
   * 静态件 / 底轨 / 圆点点径已烘进 Loading.scene；这里保留的是随进度连续变化绘制的纯数据参数。
   * 值来自生成期快照 config-snapshots/scenes.cjs 的 loadingLayout.ring/bar。
   */
  ring: {
    radius: 130,
    barWidth: 3,
    trackWidth: 2,
    trackColor: T.line[2],
    barColor: T.gold[4],
    ticks: { count: 60, stepDeg: 6, inner: 148, outer: 154, color: T.line[3], rotateMs: 26000 },
  },
  bar: {
    width: 1808,
    height: 2,
    /** 进度条的基础色（数据值，绘制载体按此着色） */
    fillTint: T.gold[4],
    knobSize: 8,
    stepDot: 5,
    steps: [
      { textKey: "progress_config", until: 10 },
      { textKey: "progress_stage_scene", until: 50 },
      { textKey: "progress_frames_short", until: 100 },
      { textKey: "progress_world", until: 100 },
    ],
    stepIdleColor: T.text[4],
    stepDoneColor: T.gold[3],
    stepNowColor: T.gold[5],
  },
  /** 中央百分比单位文案（数据） */
  percentUnitText: "%",
  /** 进度文字模板 */
  progressText: "加载中 0%",
};

//#endregion
