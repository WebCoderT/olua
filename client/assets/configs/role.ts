import { directions } from "./animation";
import { NeedSetShortcutKeyConfig, OECCUPATION, RELATION_SHIP, RoleOccupationInfo, SEX } from "../types/role";
import { Size, Vec2 } from "cc";
import { T } from "./tokens";

/**
 * Box2D 物理世界与像素的换算（PTM = 32 像素 / 米）
 *
 * 刚体速度的单位是「米/秒」，而运营配的走 / 跑速度是「像素/秒」
 * （`configs/speed.speedSettings.walkSpeed` / `runSpeed`，#2391 起在管理端「动作速度」页），
 * 换算只在这一处做。引擎 2D 物理的默认 `ptmRatio` 就是 32，
 * 项目没有在场景里改过它 —— 真改了这里必须同步，否则所有移动速度会整体缩放。
 */
export const PHYSICS_PTM_RATIO = 32;

// 角色移动速度不在这里写死（#1564 / #2391）：走 / 跑两档在管理端「动作速度」页配
// （服务端 `speed_settings`，随快照 `speedSettings` 段下发，像素/秒 ＝ `configs/speed`）。
// 换算见 `PHYSICS_PTM_RATIO`，消费点在 `RoleDisplay.updateWorldPosition` / `AutoBattle`。

/**
 * 角色体型与碰撞体（显示与物理共用）
 * 角色锚点在脚下（0.5, 0）。挡位判定只算脚下这一块，立绘 40×70 只是展示尺寸。
 *
 * **碰撞体是圆**（#1583，取代 #1339 的 40×40 方盒）：方盒的四条边在墙角会同时贴住两面墙，
 * 物理引擎给出两个互相垂直的法线，合力直接抵消前进方向 —— 手感就是「卡住」。
 * 拿 `00000` 的真实碰撞（230 块）量过：全图 15.7 万步相邻格心连线里，方盒 40×40 有 444 步
 * 会擦墙，圆 r=18 是 0 步；且面积从 1600 降到 1018。**同样「处处 40 宽」的六边形反而更差
 * （1425 步）** —— 4 个直角换成 6 个顶点，墙角处戳得更狠，所以别改六边形。
 *
 * 半径 18 是「站得住又不卡」的边界：A* 的 `clearance` 是 20，圆比它小 2px，路径天然有余量；
 * 再大（r=20）就变成零余量贴墙走，再小就与立绘脚下差太多。
 *
 * ⚠️ **服务端也有一份同样的数**（`CastGuardService` 的 `ROLE_HALF_WIDTH / ROLE_HALF_HEIGHT /
 * ROLE_BOX_OFFSET_Y`，#1030 出手距离闸）：它按方盒的**边缘间距**判距离，仍是 20/20/20 ——
 * 刻意比这里的 18 **大 2px**（往宽的一侧偏是安全的：只是少拦一点，不会把正常出手判成超距）。
 * 若哪天要同步成 18，必须两边一起改，否则边缘玩家会被误判。
 */
export const roleBody = {
  /** 角色显示尺寸（宽 × 高，世界单位） */
  size: Size.ZERO.clone().set(40, 70),
  /** 碰撞圆半径（#1583：18，见上面为什么不是方盒、也不是六边形） */
  colliderRadius: 18,
  /** 圆心相对脚下原点的偏移：让圆**贴地**（圆心抬到半径高度，圆底边正好落在脚下 y=0） */
  colliderOffset: Vec2.ZERO.clone().set(0, 18),
};

/**
 * 角色刚体参数
 * 角色位移由代码驱动（键盘/鼠标/A* 寻路），刚体只用来参与碰撞检测：
 * 不施加重力、不允许旋转，否则会被物理仿真推着走
 */
export const roleRigid = {
  gravityScale: 0,
  fixedRotation: true,
};

/**
 * 角色数量上限**只在服务端**（#878：`ROLE_MAX_PER_ACCOUNT`，默认 6）；
 * 客户端不存这个数字，也不做预拦：建号被拒时服务端返回 400 / 20018 并在文案里带上限，
 * 直接展示即可。选角界面按 `roleSelectorLayout.roster` 的两列卡片网格排列（一排两张、
 * 排满换行、超出视口上下滚动，见 #1059），上限内的角色永远排得开。
 *
 * （这里原本有两份上限数字：手写的 `maxRoleCount` 与服务端 `.env` 的 `ROLE_MAX_PER_ACCOUNT`，
 *   靠「两边一起改」的记性维持 —— 都已删掉，见 #124 的教训：同一个数写两份必然漂移。
 *   #878 把上限重新加回**服务端**一处，客户端仍然零副本。）
 */

