import { SpeedRate } from "../types/animation";
import { BattleAttributes } from "../types/common";
import { EQUIPMENT_TYPE, BagCell, WornItem } from "../types/good";
import { AttrPointKey, NeedSetShortcutKeyConfig, OECCUPATION, RELATION_SHIP, RoleNextRebirth, SEX } from "../types/role";
import { SkillId } from "../types/skill";
import { MapId } from "../types/map";
import type { GuideProgress } from "../types/guide";
import type { NobleEffectRecord } from "../types/noble";
import { bagCol, bagRow, warehouseCol, warehouseRow } from "../configs/role";
import { speedSettings } from "../configs/speed";

/**
 * 角色实体
 * 承载一个角色的运行时数据；初始数值与配置见 configs/role
 */
export class Role implements BattleAttributes {
  id: string;
  name: string;
  occupation: OECCUPATION;
  sex: SEX;
  level: number = 1;
  /**
   * 转生次数（#1781；0 = 没转过）
   *
   * **索引列，真相在存档 `data.rebirths`**：服务端由转生动作维护，客户端只照搬
   * （选角 `RoleApi.select` / 转生接口的应答里带）。不做本地加减 —— 次数决定倍率，
   * 算错一次就是面板与服务端对不上。
   */
  reborn: number = 0;
  /**
   * 累计等级 = 当前等级 + 历次转生扣掉的等级（#1781）
   *
   * 转生后当前等级会掉（1010 → 10），但**进图 / 穿戴 / 商城等级要求 / 击杀经验差**都按它判 ——
   * 否则转生等于自废武功。客户端只用它显示与本地预检，判定一律在服务端。
   */
  totalLevel: number = 1;
  /** 等级属性倍率（#1781；只乘等级曲线那一份，装备 / 战魂 / 称号 / 军衔不乘） */
  /** 下一转的配置（null = 到头了 / 运营没配 → 转不了） */
  nextRebirth: RoleNextRebirth | null = null;
  /**
   * 时装（外观）id，null = 没穿（#377）
   *
   * 与 fashions 表主键同形（`cloth_2` 这类），**只换外观不换数值** —— 属性仍由装备决定；
   * 历史的 `fashionCloth: number` 字段没人写过、也没人读，已在 #377 改成 id 形式（旧档里是数字或缺失时按 null 处理）。
   */
  fashionCloth: string | null = null;
  /**
   * 时装拥有清单（#596）：只能由服务端书写（购买 / 运营发放），客户端上报无效 ——
   * 服务端 save 时这个字段会被**删掉**而不是回填（独占字段，见 server role-authority）。
   * 帧与读档带回；旧档没有这一项时按空清单处理（弹窗里「未拥有」）。
   */
  fashionsOwned: string[] = [];
  relationShip: RELATION_SHIP = RELATION_SHIP.SELF;
  avatar: number = 0;
  /** 绑定元宝（唯一货币） */
  bindGold: number = 0;
  /**
   * 累计充值额度（#1798，单位「元」）：贵族档位按它判定
   *
   * 归服务端：唯一写者是红包使用（额度换算 + 累进在同一次写库里完成），客户端上报会被
   * `enforceAuthority` 按库覆盖（服务端 `SERVER_LEDGER_FIELDS` 有它）。帧与读档带回。
   */
  rechargeTotal: number = 0;
  /**
   * 剩余技能点（#828）
   *
   * 归服务端：建号 1 点、之后每升 1 级 +1（含升级卷轴），花在 `POST /roles/:id/skill-upgrade`。
   * 客户端**只显示**，不本地加减（余额的唯一真相在存档里，服务端按它判够不够）。
   * 默认值靠**这个字段声明**给，不在 `ensureRoleDefaults` 里补：那是服务端独占字段，
   * 客户端写它会被 `audit-role-authority` 判红。老号有一点性补发（服务端按等级）。
   */
  skillPoints: number = 0;
  /**
   * 四维加点 / 剩余属性点（#833）：加点功能 2026-12-16 已删除，这两个字段是**存档历史遗留**，
   * 不再参与任何面板计算；服务端仍把它们列为独占字段（防客户端写脏存档），这里保留仅为形状一致。
   */
  attrs: Record<AttrPointKey, number> = { str: 0, agi: 0, vit: 0, spi: 0 };
  attrPoints: number = 0;
  exp: number = 0;
  maxHp: number;
  hp: number;
  /**
   * 每秒血量回复量（点/秒）：等级 + 防御装备 + 战魂 + 称号 + 军衔 五处来源之和，
   * 由服务端重算后经 roleUpdate 帧下发（#541）；
   * 结算在 ui/utils/battle/HpHelper.recover
   */
  hpRecover: number;
  /** 血量自然回复的累积量（不足 1 点的部分，避免低回复速度下被取整丢弃） */
  hpRecoverAccumulator: number = 0;
  /** 最大魔法值（按等级取自 configs/level） */
  maxMp: number;
  /** 当前魔法值：释放技能扣除（技能消耗见 configs/skill 的 mpCost），读写统一走 ui/utils/battle/MpHelper */
  mp: number;
  /** 魔法值自然回复的累积量（不足 1 点的部分，避免低回复速度下被取整丢弃） */
  mpRecoverAccumulator: number = 0;
  /** 背包：格子只存物品 key 与数量（BagCell），物品数据经 configs/items 实时解析 */
  bag: Array<Array<BagCell | null>>;
  /** 仓库（#1410）：与背包同形状的网格（尺寸见 configs/role 的 warehouseRow/warehouseCol），存取走 warehouse-op */
  warehouse: Array<Array<BagCell | null>>;
  combat: number = 0;
  /**
   * 角色暴击率（0~1，#826；#1851 起由 roleUpdate 帧带回）
   *
   * 归服务端：卡片累积 + 技能 / 状态倍率，服务端现算（roleUpdate 帧下发），
   * 客户端只显示（角色信息右栏「暴击率」行）。本地不重算 —— 写它就是第二个真相。
   */
  critRate: number = 0;
  /**
   * 角色暴击倍率（>= 1）：本地算战力的第 11 项输入。
   *
   * 2026-12-15 起服务端不再推 combat，但把 critRate / critDamage 随帧下发作为算力输入；
   * 成长参数的基础暴击倍率已移除，老服务端不带这一项时保持默认 1（= 暴击不增伤）。
   * 客户端只显示 / 只算，不写它。
   */
  critDamage: number = 1;
  /**
   * 角色破甲率（0~1，#2202）：卡片累积 defIgnore，服务端现算随 roleUpdate 帧下发，
   * 客户端只显示（角色信息右栏「破甲」行）。老服务端不带时保持默认 0。
   */
  defIgnore: number = 0;
  /** 战魂等级（0 = 未激活；升级消耗绑定元宝，见 configs/soul；属性加成由服务端重算（roleUpdate 帧下发），也是地图 soulOfWar 进入条件） */
  soulOfWar: number = 0;
  /** 战魂外显开关（勾选后在主角右上角挂当前等级的战魂动画，见 RoleDisplay.updateSoulShow） */
  soulShow: boolean = false;
  /** 称号行 id（空串 = 未激活；键是称号行 id（UUID）；属性加成由服务端重算（roleUpdate 帧下发），解锁后名牌动画常显头顶，见 RoleDisplay.updateTitleShow） */
  title: string = "";
  /**
   * 成长线双槽位（#1406）：佩戴（外显）与属性生效各一个槽位，可分别指向不同档位
   *
   * 全部归服务端（`POST /roles/:id/growth-wear` 写入，客户端上报被按库覆盖）；
   * 帧与读档带回，老档缺键时按回落规则兜底（title 系回落 `title` / `soulOfWar`，
   * 战魂佩戴槽回落旧的 `soulShow` 勾选语义）—— 所以这里的默认值只是形状占位，
   * 真值永远来自服务端。
   */
  /** 称号佩戴槽：头顶名牌外显档（空串 = 不佩戴，隐藏名牌；见 RoleDisplay.updateTitleShow） */
  titleWorn: string = "";
  /** 称号属性生效档：属性按这一档算（角色信息里的称号升级仍推进 `title` 进度） */
  titleEffective: string = "";
  /** 战魂佩戴槽：头顶灵体外显档（0 = 不佩戴，隐藏灵体；见 RoleDisplay.updateSoulShow） */
  soulWorn: number = 0;
  /** 战魂属性生效档：属性按这一档算（战魂升级仍推进 `soulOfWar` 进度） */
  soulEffective: number = 0;
  /**
   * 贵族自动获得（#1957，读时现算，帧与读档带回）
   *
   * `nobleTitles` 是**收藏合法域**（#1993 起是「达过的每一档」的清单，升档不回收低档称号）：
   * 称号总览里清单内的都标「已获得」，佩戴 / 激活属性仍要玩家手动切槽位
   * （一次只选一档，属性不叠加，与其他称号同规则）；`nobleEffect` 是常驻特效记录
   * （自动生效、只认最高档，见 StatusManager.applyNoble）；`nobleDiscount` 是商城折扣倍率
   * （0 = 没有；只认最高档，商城折后价展示用，结算在服务端）。
   */
  nobleTitles: string[] = [];
  nobleEffect: NobleEffectRecord | null = null;
  nobleDiscount: number = 0;
  /**
   * 成就奖励获得的称号 id 清单（服务端发奖时写入，客户端只读）
   * 与 `nobleTitles` 同属「成长链外已获得」合法域：称号总览据此标已获得，
   * 佩戴 / 属性生效仍走玩家自己的双槽位（一次只选一档，属性不叠加）。
   */
  achievementTitles: string[] = [];
  /**
   * 军衔阶数（0 = 未授衔；晋升消耗绑定元宝，见 configs/rank，共 100 阶）
   * 属性加成由服务端重算（roleUpdate 帧下发）；授衔后军衔名以**红色文字**常显在头顶信息栏血条上方（见 RoleDisplay.updateHead）
   */
  rank: number = 0;
  physicalAttack: [number, number] = [0, 0];
  magicAttack: [number, number] = [0, 0];
  taoistAttack: [number, number] = [0, 0];
  physicalDefense: [number, number] = [0, 0];
  magicDefense: [number, number] = [0, 0];
  taoistDefense: [number, number] = [0, 0];
  onMap: MapId = "0";
  /**
   * 服务端承认的上次落点（#1812）：`{ mapId, x, y }`，老档没有这个键时为 null。
   *
   * 与 `onMap` 分开：`onMap` 是客户端自报的图，这里是可信坐标；客户端只读，
   * 写点只有实时进程位移仲裁通过后的 `RolesService.setLastPosition`。
   * 登录进图时只在 `mapId === onMap` 且坐标有限时用它，否则回落该图复活点。
   */
  lastPosition: { mapId: string; x: number; y: number } | null = null;
  /**
   * 已穿戴装备（#816 起槽位存 `{ id, bound?, from? }`，不再只存裸 id）
   *
   * 装备数据一律经 configs/items.getEquipment 实时解析（取 id 用 `wornIdOf`），
   * 因此调整装备配置后重启即可生效，无需重新穿戴；
   * 位里的 `bound` / `from` 是**这件东西的属性**（穿上时从背包格子搬过来、脱下时原样搬回去），
   * 客户端只读不判定。老存档（裸 id / 完整快照）由 StorageManager.ensureRoleDefaults 迁移。
   */
  equipments: { [key in EQUIPMENT_TYPE]: WornItem | null } = {
    [EQUIPMENT_TYPE.CLOTH]: null,
    [EQUIPMENT_TYPE.ACCESSORIES]: null,
    [EQUIPMENT_TYPE.BELT]: null,
    [EQUIPMENT_TYPE.HELMET]: null,
    [EQUIPMENT_TYPE.NECKLACE]: null,
    [EQUIPMENT_TYPE.RING]: null,
    [EQUIPMENT_TYPE.SHOES]: null,
    [EQUIPMENT_TYPE.WEAPON]: null,
    [EQUIPMENT_TYPE.WRISTBAND]: null,
    [EQUIPMENT_TYPE.JEWELRY_BOX]: null,
    [EQUIPMENT_TYPE.OTHER2]: null,
    [EQUIPMENT_TYPE.HOLY_RING]: null,
    [EQUIPMENT_TYPE.HOLY_HAND]: null,
    [EQUIPMENT_TYPE.HOLY_HELMET]: null,
    [EQUIPMENT_TYPE.HOLY_NECKLACE]: null,
    [EQUIPMENT_TYPE.HOLY_BRACELET]: null,
    [EQUIPMENT_TYPE.HOLY_FINGER]: null,
    [EQUIPMENT_TYPE.HOLY_BOOTS]: null,
    [EQUIPMENT_TYPE.HOLY_BELT]: null,
    [EQUIPMENT_TYPE.HOLY_SWORD]: null,
    [EQUIPMENT_TYPE.HOLY_ARMOR]: null,
  };
  /** 技能等级表（只由服务端数据水合，见 #597/#601；本类从不本地构造，#601 起客户端不再内置初始表） */
  skills!: { [key in SkillId]: number };
  /** 快捷键（只由服务端数据水合；槽位补齐在 StorageManager 读档时按 configs/role.initialShortcutKeys 做） */
  shortcutKeys!: NeedSetShortcutKeyConfig[];
  /**
   * 动作速度基础倍率（#2391）
   *
   * 唯一来源是全局 `speed_settings`（快照 `speedSettings.roleSpeedRate`，管理端「动作速度」页）：
   * 不再按角色存档下发、也不是本地表。保留成 getter 是让 `RoleOutSource` / `EffectManager` /
   * `RoleDisplay` 等形状照旧可读 —— 技能等级 `actionSpeeds` 优先由 `resolveActionRate` 处理。
   */
  get speedRate(): SpeedRate {
    return speedSettings.roleSpeedRate;
  }
  /**
   * 服务端修订号（乐观锁基线）
   *
   * 推送进度时带上它，告诉服务端「这份数据是基于哪一版改的」：对不上说明后台改过这个角色，
   * 服务端会拒收并要求先同步（见 ui/utils/net/RoleSync）。
   * 只由 utils/net 与 core/StorageManager 维护，**不参与任何游戏逻辑**；
   * 旧存档里没有这个字段（undefined）时推送不带它，服务端按旧行为处理。
   */
  revision?: number;
  /**
   * 新手引导进度（#402）
   *
   * 新角色在构造时就带一份「第 0 步」，所以**新号天然会弹引导**；
   * 旧存档里根本没有这个字段 —— `StorageManager.ensureRoleDefaults` 会把它补成「已完成」，
   * 于是老号不会被突然弹一脸引导（判据是「有没有这个字段」，不是等级或建号时间）。
   * 推进与跳过的判定在 `ui/utils/guide/guide-progress`（纯函数）。
   */
  guide: GuideProgress = { step: 0, done: false, skipped: false };

