import { ApiProperty } from "@nestjs/swagger";
import { RoleRow, RoleWithAccountRow } from "../../../database/rows";
import { OCCUPATION_HINT, SEX_HINT } from "../../../common/constants/game-enums";
import { roleAttributeSourceOf, summarizeRoleAttributesWithNotes } from "../../combat/role-attributes";
import { decodeStoredRoleData } from "../role-data.util";
import { normalizeBagForRead } from "../role-inventory";
import { IsBoolean } from "class-validator";
import { nextRebirthOf, nobleGrantOf } from "../../../common/runtime-config-cache";
import { totalLevelOf } from "../../../common/utils/rebirth.util";

/** 下一转的预览（客户端弹窗显示「还差多少累计等级」用；#2073 起没有倍率） */
export class RebirthPreviewDto {
  @ApiProperty({ description: "第几转" })
  times: number;

  @ApiProperty({ description: "要求的累计等级（`>=` 达标；转生后当前等级回到 1）" })
  levelNeed: number;

  @ApiProperty({ description: "展示名" })
  label: string;

  static of(times: number, levelNeed: number, label: string): RebirthPreviewDto {
    const dto = new RebirthPreviewDto();
    dto.times = times;
    dto.levelNeed = levelNeed;
    dto.label = label;
    return dto;
  }
}

/** 角色概要（列表接口用：不含 data，体量小；画选角列表只需要这几项） */
export class RoleSummaryDto {
  @ApiProperty({ description: "角色 id" })
  id: string;

  @ApiProperty({ description: "所属账号 id" })
  accountId: string;

  /** 角色所属区（#957：区归属的唯一权威，客户端只用它显示「区服：X」，不能拿来当请求参数） */
  @ApiProperty({ description: "所属区 id（展示用；服务端按它判归属，客户端不要回传）", example: 1 })
  zoneId: number;

  @ApiProperty({ description: "角色名" })
  name: string;

  /** 职业码一览由公共游戏数据拼出（见 shared/game-data），不在这里手写 —— 客户端加职业码时它会自己变 */
  @ApiProperty({ description: `职业：${OCCUPATION_HINT}` })
  occupation: string;

  /** 性别码一览同理（唯一的来源是客户端 types/role.ts 的 SEX 枚举注释） */
  @ApiProperty({ description: `性别：${SEX_HINT}` })
  sex: string;

  @ApiProperty({ description: "等级" })
  level: number;

  /** 累计充值额度（元，#1798）：读索引列，与存档 `data.rechargeTotal` 同源同写点 */
  @ApiProperty({ description: "累计充值额度（元；红包使用后累进，贵族等级按它判定）" })
  rechargeTotal: number;

  /**
   * 转生（#1781 / #2073）：次数 / 累计等级 / 下一转
   *
   * 三个一起下发而不是让客户端自己算：
   * - 累计等级要「当前等级 + 最后一转的累计门槛」，门槛历史在存档里，客户端不该去拼；
   * - 下一转的门槛在配置表里，客户端只知道当前这一份快照。
   * 客户端的进图预检 / 穿戴预检 / 面板显示全用这几个字段，少一个就会两端判定分裂。
   */
  @ApiProperty({ description: "转生次数（0 = 没转过）" })
  reborn: number;

  @ApiProperty({ description: "累计等级（= 当前等级 + 最后一转的累计门槛；进图 / 穿戴 / 属性都按它判）" })
  totalLevel: number;

  @ApiProperty({ description: "下一转（没配 / 已到最后一转时为 null）", type: () => RebirthPreviewDto, nullable: true })
  nextRebirth: RebirthPreviewDto | null;

  @ApiProperty({ description: "是否当前选中（在线）角色" })
  @IsBoolean()
  online: boolean;

  /**
   * 修订号（乐观锁）
   *
   * 客户端保存进度时把它读到的值带回来（`SaveRoleDto.revision`），
   * 对不上说明角色在别处（管理端）被改过 → 服务端拒收并让客户端先拉最新数据。
   */
  @ApiProperty({ description: "修订号（每次落库 +1；客户端保存进度时带上它做乐观锁）" })
  revision: number;

  @ApiProperty({ description: "创建时间（毫秒）" })
  createdAt: number;

  @ApiProperty({ description: "最近更新时间（毫秒）" })
  updatedAt: number;

