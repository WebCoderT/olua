import { Color, Graphics, instantiate, Label, Node, ScrollView, Size, Sprite, Vec2 } from "cc";
import GameUiHelper from "../../helpers/GameUiHelper";
import SoundManager from "../../core/SoundManager";
import StorageManager from "../../core/StorageManager";
import UiHelper from "../../helpers/UiHelper";
import { blockClickThrough } from "../../utils/input/UiHit";
import { T } from "../../../configs/tokens";
import BaseDialog from "./dialog-kit";
import FashionBody from "./FashionBody";
import { FashionDataEntry, formatGameAmount } from "../../../configs/game-config";
import { clearChildren } from "../../utils/node/NodeTree";

/**
 * 弹窗布局（几何、配色与文案，#1891 自 configs/layout/dialogs/character.ts 内联 ——
 * 单组件独享，不再住共享配置域；prefab 节点契约在 FashionBody.fashionDialogPrefab）
 */
const layout = {
  name: "fashion_dialog",
  title: "时装",
  /** 弹窗尺寸 600×460（18-fashion 稿） */
  size: new Size(600, 460),
  /** 顶部「当前穿戴」提示（稿 `.fcur`：头条一个绿点 + 一句，f12；头部下沿 205 − 半行高 10 = 195） */
  current: { position: new Vec2(0, 160), fontSize: T.fontSize.f12, size: new Size(558, 24) },
  /** 列表（卡片区，四列；稿 `.fgrid` 362 高，中心 -34） */
  list: { name: "fashion_list", position: new Vec2(0, -34), size: new Size(558, 362) },
  /** 单张卡片（相对列表内容左上角逐格排布；稿 `.fcard` 152 高，四列宽 132.5） */
  card: {
    size: new Size(132, 152),
    /** 卡片间距（横 / 纵） */
    gap: new Vec2(T.spacing.sp3, T.spacing.sp3),
    /** 一行几列 */
    columns: 4,
    /** 外观图标（尺寸与在卡片内的位置） */
    iconSize: new Size(64, 64),
    iconPosition: new Vec2(0, 36),
    /** 名称（字号与在卡片内的位置、尺寸） */
    labelFontSize: T.fontSize.f13,
    labelPosition: new Vec2(0, -20),
    labelSize: new Size(120, 20),
    /** 状态角标（已穿戴 / 可穿戴） */
    stateFontSize: T.fontSize.f10,
    statePosition: new Vec2(0, -50),
    /** 状态字文本框（#1115 批次 3 收编组件内联） */
    stateSize: new Size(122, 18),
    /** 卡片底色（Graphics 自绘，不依赖底图） */
    fill: T.surface[2],
    /** 已穿戴卡片的描边色 */
    activeBorder: T.gold[3],
    /** 普通卡片描边色 */
    border: T.gold[1],
    /** 未穿戴卡片的角标颜色 */
    stateColor: T.text[3],
    /** 可购买卡片的价格角标色（与绑定元宝同色系） */
    buyColor: T.gold[4],
    /** 未拥有卡片的底色 / 描边 / 图标与名称置灰色（#596：没有的看得到、穿不了） */
    lockedFill: T.surface[1],
    lockedBorder: T.surface[3],
    lockedTint: T.text[4],
  },
  /** 卡片上的状态文案（#596：未拥有的按获取渠道分流 —— 可购买的显示价格，其余置灰） */
  stateText: {
    equipped: "已穿戴 · 脱下",
    wearable: "穿戴",
    unsupported: "无外观",
    /** 未拥有但可购买（upgrade 渠道且 sellPrice > 0），{price} = 售价 */
    buyable: "{price} 绑定元宝",
    /** 未开放获取渠道（grant / unavailable / 0 价 upgrade） */
    locked: "未开放",
  },
  /** 顶部提示文案（{label} 替换为时装名） */
  currentText: { worn: "当前穿戴：{label}", none: "当前没有穿时装" },
};