  /**
   * 构造函数（#597 起仅剩测试与工具在用）
   *
   * 建号职责已**全部**搬到服务端（`POST /roles` 由服务端构造初始文档：背包 / 装备 /
   * 货币全空、技能全解锁 1 级、等级 1，血量 / 攻防 / 战斗力全部由服务端重算回填）——
   * 客户端不再 `new Role(...)` 拼建号存档，也不在这里算任何数值。
   * 这里只保留「一个空白角色实体的形状」；血蓝等缺失字段由
   * `HpHelper / MpHelper.ensureDefaults` 在读档时兜底。
   */
  constructor(name: string, occupation: OECCUPATION, sex: SEX) {
    this.id = new Date().getTime().toString();
    this.name = name;
    this.occupation = occupation;
    this.sex = sex;

    // 初始化空背包（建号不赠任何物品 —— #597）
    this.bag = [];
    for (let row = 0; row < bagRow; row++) {
      this.bag[row] = [];
      for (let col = 0; col < bagCol; col++) {
        this.bag[row][col] = null;
      }
    }

    // 初始化空仓库（#1410，尺寸是背包的 4 倍；老存档由 ensureRoleDefaults 按当前配置对齐）
    this.warehouse = [];
    for (let row = 0; row < warehouseRow; row++) {
      this.warehouse[row] = [];
      for (let col = 0; col < warehouseCol; col++) {
        this.warehouse[row][col] = null;
      }
    }
  }
}
