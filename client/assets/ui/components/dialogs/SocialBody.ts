import { _decorator, Component, Node, Prefab } from "cc";
import { InputField } from "../common/InputField";
import TabItem from "./TabItem";
import TabStrip from "./TabStrip";
import ToneButton from "../common/ToneButton";

const { ccclass, property } = _decorator;

/**
 * 社交弹窗**本体** prefab 的节点契约（#1620 批 4c；#1885 自 configs/layout/dialogs/social.ts 迁入）
 *
 * 编辑器精简后仅保留行模板 `rowPrefab`（对应 prefab 的 SocialBody 组件）；
 * 页签条 / 五块页容器 / 六段列表 / 三处「输入 + 加人」已移除，相关渲染入口暂时放置，
 * 待节点恢复时再启用（重开条件：编辑器恢复节点与绑定，并把对应 @property 与 getter 接回）。
 */
export const socialDialogPrefab = {
  name: "SocialDialog",
  nodes: {
    tabBar: "social_dialog_tabs",
    pageGuild: "social_page_guild",
    pageFriends: "social_page_friends",
    pageEnemies: "social_page_enemies",
    pageNearby: "social_page_nearby",
    pageBlocks: "social_page_blocks",
  },
};

/** 社交窗的五个页签（顺序与 SocialDialog.prefab 的 TabStrip.keys 烘值一一对应） */
export type SocialTab = "guild" | "friends" | "enemies" | "nearby" | "blocks";

/** 六块列表：好友页三段（别人加我 / 我的好友 / 我发出的）+ 敌人 / 附近 / 黑名单 */
export type SocialListKey = "incoming" | "friend" | "outgoing" | "enemy" | "nearby" | "block";

/** 底部「按名加人」一行出现的三页（好友 / 敌人 / 黑名单；附近页没有输入行） */
export type SocialAddKey = "friend" | "enemy" | "block";

/**
 * 社交弹窗**本体**组件（#1620 批 4c；#1853 按稿 13 重做）
 *
 * 本体是 `ui/prefabs/dialogs/SocialDialog.prefab`，由 Game 场景的 `Game.socialDialogPrefab`
 * 静态注入。外壳由 `DialogFrame.prefab` 提供。
 *
 * 编辑器精简后只保留行模板 `rowPrefab`；其余视图入口保留签名并返回 null，
 * 供调用方安全短路，待对应节点恢复时接回。
 */
@ccclass("SocialBody")
export default class SocialBody extends Component {
  /** 由 Game 场景在 start 时把 prefab 注入进来 */
  private static prefab: Prefab | null = null;
  public static setPrefab(prefab: Prefab | null): void {
    SocialBody.prefab = prefab;
  }
  public static getPrefab(): Prefab | null {
    return SocialBody.prefab;
  }

  /** 列表行的 prefab（`SocialRow.prefab`；弹窗自己 instantiate） */
  @property({ type: Prefab })
  public rowPrefab: Prefab | null = null;

  /** 页签条（编辑器已移除，暂时放置） */
  public get tabBar(): TabStrip | null {
    return null;
  }
  /** 按页签取实体页签（页签条已移除，暂时放置） */
  public tabOf(_tab: SocialTab): TabItem | null {
    return null;
  }

  /** @property 引用是否齐全（缺行模板即报错：半套 prefab 比没有更难查） */
  public isComplete(): boolean {
    return !!this.rowPrefab;
  }

  /** 按页签取页容器（页容器已移除，暂时放置） */
  public pageOf(_tab: SocialTab): Node | null {
    return null;
  }

  /** 切页（页容器已移除，暂时放置） */
  public showPage(_tab: SocialTab): void {
    return;
  }

  /** 写段落计数（段落已移除，暂时放置） */
  public setCount(_key: SocialListKey, _countText: string): void {
    return;
  }

  /** 写段落标题（段落已移除，暂时放置） */
  public setTitle(_key: SocialListKey, _text: string): void {
    return;
  }

  /** 按列表取行容器（段落已移除，暂时放置） */
  public contentOf(_key: SocialListKey): Node | null {
    return null;
  }

  /** 空态行（段落已移除，暂时放置） */
  public setEmpty(_key: SocialListKey, _text: string): void {
    return;
  }

  /** 收起空态（段落已移除，暂时放置） */
  public hideEmpty(_key: SocialListKey): void {
    return;
  }

  /** 底部「按名加人」一套（输入框与按钮已移除，暂时放置） */
  public addRowOf(_key: SocialAddKey): { input: InputField | null; button: ToneButton | null } {
    return { input: null, button: null };
  }
}
