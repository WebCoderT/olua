import { Label, Node, Sprite, SpriteFrame, Vec2, isValid } from "cc";
import type { WornItem } from "../../../types/good";
import { getEquipment, wornIdOf } from "../../../configs/items";
import { EQUIP_ALIGN, placeInShowWeapon } from "../../../configs/game-config";
import type { ContentBox } from "../../../configs/game-config";
import { EQUIP_BLANK_FRAME_MAX_AREA, isBlankFrame } from "../../../configs/animation";
import { getRoleDefaultInShow } from "../../../configs/role";
import { SEX } from "../../../types/role";
import { loadSpriteFrame } from "../base/SpriteResourceOps";
import GameUiHelper from "../../helpers/GameUiHelper";
import { placeAt, scaleTo } from "../../helpers/parts/view-bindings";
import { hideStaticPreview } from "../../utils/node/NodeTree";

/**
 * 角色内观组件（角色信息弹窗中的身体 / 衣服 + 武器内观）
 * 本组件为原点包装节点，内部内观节点保持弹窗坐标系下的原有位置（尺寸见模块层 roleInShowLayout，#1897 自 configs/layout/panels.ts 内联）
 * 换装时对应内观按新装备重建（裸模内观常驻底层，未穿戴衣服时单独可见）
 * 装备槽存 `{ id, bound?, from? }`（#816），每次刷新取 id 后经 configs/items 实时解析，改配置后重开弹窗即生效
 *
 * **内观永远是一张静态普通图片**（`in.png`，无 plist 帧动画）：
 * `in` 字段是 resources 下图片基名，统一经 `loadSpriteFrame` 取 SpriteFrame，
 * 不再调 `AnimationHelper.playLoopAtlasWithDuration` 找 `in.plist`。
 *
 * **裸模内观对齐**（2026-12-30）：`no_cloth_in_show` 是独立的裸模静态内观节点（由编辑器注入），
 * 按性别装 `role/boy/in` / `role/girl/in`，尺寸与位置取 `roleDefaultInShows`
 * （会被管理端 `role:1` / `role:2` 的 `equip_in_aligns` 覆写）。武器自动对齐也以这份裸模数据为参照，
 * 不跟「第一件衣服」的轮廓变。
 *
 * **手调优先**（#523）：管理端「内观对齐」工作台保存过的武器带 `inManual = true`，
 * 那时位置与缩放就是配置里的绝对值（= 服务端下发的内观几何），这里**不再重算** ——
 * 否则工作台上看得见的那次保存会被这行代码当场覆盖掉，症状是「保存了但没生效」。
 */
/** 静态内观的图片 + 几何口径（`Equipment` / 时装 / 裸模都满足） */
type InShowSource = {
  in: string;
  inScaleX?: number;
  inScaleY?: number;
  inRotate?: number;
  inPosition?: Vec2;
  inManual?: boolean;
};

/**
 * 内观数据源：角色弹窗传完整 `Role`，排行榜前三名传服务端下发的公开外观键拼出的轻量对象。
 * 本组件只依赖性别与衣服 / 武器两个槽位，别处一律从配置解析，不碰存档其余字段。
 */
export interface RoleInShowSubject {
  name: string;
  sex: SEX;
  equipments: { cloth: WornItem | null; weapon: WornItem | null };
}

export default class RoleInShowView extends Node {
  /** 裸模内观节点（独立静态节点，尺寸与位置按 role:1 / role:2 后台配置更新） */
  private bodyInShow: Node | null = null;
  /** 衣服内观节点 */
  private clothInShow: Node | null = null;
  /** 武器内观节点 */
  private weaponInShow: Node | null = null;
  /** 名字节点（`in_show_slot.prefab` 里的 name Label，角色弹窗与排行榜共用） */
  private nameNode: Node | null = null;
  /** 上次写入的名字（相同则不重复写 Label） */
  private nameKey: string | undefined;
  /** 当前角色性别（决定裸模静态内观与武器自动对齐的参照） */
  private sex: SEX;
  /**
   * 当前武器是否用**手调**的内观几何（#523）
   *
   * 只看配置，不看节点 —— 节点上的位置可能是上一次自动算的结果，
   * 拿它反推会把「刚换成手调」的武器当成自动的。
   */
  private weaponManual = false;
  /**
   * 对齐重试计数
   *
   * 静态帧是异步落到 Sprite 上的，回调里可能还没就绪，这里按 50ms 重试，
   * 最多 20 次（≈1 秒）；素材真的缺帧时就停在那儿，不做无意义的重排。
   */
  private alignRetry = 0;

