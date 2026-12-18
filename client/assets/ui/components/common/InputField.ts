import { EditBox, Node, Sprite, _decorator, Component } from "cc";
import { blockClickThrough } from "../../utils/input/UiHit";
import { trackTextInput } from "../../utils/input/TextInputState";

const { ccclass, property } = _decorator;

/**
 * 输入框公用基础件（#1826）：Web 端 UI 库（Element / AntD 的 `<Input prefix-icon suffix-icon>`）的
 * Cocos 版 —— 图标是输入框组件的**内置槽位**，文字区自动让位，消费方只传图标数据。
 *
 * 结构（由 `tools/gen-input-field-prefab.cjs` 生成，本组件挂在根节点上）：
 * ```
 * InputField            ← 本组件（408×44 缺省）
 * ├─ plate              GlassPanel 组件载体（底板，内联画；第一个子节点 = 画在最下）
 * ├─ prefix_icon        内联 cc.Sprite（前置图标槽）
 * ├─ suffix_icon        内联 cc.Sprite（后缀图标槽；密码眼睛这类 trail 图标）
 * └─ edit               cc.EditBox 挂这（编辑区：几何避开两侧图标槽）
 *     ├─ TEXT_LABEL         （引擎约定名字，按 edit 区左上锚点铺开）
 *     └─ PLACEHOLDER_LABEL
 * ```
 *
 * 让位口径：EditBox 的文字/触摸区 = `edit` 子节点的几何。根、底板、edit、两枚 label 的几何
 * 由 `gen` / `lib-parts.addInputField()` 在生成期按 prefix/suffix frame 烘进各实例的 override，
 * 编辑器所见 = 运行时所得；运行时只读这些几何，不再靠显隐重排。
 * 消费方接口只有数据（editBox / prefixIcon / suffixIcon / suffixNode），零 UI 拼装。
 *
 * prefab 本体缺省 = 无图标全宽输入框；登录页这类带图标的界面在实例 override 里给
 * prefix frame + active，并 override edit 的初始几何。
 */
@ccclass("InputField")
export class InputField extends Component {
    /** 编辑区节点（EditBox 挂它；两枚引擎约定 label 是它的子节点） */
    @property({ type: Node })
    editNode: Node | null = null;

    /** 前置图标槽（账号这类 lead 图标） */
    @property({ type: Node })
    prefixIconNode: Node | null = null;

    /** 后缀图标槽（密码眼睛这类 trail 图标；要可点，节点有 UITransform） */
    @property({ type: Node })
    suffixIconNode: Node | null = null;

    /** 编辑区 EditBox（消费方唯一的输入口） */
    get editBox(): EditBox | null {
        return this.editNode?.getComponent(EditBox) ?? null;
    }

    /** 前置图标精灵（换 frame 用） */
    get prefixIcon(): Sprite | null {
        return this.prefixIconNode?.getComponent(Sprite) ?? null;
    }

    /** 后缀图标精灵（密码显隐切换 frame 用；点击目标就是 suffixIconNode） */
    get suffixIcon(): Sprite | null {
        return this.suffixIconNode?.getComponent(Sprite) ?? null;
    }

    /** 后缀图标节点（可点击目标：密码显隐这类眼睛开关绑在这里） */
    get suffixNode(): Node | null {
        return this.suffixIconNode;
    }

    protected onLoad(): void {
        if (this.suffixIconNode) blockClickThrough(this.suffixIconNode);
        // 登记编辑态（#2041）：prefab 实例里的 EditBox 不走 createInputBox，这里补登记，
        // 否则打字时技能 / 底栏字母键仍会被触发
        const editBox = this.editBox;
        if (editBox) trackTextInput(editBox);
    }
}