  static from(row: RoleRow, onlineRoleId: string | null): RoleSummaryDto {
    const dto = new RoleSummaryDto();
    dto.id = row.id;
    dto.accountId = row.account_id;
    dto.zoneId = row.zone_id;
    dto.name = row.name;
    dto.occupation = row.occupation;
    dto.sex = row.sex;
    dto.level = row.level;
    dto.rechargeTotal = Math.max(0, Math.floor(Number(row.recharge_total) || 0));
    // 转生三件套（#1781 / #2073）：次数与累计基准读索引列（与存档同源同写点，见 rows.ts 的
    // RoleRow），下一转读运行时配置。列表接口每行都要出这三个，不能为此把每行 JSON 解一遍。
    dto.reborn = Math.max(0, Math.floor(Number(row.reborn) || 0));
    dto.totalLevel = totalLevelOf(row.level, row.reborn_offset);
    const next = nextRebirthOf(dto.reborn);
    dto.nextRebirth = next ? RebirthPreviewDto.of(next.times, next.level_need, next.label) : null;
    dto.online = onlineRoleId === row.id;
    dto.revision = row.revision;
    dto.createdAt = row.created_at;
    dto.updatedAt = row.updated_at;
    return dto;
  }
}

/** 角色完整信息（详情 / 创建 / 保存 / 选中 的返回；data 是客户端 entities/Role 的完整快照） */
export class RoleDto extends RoleSummaryDto {
  @ApiProperty({
    description: "角色完整数据（客户端 entities/Role 的 JSON 快照，服务端按不透明文档存取；管理端只编辑其中的常用字段）",
    type: "object",
    additionalProperties: true,
  })
  data: Record<string, unknown>;

  static from(row: RoleRow, onlineRoleId: string | null): RoleDto {
    const dto = new RoleDto();
    Object.assign(dto, RoleSummaryDto.from(row, onlineRoleId));
    dto.data = decodeStoredRoleData(row.data);
    // 背包尺寸归服务端（#1837）：对外的档一律 6×11 = 66 格，老档在这里被搬进空格
    dto.data.bag = normalizeBagForRead(dto.data.bag);
    // 战斗力不再随应答下发（2026-12-15）：客户端按 data 里的属性 + 快照权重表本地自算。
    // 服务端自己的那份仍现算供排行榜 / 成就（各有各的调用点，都不走这里）。
    // 属性（八项 + critRate）仍照常写在 data 里 —— 那是客户端自算战力的输入，必须给。
    // 贵族自动获得（#1957，读时现算不落库）：称号进收藏、特效常驻播放、折扣给展示口径。
    // 与实时帧同一份注入（nobleGrantOf），两处各算一份迟早漂。属性不在自动获得时生效 ——
    // 玩家在称号总览里把生效槽切到它才生效（与其他称号同规则）。
    Object.assign(dto.data, nobleGrantOf(Number(dto.data.rechargeTotal) || 0));
    return dto;
  }
}

/** 管理端列表里的角色（额外带所属账号名） */export class AdminRoleDto extends RoleDto {
  @ApiProperty({ description: "所属账号名", type: "string", nullable: true })
  accountName: string | null;

  /**
   * 存档是否已损坏（#819 / I6）
   *
   * `true` = `roles.data` 解析不出来：这个角色**进不了游戏**（20029），等人工修好 JSON、
   * 下一次解析成功会自动清掉。给运营一个能看见的位置 —— 没有它，坏档只能靠查库发现。
   */
  @ApiProperty({ description: "存档已损坏（进不了游戏，需人工修复 data）" })
  @IsBoolean()
  corrupted: boolean;

  static fromRow(row: RoleWithAccountRow, onlineRoleId: string | null): AdminRoleDto {
    const dto = new AdminRoleDto();
    Object.assign(dto, RoleDto.from(row, onlineRoleId));
    dto.accountName = row.account_name;
    dto.corrupted = row.corrupted === 1;
    return dto;
  }
}

/** 成长线升级结果（升级后的角色 + 本次消耗与到达的阶位，客户端弹提示 / 重算战力直接用） */
export class GrowthUpgradeResultDto extends RoleDto {
  @ApiProperty({ description: "本次升级消耗的绑定元宝" })
  consumed: number;

  @ApiProperty({ description: "到达的阶位（称号 = title id；战魂 / 军衔 = 阶数字符串）" })
  gainedLevel: string;

  @ApiProperty({ description: "到达阶位的名称（称号名 / 战魂阶名 / 军衔衔名）" })
  gainedLabel: string;