/**
 * 时装弹窗（#377 陈列与穿脱；#596 拥有清单与购买）
 *
 * 与「换装备」最大的区别：**只换外观，不换数值** —— 属性、血量、战斗力都由装备决定，
 * 穿脱时装不重算任何数值。
 *
 * 本类只做陈列与交互：
 * - 列表：全部时装（configs/fashionClothes 的 20 套）四列网格，卡片 = 外观图标 + 名称 + 状态；
 * - 拥有的时装：点卡片穿上/脱下（点已穿戴的那张 = 脱下）；
 * - 未拥有的时装按获取渠道分流（acquireChannel，#596）：
 *   upgrade 且有售价 → 显示价格，点击购买（扣费与清单在服务端）；其余 → 置灰「未开放」；
 * - 顶部一行显示当前穿戴；外观会在关弹窗前就生效（地图上的主角与内观同步刷新）。
 */
export default class FashionDialog extends BaseDialog {
  /** 图标列表内容节点（卡片全部挂在这里） */
  private listContent: Node | null = null;
  /** 顶部「当前穿戴」标签节点（手拼路径；prefab 路径直接写 Body 的 Label） */
  private currentLabel: Node | null = null;
  /** prefab 路径的本体组件（null = 手拼路径） */
  private view: FashionBody | null = null;

  /** 打开/关闭弹窗 */
  open() {
    this.openFrame(layout, (dialog) => this.build(dialog));
  }

  /** 组装静态件（当前穿戴行 + 卡片滚动区）：prefab 优先，缺件退回手拼（#1599 批 3b） */
  private build(dialog: Node) {
    this.view = this.mountPrefab(dialog);
    if (this.view) {
      this.listContent = this.view.content;
    } else {
      // 顶部：当前穿戴
      this.currentLabel = UiHelper.createLabel(
        "fashion_current",
        "",
        Color.WHITE,
        layout.current.fontSize,
        layout.current.position,
        layout.current.size,
      );
      dialog.addChild(this.currentLabel);
      // 列表：四列卡片，竖向滚动
      const list = GameUiHelper.createScrollView(layout.list.name, layout.list.position, layout.list.size);
      this.listContent = list.getComponent(ScrollView).content;
      dialog.addChild(list);
    }
    this.refresh();
  }

  /**
   * prefab 路径：实例化本体并接管静态件引用
   *
   * @returns 成功时返回 Body；未注入 / 引用不全返回 null（调用方退回手拼）
   */
  private mountPrefab(dialog: Node): FashionBody | null {
    const prefab = FashionBody.getPrefab();
    if (!prefab) {
      console.warn("FashionDialog: fashionDialogPrefab 未注入（Game.fashionDialogPrefab），退回代码手拼（#1599）");
      return null;
    }
    const node = instantiate(prefab);
    const view = node.getComponent(FashionBody);
    if (!view || !view.isComplete()) {
      console.warn("FashionDialog: prefab @property 引用不全，退回代码手拼（#1599）");
      node.destroy();
      return null;
    }
    dialog.addChild(node);
    return view;
  }

  /** 写顶部「当前穿戴」文案（prefab 路径走 Body；手拼路径改标签） */
  private setCurrentText(text: string) {
    if (this.view) {
      this.view.setCurrent(text);
      return;
    }
    const label = this.currentLabel?.getComponent(Label);
    if (label) label.string = text;
  }

  /** 整体刷新（穿/脱/购买之后调用）：当前穿戴提示 + 卡片状态全部重算 */
  private refresh() {
    const role = StorageManager.findOnlineRole();
    if (!role || !this.listContent) return;
    const wardrobe = StorageManager.getFashionWardrobe();
    const worn = StorageManager.getWornFashion();
    const currentText = worn ? layout.currentText.worn : layout.currentText.none;
    this.setCurrentText(currentText.replace("{label}", worn?.label ?? ""));
    // 卡片整批重建：20 张的成本可以接受，而且状态（已穿戴/未拥有）只在一处算
    // ⚠️ 不能把卡片直接挂到 content 上：content 带纵向 Layout（CONTAINER），会按列重排它们。
    // 所以先放一个自绘网格节点，卡片在网格里按行列摆，Layout 只负责把这个网格从上往下排。
    clearChildren(this.listContent);
    const columns = layout.card.columns;
    const rows = Math.ceil(wardrobe.length / columns);
    const grid = UiHelper.createNode(
      "fashion_grid",
      new Vec2(),
      new Size(columns * layout.card.size.width + (columns - 1) * layout.card.gap.x, rows * layout.card.size.height + (rows - 1) * layout.card.gap.y),
    );
    this.listContent.addChild(grid);
    wardrobe.forEach((fashion, index) => grid.addChild(this.createCard(fashion, index, rows, worn?.id ?? null)));
  }