/**
 * 鼠标操控角色（鼠标左键按住走路、右键按住跑动，抬起即停）
 * 移动方向 = 「指针位置相对角色的方位」按 360° 平分八块取其一（与角色八方向动画、八方向移动一致），
 * 按住期间指针移动会实时改向；由 components/input/RolePointerInput 负责取点与判定，这里只放手感参数
 */
export const pointerMove = {
  /** 死区：指针与角色的距离小于该值视为「原地」（按下时不定方向，按住期间保持上一次方向；世界单位；角色体型 40×70） */
  deadZone: 24,
};

/**
 * 角色魔法值自然回复速度（点/秒），0 = 关闭自然回复
 *
 * **可变、无本地兜底**（#724）：真实值由服务端 `growth_scalars` 表的 `mpRecoverPerSecond` 决定
 * （管理端「成长配置」可改），进游戏后随快照 `growthScalars` 段覆写（#605）；
 * 初始 0 = 快照没到（进游戏前契约已保证快照到达）。
 * 血蓝收权（#596）后回复在**服务端**结算，客户端这份只用于血条 / 蓝条的平滑演出预测，
 * 所以两边短暂不一致不会导致存档偏差 —— 但别拿它做玩法判定。
 * 最大魔法值见 configs/level 的等级配置（maxMp），技能消耗见 configs/skill 的 mpCost
 */
export let mpRecoverPerSecond = 0;

/**
 * 改魔法自然回复速度（**唯一写入口**）
 *
 * ESM 导入绑定是只读的，`apply-snapshot` 不能直接赋值 —— 收一个函数在这里，
 * 写入点就还是只有本文件（与 `game-config.setRoleMaxLevel` 同一取向）。
 * 负数按 0 处理：配置拍错时宁可「不回蓝」，也不能倒扣。
 */
export function setMpRecoverPerSecond(value: number): void {
  mpRecoverPerSecond = Number.isFinite(value) ? Math.max(0, value) : 0;
}

/**
 * 角色默认外观（未穿戴衣服时按性别回退）
 *
 * 字段与装备的外观字段同口径（out / outScale / outPositions）—— 于是「穿上衣服」与「脱下衣服回退默认身体」
 * 在 ui/features/role/RoleAppearance 里走的是同一套变换代码（缩放 + 按方向的位置）。
 * 目录若与另一套素材共用全局连续编号（如 role/girl 的帧号从 600 起），
 * 帧号基准要去 configs/animation.animationFrameBases 登记，否则整包片段切不出来（外观全空白）。
 */
export interface RoleDefaultCloth {
  /** 外观帧动画目录（resources 下路径） */
  out: string;
  /** 外观缩放 */
  outScale: number;
  /**
   * 外观位置：按 8 方向各一个，下标顺序同 configs/animation.directions
   * （上 / 右上 / 右 / 右下 / 下 / 左下 / 左 / 左上）
   *
   * **全为 0 不等于「贴在脚下」** —— 详见下面 roleGroundPositions 的说明，那是这一层最容易踩的坑。
   */
  outPositions: Vec2[];
}

/**
 * 让一帧的**可见轮廓**踩到地面、并横向对到锚点上所需的偏移
 *
 * 口径（2026-12-30 换成新 160×160 整表裸模后重新逐帧量图确认）：
 *   - 锚点 = 画布中心（Cocos 里外观节点是默认 anchor 0.5/0.5 的 Sprite），
 *     所以位置 (0,0) 的语义是「**画布中心**落在角色脚下」，不是「脚落在角色脚下」；
 *   - 新整表画布是 160×160，站立角色靠右且偏下（男 d0 `spriteOffset {39.5, 12.5}`、
 *     `spriteSize {63, 69}` → 相对画布中心的轮廓底边 y = 12.5 - 34.5 = -22、横向中心 x = 39.5），
 *     于是「全 0」会把裸模整体沉到地面以下、且偏右约 40 单位；
 *   - 客户端开着 `configs/debug.colliderRange` 时最明显：碰撞盒从脚下往上 70
 *     （见 roleBody.colliderOffset），而身体落在碰撞盒的下半部分 —— 看起来就是
 *     「人物外观的锚点跑到了身体正中间」。
 *
 * 这组数值是「轮廓底边到 y=0、轮廓中心到 x=0」的偏移（按 8 方向站立首帧实测），只作为出厂值：
 * 管理端「装备对齐」里可以点「脚底贴地」重算、也可以手拖后保存，服务端存的值会覆盖这里。
 */
