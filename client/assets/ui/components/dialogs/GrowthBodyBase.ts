import { _decorator, Component, Node } from "cc";

import { blockClickThrough } from "../../utils/input/UiHit";

const { ccclass, property } = _decorator;

/**
 * 成长线弹窗 Body 的公共骨架（#1857 批 1）
 *
 * 五个成长窗（战魂 / 称号 / 军衔 / 转生 / 总览）共有的静态件槽位、
 * 滚动区穿透拦截与默认字体补全全收在这里。改造前四个「升级类」Body 逐字复制
 * 同一段（约 86 行），改一处得改四遍；子类现在只留自己的 prefab 注入与专有槽位。
 *
 * 刻意**不**把静态 `prefab` 收上来：每个 Body 有自己的 prefab，放基类会让五个窗
 * 共用一份，`setPrefab` 互相覆盖。这是唯一有意留在各子类的样板（守点也认这条）。
 *
 * 精简后（称号总览口径）：旧版运行时拼装中栏的 `stageSlot` / `attributeSlot`、
 * 以及总览不再消费的 `attributeRows` 已从公共基类移除。`attributeRows` 只由四个
 * 升级 Body 使用，已下移到 `GrowthUpgradeBodyBase`，不再挂在总览 Body 上。
 */
@ccclass("GrowthBodyBase")
export class GrowthBodyBase extends Component {
  /** 左侧列表视口（Mask + ScrollView） */
  @property({ type: Node })
  public scroll: Node | null = null;
  /** 左侧列表内容容器（顶对齐 + 纵向 Layout，卡片挂这里） */
  @property({ type: Node })
  public content: Node | null = null;
  /**
   * 可视化静态件（#2164）：信息三行 / 属性标题烘进 prefab，运行时只填文本、不重建节点
   *
   * 编辑器里改位置 / 字号 / 配色即生效，TS 不写几何。
   * 总览中栏「来源行」复用 infoCurrentNode 的语义位（#2178）；升级窗仍是「当前档」。
   */
  @property({ type: Node })
  public infoNameNode: Node | null = null;
  @property({ type: Node })
  public infoDescNode: Node | null = null;
  @property({ type: Node })
  public infoCurrentNode: Node | null = null;
  /** 属性区标题（各窗文案不同，烘在 prefab 上） */
  @property({ type: Node })
  public attributeTitleNode: Node | null = null;
  protected onLoad() {
    // 滚动区在运行时拦鼠标穿透（旧工厂 createScrollView 同款：Mask 只裁剪不拦事件）
    if (this.scroll) blockClickThrough(this.scroll);
  }

  /** 公共槽位自检；子类在此之上追加自己的专有字段（#1857 批 1） */
  protected baseComplete(): boolean {
    return !!(this.scroll && this.content);
  }
}
