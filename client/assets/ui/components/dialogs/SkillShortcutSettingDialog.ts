import { Graphics, instantiate, isValid, Node, Size, Vec2 } from "cc";
import LayerManager from "../../core/LayerManager";
import StorageManager from "../../core/StorageManager";
import UiHelper from "../../helpers/UiHelper";
import GameUiHelper from "../../helpers/GameUiHelper";
import { Role } from "../../../entities/Role";
import { SkillId } from "../../../types/skill";
import { T, skillShortcutSettingDialogLayout as layout } from "../../../configs/hudLayout";
import { getText } from "../../../configs/texts";
import { skills } from "../../../configs/skill";
import { blockClickThrough } from "../../utils/input/UiHit";
import SkillShortcutSettingBody from "./SkillShortcutSettingBody";
import { mountShellBody } from "./dialog-kit";

/**
 * 技能快捷键设置弹窗（稿 07-skill 的 .key-dlg）
 *
 * 打开后为指定技能选择要绑定的键位，选择后经 StorageManager.changeShortcutKey 落库并**立即关闭**
 * （稿的副标题写的就是「立即生效并关闭」）。
 * 卡片内容 = 键位数字 + 该键位当前绑的技能名（空 = 「空」）；正在被改的这个键位按金框金字高亮。
 * 同一时间只保留一个实例（重复打开会先关闭上一个）。
 *
 * #1593 批 3a 起内容层优先来自 `ui/prefabs/dialogs/SkillShortcutSettingDialog.prefab`
 * （`SkillShortcutSettingBody`）：副标题与五张键位卡在 prefab 里，本类只填文案、画选中态、绑点击；
 * prefab 未注入或引用不全时退回 `createLegacy`（与改造前逐节点一致）。
 */
export default class SkillShortcutSettingDialog {
  /** 弹窗节点 */
  private dialog: Node | null = null;

  /** 打开：为指定技能选择键位 */
  open(role: Role, skillId: SkillId) {
    this.close();
    const dialog = this.createPrefab(role, skillId) ?? this.createLegacy(role, skillId);
    this.dialog = dialog;
    LayerManager.addDialogToUILayer(dialog);
  }

  /** prefab 路径：实例化本体、写副标题、按键位画选中态并绑点击（未注入 / 引用不全返回 null） */
  private createPrefab(role: Role, skillId: SkillId): Node | null {
    const prefab = SkillShortcutSettingBody.getPrefab();
    if (!prefab) {
      console.warn("SkillShortcutSettingDialog: skillShortcutSettingDialogPrefab 未注入（Game.skillShortcutSettingDialogPrefab），退回代码手拼（#1593）");
      return null;
    }
    const body = instantiate(prefab);
    const view = body.getComponent(SkillShortcutSettingBody);
    if (!view || !view.isComplete()) {
      console.warn("SkillShortcutSettingDialog: prefab @property 引用不全，退回代码手拼（#1593）");
      body.destroy();
      return null;
    }
    // #1717：prefab 根下带了真的外壳实例，直接当 dialog 用（编辑器所见即运行时所得），不再另建壳
    let dialog = mountShellBody(body);
    if (!dialog) {
      // 旧 prefab / 编辑期残件没带壳：退回标准壳，把本体塞进去（改造前的行为）
      dialog = this.createShellDialog();
      dialog.addChild(body);
    }
    view.setHint(getText("label_shortcut_hint"));
    role.shortcutKeys.forEach((config, index) => {
      // 键位数超过 prefab 里的五张时现克隆（配置改多键位的兜底）
      while (view.cardCount() <= index) {
        if (!view.appendCard()) break;
      }
      const bound = config.skillId ? skills.get(config.skillId) : null;
      view.paintCard(index, config.label, bound ? bound.label : getText("label_shortcut_empty"), config.skillId === skillId);
      const card = view.cardAt(index);
      if (!card) return;
      // 卡片是点击元素：补鼠标通道登记，点它不会穿透到下层 UI（audit-ui-click-through 守点）
      blockClickThrough(card);
      card.on(
        Node.EventType.TOUCH_END,
        () => {
          StorageManager.changeShortcutKey(index, skillId);
          this.close();
        },
        this,
      );
    });
    return dialog;
  }