  /** 上次建裸模内观的指纹（性别 + 资源 + 几何；role:1 / role:2 后台覆写变了才重建） */
  private bodyKey: string | undefined;
  /** 上次建衣服内观的指纹（资源 + 几何；几何由 refreshInAlign 覆写，变了才重建） */
  private clothKey: string | undefined;
  /** 上次建武器内观的指纹 */
  private weaponKey: string | undefined;
  /** 各静态节点当前期望加载的图片路径（异步回调据此丢弃过期加载） */
  private shownSrc = new Map<Node, string>();

  /**
   * 从一枚 `in_show_slot` 实例（独立 prefab `in_show_slot.prefab` 的嵌套实例）取出四件静态节点。
   * 角色弹窗与排行榜前三名共用同一取件口径：缺件即编辑器配置错误，fail-fast（#1856）。
   */
  public static partsOf(slot: Node): { body: Node; cloth: Node; weapon: Node; name: Node } {
    const body = slot.getChildByName("no_cloth_in_show");
    const cloth = slot.getChildByName("cloth_in_show");
    const weapon = slot.getChildByName("weapon_in_show");
    const name = slot.getChildByName("name");
    if (!body || !cloth || !weapon || !name) {
      throw new Error(`[in-show] in_show_slot 缺 no_cloth_in_show / cloth_in_show / weapon_in_show / name（节点：${slot.name}）`);
    }
    return { body, cloth, weapon, name };
  }

  /**
   * 把内观挂进一枚 `in_show_slot` 槽位（角色弹窗与排行榜弹窗唯一入口）
   *
   * 两处都只传「槽位 + 最小内观数据源」，不再各自逐件传节点、也不各自手写挂载步骤：
   * partsOf 统一取件 → 构造接管四件静态节点 → 归零摆位 → 隐藏静态预览 → 挂回槽位。
   */
  public static mountInto(slot: Node, subject: RoleInShowSubject): RoleInShowView {
    const { body, cloth, weapon, name } = RoleInShowView.partsOf(slot);
    const view = new RoleInShowView(subject, body, cloth, weapon, name);
    placeAt(view, 0, 0, 0);
    hideStaticPreview(slot);
    slot.addChild(view);
    return view;
  }

  constructor(role: RoleInShowSubject, staticBody: Node, staticCloth: Node, staticWeapon: Node, staticName: Node) {
    super("role_in_show");
    // 复用 prefab 里的静态节点：从 in_show_slot 移到本包装节点下（addChild 自动换父），
    // 编辑器里能直接看到 / 摆这四个节点，运行时几何仍按后台配置算。层级 = 裸模在下、衣服在中、武器在上、名字最上。
    this.sex = role.sex;
    this.bodyInShow = staticBody;
    this.clothInShow = staticCloth;
    this.weaponInShow = staticWeapon;
    this.nameNode = staticName;
    this.addChild(this.bodyInShow);
    this.addChild(this.clothInShow);
    this.addChild(this.weaponInShow);
    this.addChild(this.nameNode);
    this.refresh(role);
  }

  /** 一次刷四层（首次打开 / 缓存复用 / 内观对齐回执 / 榜单重算都走这里） */
  refresh(role: RoleInShowSubject) {
    this.updateName(role);
    this.updateBody(role);
    this.updateCloth(role);
    this.updateWeapon(role);
  }

