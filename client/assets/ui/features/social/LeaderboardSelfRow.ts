import { _decorator, Component } from "cc";

const { ccclass, executeInEditMode } = _decorator;

/**
 * 排行榜底部「我的名次」条的底板外观零件（#1474，稿 `.rself`：沉底板 + 金色说明字）
 *
 * 编辑器精简后底板与文字子件引用已移除，本组件暂时放置（setText 为空操作）；
 * 待自排名条节点与 `bakedPlateNode` / `selfLabelNode` 绑定恢复时，再启用文案写入。
 * 文案由 LeaderboardDialog.renderSelf 写（文案与判据留在弹窗，底板只管长什么样）。
 */
@ccclass("LeaderboardSelfRow")
@executeInEditMode
export default class LeaderboardSelfRow extends Component {
  /** 写文案（文字子件已移除，暂时放置） */
  public setText(_text: string) {
    return;
  }
}