function roleGroundPositions(points: Array<[number, number]>): Vec2[] {
  // 长度必须与 directions 对齐：少了方向会在 RoleAppearance 里回落到第 0 项（整件歪掉）
  if (points.length !== directions.length) throw new Error(`裸模默认外观需要 ${directions.length} 个方向的位置`);
  return points.map(([x, y]) => Vec2.ZERO.clone().set(x, y));
}

/**
 * 各性别的默认外观（未穿戴衣服时使用）
 * 保证角色始终有身体，同时让「预加载角色外观」与 RoleAppearance 的回退取到同一份资源
 */
export const roleDefaultCloths = new Map<SEX, RoleDefaultCloth>();

roleDefaultCloths.set(SEX.BOY, {
  out: "role/boy",
  outScale: 1,
  outPositions: roleGroundPositions([
    [-39.5, 22], // up
    [-41, 23], // right_up
    [-43, 23], // right
    [-39, 22], // right_down
    [-39, 22], // down
    [-40.5, 24], // left_down
    [-42.5, 23], // left
    [-39, 21], // left_up
  ]),
});
roleDefaultCloths.set(SEX.GRIL, {
  out: "role/girl",
  outScale: 1,
  outPositions: roleGroundPositions([
    [-40, 20], // up
    [-42, 22], // right_up
    [-42.5, 23], // right
    [-39.5, 21], // right_down
    [-39, 22], // down
    [-42.5, 24], // left_down
    [-42.5, 23], // left
    [-40.5, 20], // left_up
  ]),
});

/**
 * 取某性别的默认外观
 * 未登记的性别（SEX.ALL、旧存档里的空值等）回落到男性 —— 角色任何情况下都必须有身体
 */
export function getRoleDefaultCloth(sex: SEX): RoleDefaultCloth {
  return roleDefaultCloths.get(sex) ?? roleDefaultCloths.get(SEX.BOY)!;
}

/**
 * 裸模静态内观（未穿戴衣服 / 时装时角色信息弹窗里显示的身体）
 *
 * 内观永远是一张静态普通图片（`in.png`，无帧动画），与装备内观共用 `InTransform` 几何口径；
 * 出厂值与管理端 `equip-align.catalog.json` 的 `role:1` / `role:2` 对齐行一致，
 * 管理端「裸模内观对齐」保存后由 `apply-snapshot.applyEquipInAlignRows` 覆写这里的几何。
 * 武器内观自动对齐也以这份裸模数据为参照，不再跟着「第一件衣服」的轮廓变。
 */
export interface RoleDefaultInShow {
  /** 内观静态图片（resources 下路径，无扩展名） */
  in: string;
  inScaleX: number;
  inScaleY: number;
  inPosition: Vec2;
  inRotate?: number;
  inManual?: boolean;
}

export const roleDefaultInShows = new Map<SEX, RoleDefaultInShow>();

roleDefaultInShows.set(SEX.BOY, {
  in: "role/boy/in",
  inScaleX: 1.4,
  inScaleY: 1.4,
  inPosition: Vec2.ZERO.clone().set(-8.98, -26.25),
});
roleDefaultInShows.set(SEX.GRIL, {
  in: "role/girl/in",
  inScaleX: 1.4,
  inScaleY: 1.4,
  inPosition: Vec2.ZERO.clone().set(-8.98, -15.2),
});

/** 取某性别的裸模静态内观（未知性别回落男性，与 getRoleDefaultCloth 同口径） */
export function getRoleDefaultInShow(sex: SEX): RoleDefaultInShow {
  return roleDefaultInShows.get(sex) ?? roleDefaultInShows.get(SEX.BOY)!;
}/**
 * 职业介绍信息（创建角色界面用：职业名 + 介绍图 + 介绍图尺寸）
 *
 * #603 第十三域复核结论：**这份数据不入库**，只把「手写的三条路径」收成推导规则。
 * 判据是项目一贯的三层归属：
 * - **职业名**是可运营文案，唯一的权威副本已经在公共数据里（生成物 `OCCUPATION_LABELS`，
 *   管理端 / 服务端读的都是它，来源就是本表）—— 再建一张表只会变成「两份名字」；
 * - **介绍图路径可按职业码推导**（`ui/create-role/tips-<职业码>`，1/2/3 与 tips-1/2/3 一一对应），
 *   按「能按 id 推导的资源路径不入库」的判据（地图 `map/<id>/<id>` 同理），它属于资源约定；
 * - **尺寸是素材量出来的**（两张 249×69、一张 245×51），换图才需要改，不是运营数值。
 *
 * 于是这里只留**推导规则**，不再手写三条路径 —— 加第四个职业时不会漏配一条 tips 路径。
 */
