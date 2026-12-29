import { Node, Sprite } from "cc";
import { Role } from "../../../entities/Role";
import { getEquipment, wornIdOf } from "../../../configs/items";
import { getFashion, getFashionIn } from "../../../configs/game-config";
import GameUiHelper from "../../helpers/GameUiHelper";
import AnimationHelper from "../../helpers/AnimationHelper";
import { EQUIP_ALIGN, placeInShowWeapon } from "../../../configs/game-config";
import { placeAt, scaleTo } from "../../helpers/parts/view-bindings";

/**
 * 角色内观组件（角色信息弹窗中的衣服 + 武器内观）
 * 本组件为原点包装节点，内部内观节点保持弹窗坐标系下的原有位置（尺寸见模块层 roleInShowLayout，#1897 自 configs/layout/panels.ts 内联）
 * 换装时对应内观按新装备重建（未装备则移除）
 * 装备槽存 `{ id, bound?, from? }`（#816），每次刷新取 id 后经 configs/items 实时解析，改配置后重开弹窗即生效
 *
 * **武器位置默认是算出来的**（2026-10-29）：素材内观画布 212×375 ~ 420×420、身体 100×100 ~ 400×400，
 * 写死一个 inPosition 只能对上一件。改成「读身体内观当前帧的内容 bbox，把武器缩放到它的 1.15 倍、
 * 贴到它的左手位」（算法唯一来源见 configs/equipAlign）—— 换任何衣服都成立，新增武器也不必手调数字。
 * 帧是异步落到 Sprite 上的，所以对齐挂在素材就绪回调里；两件素材谁后到都能触发一次重算。
 *
 * **手调优先**（#523）：管理端「内观对齐」工作台按**第一件衣服**调过的武器会带 `inManual = true`，
 * 那时位置与缩放就是配置里的绝对值（= 服务端下发的内观几何），这里**不再重算** ——
 * 否则工作台上看得见的那次保存会被这行代码当场覆盖掉，症状是「保存了但没生效」。
 */
export default class RoleInShowView extends Node {
  /** 衣服内观节点 */
  private clothInShow: Node | null = null;
  /** 武器内观节点 */
  private weaponInShow: Node | null = null;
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
   * 「素材就绪」回调是在动画片段开始播放之后给的，而 Sprite 上的帧要等下一帧渲染才落上去，
   * 所以回调里常常还读不到帧（真机实测：武器停在 (0,0)、缩放还是 1）。这里按 50ms 重试，
   * 最多 20 次（≈1 秒）；素材真的缺帧时就停在那儿，不做无意义的重排。
   */
  private alignRetry = 0;

  /** 上次建衣服内观的指纹（装备 + 几何；几何由 refreshInAlign 覆写，变了才重建） */
  private clothKey: string | undefined;
  /** 上次建武器内观的指纹 */
  private weaponKey: string | undefined;