  static fromRow(row: RoleRow, onlineRoleId: string | null, consumed: number, gainedLevel: string, gainedLabel: string): GrowthUpgradeResultDto {
    const dto = new GrowthUpgradeResultDto();
    Object.assign(dto, RoleDto.from(row, onlineRoleId));
    dto.consumed = consumed;
    dto.gainedLevel = gainedLevel;
    dto.gainedLabel = gainedLabel;
    return dto;
  }
}

/** 服务端重算出的那八项战斗属性 + 战斗力 */
export class RoleDerivedAttributesDto {
  @ApiProperty({ description: "最大生命值" })
  maxHp: number;

  @ApiProperty({ description: "每秒生命回复（点/秒）" })
  hpRecover: number;

  @ApiProperty({ description: "最大魔法值（只跟等级走，装备不影响）" })
  maxMp: number;

  @ApiProperty({ description: "物理攻击 [下限, 上限]", type: [Number] })
  physicalAttack: [number, number];

  @ApiProperty({ description: "魔法攻击 [下限, 上限]", type: [Number] })
  magicAttack: [number, number];

  @ApiProperty({ description: "道术攻击 [下限, 上限]", type: [Number] })
  taoistAttack: [number, number];

  @ApiProperty({ description: "物理防御 [下限, 上限]", type: [Number] })
  physicalDefense: [number, number];

  @ApiProperty({ description: "魔法防御 [下限, 上限]", type: [Number] })
  magicDefense: [number, number];

  @ApiProperty({ description: "道术防御 [下限, 上限]", type: [Number] })
  taoistDefense: [number, number];

  @ApiProperty({ description: "战斗力（九项面板按配置权重加权求和）" })
  combat: number;

  @ApiProperty({ description: "角色暴击率（0~1，卡片累积百分点 ÷100）" })
  critRate: number;

  @ApiProperty({ description: "角色暴击倍率（≥1，卡片累积百分点 ÷100；无卡片为 1）" })
  critDamage: number;

  @ApiProperty({ description: "角色破甲比例（0~1，卡片累积百分点 ÷100）" })
  defIgnore: number;
}

/**
 * 派生字段：服务端重算的战斗属性（**不在库里，每次读的时候现算**）
 *
 * 客户端从 #541 起不再参与属性计算（战斗力除外），2026-12-16 起管理端也不再展示
 * 「客户端上报值 vs 重算值」的对照 —— 那份上报只是上一次 roleUpdate 推过去的快照
 * （还含状态倍率），拿它与基础重算值比只会产生假的不一致。这里只给服务端现算的一份。
 */
export class RoleDerivedDto {
  @ApiProperty({
    description: "服务端按存档输入现算的战斗属性；等级不在成长曲线里时为 null（服务端无处可取旧值，静默给 0 会被读成「算过了、结果就是 0」）",
    type: RoleDerivedAttributesDto,
    nullable: true,
  })
  attributes: RoleDerivedAttributesDto | null;

  @ApiProperty({ description: "查不到属性的装备 id（客户端删了装备 / 存档留着旧 id 时命中，属性会悄悄少一截）", type: [String] })
  unknownEquipmentIds: string[];

  /**
   * 从「索引列的等级 + 已解码的存档」算派生字段
   *
   * 等级取**索引列**（`roles.level`）而不是存档里的 `data.level`：那一列是服务端维护的、
   * 管理端改动也会同步过去的权威值；存档里的那份是客户端写的。
   */
  static from(level: number, data: Record<string, unknown>): RoleDerivedDto {
    const { summary, notes } = summarizeRoleAttributesWithNotes(roleAttributeSourceOf(level, data));

    const dto = new RoleDerivedDto();
    dto.attributes = summary;
    dto.unknownEquipmentIds = notes.unknownEquipmentIds;
    return dto;
  }
}

/**
 * 管理端**详情**里的角色（比列表多一组派生字段）
 *
 * 为什么列表不带：列表页不展示战斗力，给它算就是白算；而且列表已经带着完整 `data`，
 * 再加一份重算是让响应无谓变胖（详见 issue #93）。
 */
export class AdminRoleDetailDto extends AdminRoleDto {
  @ApiProperty({ description: "服务端重算的战斗属性（派生字段：不在库里，每次读现算）", type: RoleDerivedDto })
  derived: RoleDerivedDto;

  static fromRow(row: RoleWithAccountRow, onlineRoleId: string | null): AdminRoleDetailDto {
    const dto = new AdminRoleDetailDto();
    Object.assign(dto, AdminRoleDto.fromRow(row, onlineRoleId));
    dto.derived = RoleDerivedDto.from(row.level, decodeStoredRoleData(row.data));
    return dto;
  }
}

