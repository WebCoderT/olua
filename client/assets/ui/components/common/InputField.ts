import { EditBox, isValid, Node, Sprite, SpriteFrame, UITransform, _decorator, Component } from "cc";
import { blockClickThrough } from "../../utils/input/UiHit";
import { trackTextInput } from "../../utils/input/TextInputState";

const { ccclass, property } = _decorator;

/**
 * 输入框公用基础件（#1826）：Web 端 UI 库（Element / AntD 的 `<Input prefix-icon suffix-icon>`）的
 * Cocos 版 —— 图标是输入框组件的**内置槽位**，文字区自动让位，消费方只传图标数据。
 *
 * 结构（由 `tools/gen-input-field-prefab.cjs` 生成，本组件挂在根节点上）：
 * ```
 * InputField            ← 本组件 + UITransform（408×44 缺省）
 * ├─ plate              GlassPanel 组件载体（底板，内联画；第一个子节点 = 画在最下）
 * ├─ prefix_icon        内联 cc.Sprite（前置图标槽，缺省隐藏）
 * ├─ suffix_icon        内联 cc.Sprite（后缀图标槽，缺省隐藏）
 * └─ edit               cc.EditBox 挂这（编辑区：几何避开两侧图标槽）
 *     ├─ TEXT_LABEL         （引擎约定名字，按 edit 区左上锚点铺开）
 *     └─ PLACEHOLDER_LABEL
 * ```
 *
 * 让位口径：EditBox 的文字/触摸区 = `edit` 子节点的几何。`applyLayout` 按 prefix/suffix
 * 的显隐重算 edit 的位置与宽度 —— 引擎监听自身节点 SIZE_CHANGED，重设尺寸后 TEXT_LABEL /
 * PLACEHOLDER_LABEL 自动重摆（edit-box.ts `_resizeChildNodes` → `_syncSize`），不需要手动
 * 摆 label。消费方接口只有数据（setPrefix / setSuffix / editBox / suffixIcon），零 UI 拼装。
 *
 * prefab 本体缺省 = 无图标全宽输入框；登录页这类带图标的界面在实例 override 里给
 * prefix frame + active，并 override edit 的初始几何（编辑器所见 = 运行时所得），
 * 运行时 `onLoad` 的 applyLayout 以显隐为准再兜一遍底。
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

    /** 底板节点（GlassPanel 组件载体；根尺寸变了它得跟着，否则「框里还有一层框」） */
    @property({ type: Node })
    plateNode: Node | null = null;

    /** 前置图标区宽度（edit 区让位宽；图标 20×20 居中在槽里，左右各留 10px 空隙） */
    @property
    prefixWidth = 40;

    /** 后缀图标区宽度 */
    @property
    suffixWidth = 40;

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
        // 以显隐为准兜一遍底：实例 override 没摆 edit 几何的场合（直接挂本体用）也能正确让位
        this.applyLayout();
        if (this.suffixIconNode) blockClickThrough(this.suffixIconNode);
        // 登记编辑态（#2041）：prefab 实例里的 EditBox 不走 createInputBox，这里补登记，
        // 否则打字时技能 / 底栏字母键仍会被触发
        const editBox = this.editBox;
        if (editBox) trackTextInput(editBox);
    }

    /**
     * 设前置图标：frame 给 null = 隐藏槽位并收回让位宽。
     * 接收的数据只有 frame，布局由 applyLayout 内部自算（组件自身的布局逻辑，非消费方拼装）。
     */
    setPrefix(frame: SpriteFrame | null): void {
        const sprite = this.prefixIcon;
        if (!sprite || !isValid(sprite, true)) return;
        sprite.spriteFrame = frame;
        if (this.prefixIconNode) this.prefixIconNode.active = frame != null;
        this.applyLayout();
    }

    /** 设后置图标（同 setPrefix 口径） */
    setSuffix(frame: SpriteFrame | null): void {
        const sprite = this.suffixIcon;
        if (!sprite || !isValid(sprite, true)) return;
        sprite.spriteFrame = frame;
        if (this.suffixIconNode) this.suffixIconNode.active = frame != null;
        this.applyLayout();
    }

    /** 按 prefix/suffix 显隐重算 edit 区几何（engine SIZE_CHANGED → 两枚 label 自动重摆） */
    applyLayout(): void {
        const trans = this.node.getComponent(UITransform);
        const editTrans = this.editNode?.getComponent(UITransform);
        if (!trans || !editTrans || !this.editNode) return;
        const width = trans.contentSize.width;
        const height = trans.contentSize.height;
        const left = this.prefixIconNode?.active ? this.prefixWidth : 0;
        const right = this.suffixIconNode?.active ? this.suffixWidth : 0;
        const editWidth = Math.max(width - left - right, 0);
        editTrans.setContentSize(editWidth, height);
        this.editNode.setPosition(-width / 2 + left + editWidth / 2, 0);
        // 底板是独立节点、尺寸烘在本体里（408×44）：根尺寸变了它不会自己跟 —— 不同步就是
        // 「框里还有一层框」（13 页页脚的 460×32 踩过）。走 @property 引用，不写节点名字面量。
        this.plateNode?.getComponent(UITransform)?.setContentSize(width, height);
    }
}