  constructor(role: Role, staticCloth: Node, staticWeapon: Node) {
    super("role_in_show");
    // 复用 prefab 里的静态节点：从 in_show_slot 移到本包装节点下（addChild 自动换父），
    // 编辑器里能直接看到 / 摆这两个节点，运行时几何仍按装备配置算。
    this.clothInShow = staticCloth;
    this.weaponInShow = staticWeapon;
    this.addChild(this.clothInShow);
    this.addChild(this.weaponInShow);
    this.updateCloth(role);
    this.updateWeapon(role);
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
   * 换装 / 换时装后刷新衣服内观
   *
   * 取源：时装内观 > 装备衣服内观（#377）。时装图是自带武器的全身图，
   * 工作台调过的位置/缩放按 `fashion:*` 那条内观几何走，没调过则按画布中心 / 不缩放摆，
   * 始终不继承原装备那件的几何 —— 脱下时装后装备内观会照原配置重建。
   */
  updateCloth(role: Role) {
    const cloth = getEquipment(wornIdOf(role.equipments.cloth));
    const fashionIn = getFashionIn(role.fashionCloth);
    if (!cloth && !fashionIn) {
      // 没穿也没时装：隐藏静态节点（不 destroy，prefab 节点要留着复用）
      this.clothInShow.active = false;
      this.clothKey = "";
      return;
    }
    // 工作台保存过这套几何就用它；没调过时仍按画布中心 / 不缩放摆（不继承原衣服的几何）
    const fashion = getFashion(role.fashionCloth);
    const source = fashionIn
      ? {
          in: fashionIn,
          inPosition: fashion?.inPosition,
          inScaleX: fashion?.inScaleX,
          inScaleY: fashion?.inScaleY,
          inRotate: undefined,
        }
      : cloth;
    if (!source) return;
    const key = RoleInShowView.fingerprint({
      id: fashionIn ? "" : (cloth?.id ?? ""),
      fashion: fashionIn ?? "",
      in: source.in,
      pos: source.inPosition,
      sx: source.inScaleX ?? 1,
      sy: source.inScaleY ?? 1,
      rot: source.inRotate ?? 0,
    });
    // 装备与几何都没变：保留已有节点，只确保显示（不重建）
    if (key === this.clothKey) {
      this.clothInShow.active = true;
      return;
    }
    this.clothKey = key;
    this.placeShow(this.clothInShow, "cloth_in_show", source);
  }

  /**
   * 在 prefab 静态节点上摆位 + 播帧（几何与帧源口径与旧动态工厂一致，只是节点由 prefab 提供、不 destroy 重建）
   */
  private placeShow(node: Node, clipName: string, source: { in: string; inScaleX?: number; inScaleY?: number; inRotate?: number; inPosition?: { x: number; y: number } }) {
    node.active = true;
    const sprite = node.getComponent(Sprite);
    if (!sprite) return;
    scaleTo(node, source.inScaleX ?? 1, source.inScaleY ?? 1, 1);
    node.angle = source.inRotate ?? 0;
    if (source.inPosition) placeAt(node, source.inPosition.x, source.inPosition.y, 0);
    void AnimationHelper.playLoopAtlasWithDuration(clipName, node, source.in, 1).then(() => this.alignWeapon());
  }

  /**
   * 换装后刷新武器内观：穿着时装时整件撤掉（内观图已自带武器），脱下再按装备重建。
   */
  updateWeapon(role: Role) {
    const weapon = getEquipment(wornIdOf(role.equipments.weapon));
    if (role.fashionCloth || !weapon) {
      // 穿时装 / 没武器：隐藏静态节点（不 destroy）
      this.weaponInShow.active = false;
      this.weaponKey = "";
      this.weaponManual = false;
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
    this.placeShow(this.weaponInShow, "weapon_in_show", weapon);
  }

  /**
   * 把武器内观对齐到身体的握持点（算法见 configs/equipAlign.placeInShowWeapon）
   *
   * 两种情况直接返回、什么都不做：
   * - **手调过的武器**（`inManual`，#523）：它的位置是工作台对着第一件衣服定的绝对值，
   *   再按当前衣服重算就等于把那次保存覆盖掉；
   * - 素材还没就绪（帧为 null）：就绪回调会再来一次。
   */
  private alignWeapon() {
    // 穿时装时武器内观被撤掉（时装图自带武器），没有可对齐的对象，别空转重试
    if (this.weaponManual || !this.weaponInShow) return;
    const clothBox = GameUiHelper.spriteContentBox(this.clothInShow);
    const weaponBox = GameUiHelper.spriteContentBox(this.weaponInShow);
    if (!clothBox || !weaponBox || !this.weaponInShow || !this.clothInShow) {
      this.retryAlign();
      return;
    }
    this.alignRetry = 0;
    // 身体内容 bbox（弹窗坐标系：衣服内观节点自身带着 inPosition，且可能带 inScaleX —— 如 cloth_5 是 1.3 倍）
    const clothPos = this.clothInShow.position;
    const clothScale = this.clothInShow.scale.x;
    const body = {
      cx: clothPos.x + clothBox.cx * clothScale,
      cy: clothPos.y + clothBox.cy * clothScale,
      w: clothBox.w * clothScale,
      h: clothBox.h * clothScale,
    };
    const placed = placeInShowWeapon(body, weaponBox);
    scaleTo(this.weaponInShow, placed.scale, placed.scale, 1);
    placeAt(this.weaponInShow, placed.x, placed.y, 0);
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