  /**
   * 单张卡片：底色 + 图标 + 名称 + 状态
   * @param fashion 时装配置
   * @param index 在衣柜里的序号（决定网格行列）
   * @param rows 网格总行数（决定纵向居中）
   * @param wornId 当前穿戴的时装 id（用于高亮与状态文案）
   */
  private createCard(fashion: FashionDataEntry, index: number, rows: number, wornId: string | null) {
    const card = layout.card;
    const column = index % card.columns;
    const row = Math.floor(index / card.columns);
    // 网格中心为原点：列从左到右、行从上到下（y 向上为正，所以行号越大越负）
    const stepX = card.size.width + card.gap.x;
    const stepY = card.size.height + card.gap.y;
    const x = (column - (card.columns - 1) / 2) * stepX;
    const y = ((rows - 1) / 2 - row) * stepY;
    const node = UiHelper.createNode(`fashion_card_${fashion.id}`, new Vec2(x, y), card.size);
    // 状态优先级：已穿戴 > 已拥有 > 可购买 > 未开放（#596：清单归服务端，本地只读）
    const owned = StorageManager.ownsFashion(fashion.id);
    const equipped = fashion.id === wornId;
    const buyable = !owned && fashion.acquireChannel === "upgrade" && (fashion.sellPrice ?? 0) > 0;
    const graphics = node.addComponent(Graphics);
    const fill = owned || equipped ? card.fill : card.lockedFill;
    const border = equipped ? card.activeBorder : owned ? card.border : card.lockedBorder;
    UiHelper.paintRoundedPanel(graphics, card.size, 6, fill, border, equipped ? 2 : 1);
    // 外观图标（没有外观资源的时装也要能展示，用图标占位；未拥有的置灰）
    const icon = GameUiHelper.createImage(`fashion_icon_${fashion.id}`, fashion.icon, card.iconPosition, card.iconSize);
    if (!owned && !equipped) {
      const sprite = icon.getComponent(Sprite);
      if (sprite) sprite.color = card.lockedTint;
    }
    node.addChild(icon);
    const name = UiHelper.createLabel(`fashion_label_${fashion.id}`, fashion.label, Color.WHITE, card.labelFontSize, card.labelPosition, card.labelSize);
    if (!owned && !equipped) {
      const label = name.getComponent(Label);
      if (label) label.color = card.lockedTint;
    }
    node.addChild(name);
    // 状态角标：已穿戴 / 点击穿上 / 价格 / 未开放 / 无外观
    let state: string;
    if (equipped) state = layout.stateText.equipped;
    else if (owned) state = layout.stateText.wearable;
    else if (buyable) state = layout.stateText.buyable.replace("{price}", formatGameAmount(fashion.sellPrice ?? 0));
    else if (fashion.out || fashion.in) state = layout.stateText.locked;
    else state = layout.stateText.unsupported;
    const stateColor = equipped ? card.activeBorder : buyable ? card.buyColor : card.stateColor;
    node.addChild(
      UiHelper.createLabel(`fashion_state_${fashion.id}`, state, stateColor, card.stateFontSize, card.statePosition, card.stateSize),
    );
    // 点卡片：已穿戴 → 脱下；已拥有 → 穿上；可购买 → 购买（成功后整批刷新）。
    // 失败提示由请求层统一出（余额不足等），这里只在成功后刷新。
    // 卡片自己要收点击，必须在鼠标通道登记（否则点在卡片上会穿透到下层 UI）
    blockClickThrough(node);
    // 点击音（#685）：时装卡是手写按钮（穿 / 脱 / 买都走这一张卡）
    SoundManager.bindClick(node);
    node.on(Node.EventType.TOUCH_END, () => {
      if (equipped) {
        void StorageManager.unwearFashion().then((ok) => ok && this.refresh());
      } else if (owned) {
        void StorageManager.wearFashion(fashion.id).then((ok) => ok && this.refresh());
      } else if (buyable) {
        void StorageManager.buyFashion(fashion.id).then((ok) => ok && this.refresh());
      }
    });
    return node;
  }

  /** 关闭后释放引用（销毁与清弹窗引用在 BaseDialog.close） */
  protected reset() {
    this.listContent = null;
    this.currentLabel = null;
    this.view = null;
  }
}