function occupationIntro(name: string, code: OECCUPATION, descriptionSize: Size): RoleOccupationInfo {
  return { name, description: `ui/create-role/tips-${code}`, descriptionSize };
}

/** 职业介绍信息MAP */
export const occupations = new Map<OECCUPATION, RoleOccupationInfo>();

occupations.set(OECCUPATION.ZHAN, occupationIntro("战士", OECCUPATION.ZHAN, Size.ZERO.clone().set(245, 51)));
occupations.set(OECCUPATION.FA, occupationIntro("魔法师", OECCUPATION.FA, Size.ZERO.clone().set(249, 69)));
occupations.set(OECCUPATION.DAO, occupationIntro("道士", OECCUPATION.DAO, Size.ZERO.clone().set(249, 69)));

/** 关系的角色信息显示位置关系map */
export const roleInfoPositions = new Map<RELATION_SHIP, Vec2>();
roleInfoPositions.set(RELATION_SHIP.SELF, Vec2.ZERO.clone().set(-648, 324));
roleInfoPositions.set(RELATION_SHIP.BROTHER, Vec2.ZERO.clone().set());

// 背包插槽行数和列数
export const bagRow = 7; // 7行（11×7 = 77 格，与服务端 BAG_ROWS 同值）
export const bagCol = 11; // 11列

/**
 * 仓库行数与列数（#1410）：格子总数是背包的 4 倍（7×11×4 = 308 = 28×11），弹窗内滚动查看。
 * 尺寸是客户端配置、服务端不认识（存档收权按「内容取库里、尺寸取客户端」适配，#1410）。
 */
export const warehouseRow = 28; // 28 行
export const warehouseCol = 11; // 11 列

/** 初始快捷键配置（10 格 = 数字键 1~9、0，#1839 稿 04-hud `.shortcuts`；服务端建号发空数组，这里只给读档补齐与测试用） */
export const initialShortcutKeys: NeedSetShortcutKeyConfig[] = [
  { label: "1", key: 49, skillId: null },
  { label: "2", key: 50, skillId: null },
  { label: "3", key: 51, skillId: null },
  { label: "4", key: 52, skillId: null },
  { label: "5", key: 53, skillId: null },
  { label: "6", key: 54, skillId: null },
  { label: "7", key: 55, skillId: null },
  { label: "8", key: 56, skillId: null },
  { label: "9", key: 57, skillId: null },
  { label: "0", key: 48, skillId: null },
];

/**
 * 把任意来源（读档 / 实时帧 / 本地写入前）的快捷键数组对齐到当前 10 格口径。
 *
 * 服务端建号发空数组、老档只有 6 格，而 #1839 起界面是 10 格；任何**整份覆盖**
 * `role.shortcutKeys` 的路径都必须过这里，否则按界面槽位索引写入会越界
 * （`Cannot set properties of undefined (setting 'skillId')`）。
 * 按 key 认领已绑定项，顺序与槽位数量以 `initialShortcutKeys` 为唯一真相。
 */
export function alignShortcutKeys(saved?: NeedSetShortcutKeyConfig[] | null): NeedSetShortcutKeyConfig[] {
  const list = Array.isArray(saved) ? saved : [];
  return initialShortcutKeys.map((config) => {
    const exist = list.find((item) => item && item.key === config.key);
    return exist ? { ...config, ...exist } : { ...config };
  });
}

//#region 背包 / 仓库格子网格（#1897 自 configs/layout/panels.ts 迁入：跨 item-parts 与
// BagGridView / WarehouseGridView 多组件共用的几何整包，按业务域并入角色配置）

/**
 * 背包 / 仓库格子网格**运行时数据接口**（#2293）
 *
 * 静态几何（格子尺寸 / 间距 / 角标字号 / 拖动高亮框）已烘进 BagDialog / WarehouseDialog prefab，
 * 生成期只读镜像在 `client/tools/config-snapshots/role.cjs`。这里只保留运行时组件读取的数据：
 * 网格 name、拖拽阈值 / 压暗透明度、角标颜色、滚动阈值。
 */
export const bagGridLayout = {
  name: "bag_grid",
  position: Vec2.ZERO.clone().set(0, -3),
  /** 角标颜色（数据值，运行时按是否满叠切换；数值烘进 prefab，这里保留数据接口） */
  badge: { color: T.text[1], fullColor: T.ember[4] },
  /** 拖动：位移阈值与压暗/恢复透明度（手势数据，不是样式定义写入） */
  drag: { threshold: 10, sourceOpacity: 70, restoreOpacity: 255 },
};

/** 仓库格子网格运行时数据 */
export const warehouseGridLayout = {
  name: "warehouse_grid",
  tapScrollThreshold: 10,
};

//#endregion