  /** 写名字 Label（角色弹窗传 role.name，排行榜传 entry.name） */
  updateName(role: RoleInShowSubject) {
    const name = role.name ?? "";
    if (name === this.nameKey) return;
    this.nameKey = name;
    if (!this.nameNode) return;
    this.nameNode.active = name.length > 0;
    const label = this.nameNode.getComponent(Label);
    if (label) label.string = name;
  }

  /**
   * 内观指纹：把决定「长什么样、摆在哪」的字段拍平成一个字符串。
   * refreshInAlign 每次开弹窗都会拉一次几何并覆写配置，指纹相同就别 destroy 重建 ——
   * 那正是「开一次弹窗内观被建两遍」的卡顿来源（#527 的刷新语义保留，只是不再无脑重建）。
   */
  private static fingerprint(parts: Record<string, unknown>): string {
    return JSON.stringify(parts);
  }

  /**
   * 刷新裸模静态内观节点（`body_in_show`）
   *
   * 图片按性别取 `role/boy/in` / `role/girl/in`；尺寸（inScaleX / inScaleY）和位置（inPosition）
   * 完全取 `roleDefaultInShows`，即管理端 `role:1` / `role:2` 内观对齐保存后由后台下发的值。
   * 指纹含几何，开弹窗拉到新配置就会立刻重摆，不需要重启游戏。
   */
  updateBody(role: RoleInShowSubject) {
    this.sex = role.sex;
    const body = getRoleDefaultInShow(role.sex);
    const key = RoleInShowView.fingerprint({
      sex: role.sex,
      in: body.in,
      pos: body.inPosition,
      sx: body.inScaleX ?? 1,
      sy: body.inScaleY ?? 1,
      rot: body.inRotate ?? 0,
    });
    if (key === this.bodyKey) {
      this.bodyInShow.active = true;
      return;
    }
    this.bodyKey = key;
    this.placeShow(this.bodyInShow, body);
  }

  /**
   * 换装后刷新衣服内观
   *
   * 时装只换外观（地图上的 RoleAppearance），角色信息弹窗的内观始终按装备走：
   * 取 `equipments.cloth` 的内观图与几何，未穿戴衣服则隐藏 `cloth_in_show`，露出底层的裸模内观。
   */
  updateCloth(role: RoleInShowSubject) {
    this.sex = role.sex;
    const cloth = getEquipment(wornIdOf(role.equipments.cloth));
    if (!cloth) {
      this.clothInShow.active = false;
      this.clothKey = "";
      if (this.clothInShow) this.shownSrc.delete(this.clothInShow);
      return;
    }
    const key = RoleInShowView.fingerprint({
      sex: role.sex,
      cloth: cloth.id ?? "",
      in: cloth.in,
      pos: cloth.inPosition,
      sx: cloth.inScaleX ?? 1,
      sy: cloth.inScaleY ?? 1,
      rot: cloth.inRotate ?? 0,
    });
    // 资源与几何都没变：保留已有节点，只确保显示（不重建）
    if (key === this.clothKey) {
      this.clothInShow.active = true;
      return;
    }
    this.clothKey = key;
    this.placeShow(this.clothInShow, cloth);
  }

  /**
   * 在 prefab 静态节点上摆位 + 装静态单图（几何与帧源口径与旧工厂一致，只是节点由 prefab 提供、不 destroy 重建）
   */
  private placeShow(node: Node, source: InShowSource) {
    node.active = true;
    const sprite = node.getComponent(Sprite);
    if (!sprite) return;
    scaleTo(node, source.inScaleX ?? 1, source.inScaleY ?? 1, 1);
    node.angle = source.inRotate ?? 0;
    if (source.inPosition) placeAt(node, source.inPosition.x, source.inPosition.y, 0);
    this.shownSrc.set(node, source.in);
    loadSpriteFrame(source.in, (frame) => {
      // 换装比加载快时丢弃过期帧，避免把上一件的静态图贴到新装备节点上
      if (this.shownSrc.get(node) !== source.in || !isValid(node, true)) return;
      sprite.spriteFrame = frame;
      this.alignWeapon();
    });
    this.alignWeapon();
  }