  /** prefab 没带壳实例时的兜底（旧 prefab / 编辑期残件）：按 layout 建一枚标准壳 */
  private createShellDialog(): Node {
    return GameUiHelper.createDialog(layout.name, layout.title, new Vec2(), layout.size, layout.eyebrow);
  }

  /** 代码手拼路径（prefab 未注入时的兜底）：与改造前逐节点一致 */
  private createLegacy(role: Role, skillId: SkillId): Node {
    const dialog = GameUiHelper.createDialog(layout.name, layout.title, new Vec2(), layout.size, layout.eyebrow);
    // 副标题（稿 .key-hint）
    dialog.addChild(
      UiHelper.createLabel(
        `${layout.name}_hint`,
        getText("label_shortcut_hint"),
        layout.hint.color,
        layout.hint.fontSize,
        new Vec2(0, layout.hint.y),
        new Size(layout.hint.width, layout.hint.height),
      ),
    );
    const row = layout.optionsRow;
    const options = UiHelper.createFlexRow(row.name, row.spacing, new Vec2(0, row.y), new Size(row.width, row.height));
    role.shortcutKeys.forEach((config, index) => {
      // 当前这个技能已经在这个键位上 → 高亮（稿 .keybtn.on）
      const selected = config.skillId === skillId;
      const card = this.createKeyCard(`shortcut_key_option_${config.label}`, config.label, config.skillId, selected);
      // 卡片是点击元素：补鼠标通道登记，点它不会穿透到下层 UI（audit-ui-click-through 守点）
      blockClickThrough(card);
      card.on(
        Node.EventType.TOUCH_END,
        () => {
          StorageManager.changeShortcutKey(index, skillId);
          this.close();
        },
        this,
      );
      options.addChild(card);
    });
    dialog.addChild(options);
    return dialog;
  }

  /** 一张键位卡片：大号数字 + 下方技能名（空 = 「空」），选中态金框金字 */
  private createKeyCard(name: string, keyLabel: string, boundSkillId: SkillId | null, selected: boolean) {
    const { keySize, number, label, selected: on } = layout.optionsRow;
    const card = UiHelper.createNode(name, new Vec2(), keySize);
    this.paintCard(card.addComponent(Graphics), keySize, selected);
    card.addChild(
      UiHelper.createLabel(
        `${name}_num`,
        keyLabel,
        selected ? on.number : number.color,
        number.fontSize,
        new Vec2(0, number.offsetY),
        new Size(keySize.width, number.fontSize + 4),
      ),
    );
    const bound = boundSkillId ? skills.get(boundSkillId) : null;
    card.addChild(
      UiHelper.createLabel(
        `${name}_skill`,
        bound ? bound.label : getText("label_shortcut_empty"),
        selected ? on.label : label.color,
        label.fontSize,
        new Vec2(0, label.offsetY),
        new Size(keySize.width - 6, label.fontSize + 4),
      ),
    );
    return card;
  }

  /** 卡片底板：1px 描边用「填外框色 → 内缩填主体色」两块画（引擎 1px 描边不渲染） */
  private paintCard(graphics: Graphics, size: Size, selected: boolean) {
    const border = selected ? layout.optionsRow.selected.border : T.line[2];
    const fill = selected ? T.surface[4] : T.surface[3];
    graphics.fillColor = border;
    graphics.rect(-size.width / 2, -size.height / 2, size.width, size.height);
    graphics.fill();
    graphics.fillColor = fill;
    graphics.rect(
      -size.width / 2 + T.border.width,
      -size.height / 2 + T.border.width,
      size.width - T.border.width * 2,
      size.height - T.border.width * 2,
    );
    graphics.fill();
  }

  /** 关闭弹窗 */
  close() {
    if (this.dialog && isValid(this.dialog)) this.dialog.destroy();
    this.dialog = null;
  }
}
