import { basicAttackSkillIds } from "../../common/runtime-config-cache";
import { createWarehouseGrid } from "./role-inventory";
import { ROLE_DATA_VERSION } from "./role-migration";

/**
 * 新角色的初始数据（#597：建号职责整体搬到服务端）
 *
 * 客户端建号只传 **名称 / 职业 / 性别** 三样（客户端自己才有输入框与选中态），
 * 其余一切由这里构造。口径（用户 2026-11-02 定）：
 *
 * - **背包、装备、货币全空，不赠送任何物品** —— 此前客户端 `new Role(...)` 会塞一套
 *   新手装备与初始绑定元宝，整体废除；要给某个号发东西走管理端（`PATCH /admin/roles/:id`）。
 * - **技能只给基础攻击**：其他技能都是「未学习」，必须靠技能书学会后才能升级（#2164）。
 *   基础攻击 = `skills` 表里 `owner = role && is_basic_attack = 1` 的行；怪物技能不发给玩家。
 * - **技能点给 1 点**（#828）：同样不是物品 —— 1 级时手上正好有「把某一个技能升到 2 级」
 *   的钱，开局就能看见技能面板里的升级按钮是活的；之后每升 1 级角色再 +1 点
 *   （`RolesService.settleLevelUp`）。给 0 的话新手第一眼看到的永远是「点数不足」。
 * - **装备槽 / 背包发空壳**：装备槽名（EQUIPMENT_TYPE 枚举）与快捷键按键码是客户端配置
 *   才知道形状的东西，发空对象 / 空数组，客户端 `StorageManager.ensureRoleDefaults` 读档时补齐。
 *   背包（#1837）与仓库（#1830）不同：尺寸**服务端权威**（`BAG_ROWS × BAG_COLS` /
 *   `WAREHOUSE_ROWS × WAREHOUSE_COLS`），老档的 `[]` 在第一次读写时由 `readBagGrid` 铺满。
 * - 等级钉 1 级；战斗属性由 `RolesService.applyAuthoritativeAttributes` 重算后回填
 *   （maxHp / 攻防 / 战斗力），`hp / mp` 按满值起。
 */

/** 建号时的技能点（#828，用户 2026-11-12 定「给 1 点」） */
export const ROLE_INITIAL_SKILL_POINTS = 1;

/**
 * 建号时的属性点（#833）：与技能点同一条口径 —— 1 级给 1 点，之后每升 1 级 +1
 *
 * 总点数因此恒等于「等级」。存量老号由 `DatabaseService.seedAttrPointsOnce` 按等级补发。
 */
export const ROLE_INITIAL_ATTR_POINTS = 1;

/** 初始技能等级表：只有基础攻击是 1 级，其他技能要等技能书学会 */
function buildInitialSkills(): Record<string, number> {
  const skills: Record<string, number> = {};
  for (const id of basicAttackSkillIds()) skills[id] = 1;
  return skills;
}

/** 角色默认速度倍率（与客户端 configs/role.defaultRoleSpeedRate 同一份语义：普攻动作 4 倍速，其余 1） */
const DEFAULT_SPEED_RATE: Record<string, number> = {
  stand: 1,
  walk: 1,
  run: 1,
  attack_near: 4,
  attack_skill_1: 1,
  test3: 1,
  attack_far: 4,
  injured: 1,
  a1: 1,
  die: 1,
  test1: 1,
};

/** 构造一份新角色的初始 data 文档（战斗属性由调用方重算回填） */
export function buildInitialRoleData(
  id: string,
  name: string,
  occupation: string,
  sex: string,
  initialMapId: string,
): Record<string, unknown> {
  return {
    // 索引字段与列保持一致（管理端编辑走 parseRoleData，要求文档里带这些键）
    id,
    name,
    occupation,
    sex,
    level: 1,
    // 存档结构版本（#818）：新号从第一天就带当前版本 —— 否则「刚建的号」在库里是 v1，
    // 版本分布会永远挂着一档假的「老档」
    schemaVersion: ROLE_DATA_VERSION,
    exp: 0,
    // 账本从零起（#597）：不再有「初始绑定元宝」这种出厂馈赠。
    // 货币收敛（#843、#844）：唯一账本字段 bindGold（绑定元宝）
    bindGold: 0,
    // 累计充值额度（元；#1798）：与 bindGold 同为服务端账本字段，新号 0。
    // 唯一写者是红包使用动作；它决定贵族档位，所以客户端上报值会被按库覆盖。
    rechargeTotal: 0,
    // 装备槽全空（槽位名由客户端枚举补齐）；背包空网格（尺寸由客户端配置铺）
    equipments: {},
    bag: [],
    // 仓库空网格（#1830：服务端固定 28×11 = 308 格，与客户端 warehouseRow/Col 同数）；
    // 存取走 warehouse-op，形状不再等客户端上报
    warehouse: createWarehouseGrid(),
    skills: buildInitialSkills(),
    // 技能点（#828）：技能全是 1 级，这 1 点让开局就能升一级看见效果
    skillPoints: ROLE_INITIAL_SKILL_POINTS,
    // 属性点（#833）：四维从全 0 起，这 1 点让新号一进游戏就能在加点界面点一下
    attrs: { str: 0, agi: 0, vit: 0, spi: 0 },
    attrPoints: ROLE_INITIAL_ATTR_POINTS,
    // 转生历史（#1781）：建号就写空数组 —— 这个键进了服务端独占清单，
    // 老档没有时客户端那份会被删掉（见 role-authority 的 SERVER_EXCLUSIVE_FIELDS）
    rebirths: [],
    shortcutKeys: [],
    speedRate: { ...DEFAULT_SPEED_RATE },
    fashionCloth: null,
    avatar: 0,
    // 关系显示位（RELATION_SHIP.SELF）；所在地图 = 管理端选的「新角色落地地图」（#1449，
    // 没选过就是 0 号青溪村）。**别在这里写死 id** —— 准入闸读的是同一个值
    // （`MapService.startMapId()`），两处不一致会让新号落在一张自己进不去的图上。
    relationShip: "1",
    onMap: initialMapId,
    soulOfWar: 0,
    soulShow: false,
    title: 0,
    rank: 0,
    // 新角色从第 0 步开始看引导（老号「没有 guide 字段 = 已完成」的判定不受影响）
    guide: { step: 0, done: false, skipped: false },
  };
}
