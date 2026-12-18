/**
 * 贵族等级弹窗**运行时数据接口**
 *
 * #2293 零豁免：本文件不再持有静态 UI 样式（字号 / 几何 / 配色 / 圆角）。
 * 贵族档位卡与特权小图标已烘进 NobleDialog.prefab（唯一真相）；
 * 生成期只读镜像在 `client/tools/config-snapshots/noble.cjs`；改外观改 prefab + 重跑生成器。
 *
 * 这里只保留运行时组件真正读取的**数据**：弹窗 name / size（外壳数据接口）。
 */
import { Size } from "cc";

/** 贵族弹窗外壳数据 */
export const nobleDialogLayout = {
  name: "noble_dialog",
  size: Size.ZERO.clone().set(800, 460),
};