  /**
   * 换装后刷新武器内观：只按装备武器显示（时装只换外观，不影响弹窗内观）；没武器则隐藏。
   */
  updateWeapon(role: RoleInShowSubject) {
    const weapon = getEquipment(wornIdOf(role.equipments.weapon));
    if (!weapon) {
      // 没武器：隐藏静态节点（不 destroy）
      this.weaponInShow.active = false;
      this.weaponKey = "";
      this.weaponManual = false;
      if (this.weaponInShow) this.shownSrc.delete(this.weaponInShow);
      return;
    }
    const key = RoleInShowView.fingerprint({
      id: weapon.id ?? "",
      in: weapon.in,
      pos: weapon.inPosition,
      sx: weapon.inScaleX ?? 1,
      sy: weapon.inScaleY ?? 1,
      rot: weapon.inRotate ?? 0,
      manual: weapon.inManual === true,
    });
    if (key === this.weaponKey) {
      this.weaponInShow.active = true;
      return;
    }
    this.weaponKey = key;
    // 手调过的武器：位置与缩放由配置落好，这里只记标志
    this.weaponManual = weapon.inManual === true;
    this.placeShow(this.weaponInShow, weapon);
  }

  /** 取一张静态帧的内容 bbox（与 readSpriteContentBox 同口径，空帧视为未就绪） */
  private static frameContentBox(frame: SpriteFrame): ContentBox | null {
    const rect = frame.getRect();
    if (isBlankFrame(rect.width, rect.height, EQUIP_BLANK_FRAME_MAX_AREA)) return null;
    return { cx: frame.offset.x, cy: frame.offset.y, w: rect.width, h: rect.height };
  }

  /**
   * 把武器内观对齐到裸模的握持点（算法见 configs/equipAlign.placeInShowWeapon）
   *
   * 参照固定为该性别的裸模静态内观（`roleDefaultInShows`）+ 通用点位，不随当前衣服轮廓变。
   * 两种情况直接返回、什么都不做：
   * - **手调过的武器**（`inManual`，#523）：它的位置是工作台对着裸模定的绝对值，
   *   再自动重算就等于把那次保存覆盖掉；
   * - 素材还没就绪（帧为 null）：就绪回调会再来一次。
   */
  private alignWeapon() {
    // 武器内观节点没显示时没有可对齐的对象，别空转重试
    if (this.weaponManual || !this.weaponInShow || !this.weaponInShow.active) return;
    const weaponBox = GameUiHelper.spriteContentBox(this.weaponInShow);
    if (!weaponBox) {
      this.retryAlign();
      return;
    }
    const body = getRoleDefaultInShow(this.sex);
    loadSpriteFrame(body.in, (frame) => {
      if (!this.isValid || this.weaponManual || !this.weaponInShow?.active) return;
      const bodyBox = RoleInShowView.frameContentBox(frame);
      if (!bodyBox) {
        this.retryAlign();
        return;
      }
      this.alignRetry = 0;
      const sx = body.inScaleX ?? 1;
      const sy = body.inScaleY ?? 1;
      const placedBody: ContentBox = {
        cx: body.inPosition.x + bodyBox.cx * sx,
        cy: body.inPosition.y + bodyBox.cy * sy,
        w: bodyBox.w * sx,
        h: bodyBox.h * sy,
      };
      const placed = placeInShowWeapon(placedBody, weaponBox);
      scaleTo(this.weaponInShow, placed.scale, placed.scale, 1);
      placeAt(this.weaponInShow, placed.x, placed.y, 0);
    });
  }

  /** 素材还没落到 Sprite 上：隔一会儿再算（上限与间隔见 configs/equipAlign.EQUIP_ALIGN） */
  private retryAlign() {
    if (this.alignRetry >= EQUIP_ALIGN.alignRetryTimes) return;
    this.alignRetry += 1;
    setTimeout(() => {
      if (this.isValid) this.alignWeapon();
    }, EQUIP_ALIGN.alignRetryDelayMs);
  }
}
