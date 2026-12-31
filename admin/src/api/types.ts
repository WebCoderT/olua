/**
 * 接口层里**手写**的那部分：请求错误、业务码、权限点、展示字典
 *
 * 另一半（接口路径 / 接口方法 / 实体类型）由 `tools/gen-api.cjs` 从服务端 OpenAPI 文档生成：
 * - `./routes`     —— 路径表（唯一来源）
 * - `./endpoints`  —— 接口方法（authApi / accountsApi / adminsApi / rolesApi）
 * - `./models`     —— 实体类型（服务端 DTO 的镜像）
 *
 * 这里只放**服务端文档里没有的东西**：客户端的错误模型、业务码子集、权限点清单、中文展示字典。
 */

/** 统一响应包裹（与服务端 common/interfaces/api-envelope.interface 一一对应） */
export interface ApiEnvelope<T> {
  code: number;
  message: string;
  data: T;
  timestamp: number;
  path?: string;
}

/**
 * 分页结果（与服务端的 `PageMetaDto` + list 结构一致）
 *
 * 服务端每个列表接口都有自己的分页 DTO（`AccountPage` / `AdminPage` / `AdminRolePage`），
 * 结构完全一致；这里留一个泛型别名，页面上写 `PageResult<Account>` 更省事。
 * 二者结构相同，可以互相赋值。
 */
export interface PageResult<T> {
  list: T[];
  total: number;
  page: number;
  size: number;
}

/** 业务码（与服务端 common/constants/biz-code.ts 对应，只列管理端会用到的） */
export const BIZ_CODE = {
  OK: 0,
  /** 玩家登录失败次数过多（用户名或来源 IP 被临时锁定） */
  LOGIN_LOCKED: 10005,
  /** 角色已被管理员下线，需要重新选择角色进入游戏 */
  ROLE_KICKED: 20007,
  /** 管理员账号已停用 */
  ADMIN_DISABLED: 30005,
  /** 令牌有效但角色没有该接口要求的权限点 */
  ADMIN_PERMISSION_DENIED: 30006,
  /** 保护性拒绝（如最后一个超级管理员不能降级） */
  ADMIN_PROTECTED: 30007,
  /** 管理员登录失败次数过多（用户名或来源 IP 被临时锁定） */
  ADMIN_LOGIN_LOCKED: 30009,
  /** 改密码时原密码不正确 */
  ADMIN_OLD_PASSWORD_WRONG: 30010,
  /** 新密码与原密码相同 */
  ADMIN_PASSWORD_SAME: 30011,
  /** 未登录（缺令牌） */
  UNAUTHORIZED: 40100,
  /** 令牌非法 */
  TOKEN_INVALID: 40101,
  /** 令牌过期 */
  TOKEN_EXPIRED: 40102,
  /** 令牌已被主动作废（口令被重置 / 修改后，此前签发的令牌全部失效） */
  TOKEN_REVOKED: 40103,
} as const;

/**
 * 命中这些业务码 → 清会话并回登录页
 *
 * `TOKEN_REVOKED` 也必须在这里：超管把某个管理员的密码重置之后，那位管理员手里的
 * 旧令牌当场失效，他下一次点任何东西都应该被送回登录页，而不是看到一个「莫名的失败」。
 */
export const RELOGIN_CODES: readonly number[] = [
  BIZ_CODE.UNAUTHORIZED,
  BIZ_CODE.TOKEN_INVALID,
  BIZ_CODE.TOKEN_EXPIRED,
  BIZ_CODE.TOKEN_REVOKED,
  BIZ_CODE.ADMIN_DISABLED,
];

/**
 * 请求错误
 *
 * 统一把「网络失败 / HTTP 非 2xx / 业务码非 0」三种情况归一成它，
 * 于是页面上只写 `catch (error) { showError(error) }` 一种处理。
 */
export class ApiError extends Error {
  /** 业务码（网络层失败时为 -1） */
  readonly code: number;
  /** HTTP 状态码（网络层失败时为 0） */
  readonly status: number;

  constructor(message: string, code = -1, status = 0) {
    super(message);
    this.name = "ApiError";
    this.code = code;
    this.status = status;
  }

  /** 是否需要重新登录 */
  get needRelogin(): boolean {
    return this.status === 401 || RELOGIN_CODES.includes(this.code);
  }
}

//#region 权限（与服务端 common/constants/permission.ts 一一对应）

/**
 * 权限点
 *
 * 「界面按权限显隐」只是体验，**服务端才是权威**：即使按钮被强行点出来，
 * 请求也会被 PermissionGuard 拦成 403 / 30006。
 */
export const PERMISSION = {
  STATS_READ: "stats:read",
  ACCOUNT_READ: "account:read",
  ACCOUNT_STATUS: "account:status",
  ACCOUNT_DELETE: "account:delete",
  /** 重置玩家密码（改口令，会让玩家现有令牌失效） */
  ACCOUNT_PASSWORD: "account:password",
  /** 补录 / 查看玩家邮箱（个人信息，单列权限点：只读观察员没有） */
  ACCOUNT_EMAIL: "account:email",
  ROLE_READ: "role:read",
  ROLE_WRITE: "role:write",
  ROLE_SELECT: "role:select",
  ROLE_DELETE: "role:delete",
  /**
   * 查看公告
   *
   * 只读观察员**也给**：公告是面向全服的公开内容，读了不等于能改 ——
   * 与「操作日志 / 系统信息」那种会暴露人与部署形态的数据不同。
   */
  ANNOUNCEMENT_READ: "announcement:read",
  /** 发布 / 编辑 / 删除公告（会直接推送给全服玩家，属于对外发声） */
  ANNOUNCEMENT_WRITE: "announcement:write",
  /**
   * 公告投放「全服」（#963）
   *
   * 只有超管有：带 `ANNOUNCEMENT_WRITE` 的人能在**当前区**发声，一条公告打到所有区
   * 是影响面上的越级。界面上据此把「全服」选项置灰，权威判定仍在服务端（403 / 30006）。
   */
  ANNOUNCEMENT_PUBLISH_ALL: "announcement:publish-all",
  /**
   * 查看邮件投递记录
   *
   * 与 `ANNOUNCEMENT_READ` **不同，只读观察员不给**：投递记录里有玩家的**邮箱地址**
   * （个人信息），而公告是面向全服的公开内容。
   */
  MAIL_READ: "mail:read",
  /** 发送邮件（对外投递，可能触达真实用户） */
  MAIL_WRITE: "mail:write",
  /**
   * 补发游戏消息（#437，向玩家游戏内收件箱发 system / reward 消息）
   *
   * **不叫 `mail:send`**：`mail:*` 已归外发 SMTP 投递队列，两件中文都叫「发邮件」
   * 的事不能共用一个前缀。只读观察员没有这一项。
   */
  GAME_MAIL_SEND: "gameMail:send",
  /** 群发游戏消息（#438）：当前区按「全区 / 等级段」批量投递，邮件不可撤回，影响面权限 */
  GAME_MAIL_BROADCAST: "gameMail:broadcast",
  /** 群发到**所有区**（#438）：与公告的全服投放同一条口径，只给超管 */
  GAME_MAIL_BROADCAST_ALL: "gameMail:broadcast-all",
  ADMIN_READ: "admin:read",
  ADMIN_MANAGE: "admin:manage",
  /** 查看操作日志（只读观察员没有这一项） */
  AUDIT_READ: "audit:read",
  /**
   * 查看玩家行为流水（#886，登录 / 进图 / 击杀 / 拾取 / 获得 / 消耗 / 邮件 / 任务）
   *
   * 与 `AUDIT_READ` 同理，**观察员不给**：这张表记的是「某个玩家什么时候在哪做了什么」
   * （含来源 IP、捡了什么、杀了什么），是查人用的，不是业务数据。
   */
  EVENT_READ: "event:read",
  /**
   * 查看掉落记录（#805：当前地面 / 终态流水 / 怪物掉落反查）
   *
   * **观察员给**：这三页的主角是**物品**（它现在在哪、最后去哪了、谁会掉），人名只是归属者 /
   * 拾取者，与 `ROLE_READ`（已给观察员）同一量级；查人请去「玩家行为流水」。
   */
  DROP_READ: "drop:read",
  /**
   * 清空某张图的地面掉落（#805）
   *
   * **写权限，观察员不给**：这一下会删掉玩家还没捡起来的东西，不可逆。
   */
  DROP_CLEAR: "drop:clear",
  /**
   * 查看系统信息（版本 / 运行时长 / 数据库体积与行数 / 脱敏配置快照）
   *
   * 同样不给只读观察员：这一页暴露部署形态（数据文件路径、限流与保留策略的阈值），
   * 是运维信息而不是业务数据。
   */
  SYSTEM_READ: "system:read",
  /**
   * 导入配置快照（#1266）：上传 config-sync.sql 整表替换全部配置表
   *
   * 与 `GAME_CONFIG_WRITE`（逐页改数值）不同量级 —— 一次导入替换全部配置表，
   * 管理员与超级管理员持有、观察员没有。导出备份不需要它（只读，有 SYSTEM_READ 就够）。
   */
  SYSTEM_WRITE: "system:write",
  /**
   * 查看养成配置（称号 / 战魂的等级序列、属性与价格）
   *
   * 只读观察员**也给**：配置表是业务数据（玩家看到的一切数值都出自这里），
   * 读了不等于能改 —— 改动走 `GAME_CONFIG_WRITE` 单独管控。
   */
  GAME_CONFIG_READ: "gameConfig:read",
  /**
   * 修改养成配置（称号渠道与升级价格 / 战魂消耗 / 双方属性数值）
   *
   * 这份配置直接决定玩家侧数值（战斗属性、升级开销），改错一行全服生效，
   * 与「改一个角色」不同量级，单列一个权限点。
   */
  GAME_CONFIG_WRITE: "gameConfig:write",
  /**
   * 查看配置版本历史与 diff（#882）
   *
   * 与 `AUDIT_READ` 同一档：历史里有「谁在什么时候改了什么」，只读观察员没有这一项。
   */
  CONFIG_READ: "config:read",
  /**
   * 配置回滚（#882）
   *
   * 回滚是「一次改全部配置表」，敏感度高于任何单表写权限 —— 想让某人只能微调数值、
   * 不能整体回退时，这一条就是闸。
   */
  CONFIG_RESTORE: "config:restore",
  /**
   * 查看区服（区服清单是注册侧的公开信息，运营侧同样要看得见账号分布）
   *
   * 只读观察员**也给**：读区服列表不等于能改 —— 开区 / 合并走 `ZONE_WRITE` 单独管控。
   */
  ZONE_READ: "zone:read",
  /**
   * 开区 / 合并区（合并会把源区账号整体搬进目标区并作废世界内存，不可逆）
   *
   * 稀有运营操作，直接决定账号归属与 worlds 数据，单列一个权限点。
   */
  ZONE_WRITE: "zone:write",
  /**
   * 查看帮会（#388，玩家自发组织的公开信息：谁在哪个帮、多少人）
   *
   * 只读观察员**也给**：读了不等于能改 —— 改公告 / 解散走 GUILD_WRITE 单独管控。
   */
  GUILD_READ: "guild:read",
  /**
   * 改帮会公告 / 强制解散（解散会连删成员表，一群人瞬间没有帮会）
   */
  GUILD_WRITE: "guild:write",
  /**
   * 查看玩家举报（#398）
   *
   * **不给只读观察员**：举报里有「谁指控谁」与具体描述，属于个人信息一档 ——
   * 观察员的定位是看业务数据，不是查人。
   */
  REPORT_READ: "report:read",
} as const;

export type PermissionValue = (typeof PERMISSION)[keyof typeof PERMISSION];

/** 权限点中文名（与服务端 common/constants/permission.ts 的 PERMISSION_LABELS 一一对应） */
export const PERMISSION_LABELS: Record<string, string> = {
  [PERMISSION.STATS_READ]: "查看概览",
  [PERMISSION.ACCOUNT_READ]: "查看账号",
  [PERMISSION.ACCOUNT_STATUS]: "封禁 / 解封账号",
  [PERMISSION.ACCOUNT_PASSWORD]: "重置玩家密码",
  [PERMISSION.ACCOUNT_EMAIL]: "补录 / 查看玩家邮箱",
  [PERMISSION.ACCOUNT_DELETE]: "删除账号",
  [PERMISSION.ROLE_READ]: "查看角色",
  [PERMISSION.ROLE_WRITE]: "修改角色",
  [PERMISSION.ROLE_SELECT]: "切换在线角色",
  [PERMISSION.ROLE_DELETE]: "删除角色",
  [PERMISSION.ANNOUNCEMENT_READ]: "查看公告",
  [PERMISSION.ANNOUNCEMENT_WRITE]: "发布 / 编辑公告",
  [PERMISSION.ANNOUNCEMENT_PUBLISH_ALL]: "公告投放全服",
  [PERMISSION.MAIL_READ]: "查看邮件投递记录",
  [PERMISSION.MAIL_WRITE]: "发送邮件",
  [PERMISSION.GAME_MAIL_SEND]: "补发游戏消息",
  [PERMISSION.GAME_MAIL_BROADCAST]: "群发游戏消息（本区）",
  [PERMISSION.GAME_MAIL_BROADCAST_ALL]: "群发游戏消息（全服）",
  [PERMISSION.ADMIN_READ]: "查看管理员",
  [PERMISSION.ADMIN_MANAGE]: "管理管理员",
  [PERMISSION.AUDIT_READ]: "查看操作日志",
  [PERMISSION.EVENT_READ]: "查看玩家行为流水",
  [PERMISSION.DROP_READ]: "查看掉落记录",
  [PERMISSION.DROP_CLEAR]: "清空地面掉落",
  [PERMISSION.SYSTEM_READ]: "查看系统信息",
  [PERMISSION.SYSTEM_WRITE]: "导入配置快照",
  [PERMISSION.GAME_CONFIG_READ]: "查看养成配置",
  [PERMISSION.GAME_CONFIG_WRITE]: "修改养成配置",
  [PERMISSION.ZONE_READ]: "查看区服",
  [PERMISSION.ZONE_WRITE]: "开区 / 合并区",
  [PERMISSION.GUILD_READ]: "查看帮会",
  [PERMISSION.GUILD_WRITE]: "改帮会公告 / 解散帮会",
  [PERMISSION.REPORT_READ]: "查看玩家举报",
  [PERMISSION.CONFIG_READ]: "查看配置版本历史",
  [PERMISSION.CONFIG_RESTORE]: "配置回滚",
};

/**
 * 称号的获得渠道（服务端 `common/constants/game-config.ts` 的镜像）
 *
 * 与 PERMISSION 同一约定：这份只是界面展示用的镜像，权威在服务端。
 * `grant`（系统赠送）的发放逻辑暂未实现，标成它只是先把渠道记下来。
 */
export const ACQUIRE_CHANNEL = {
  UPGRADE: "upgrade",
  GRANT: "grant",
  /** 贵族等级赠送（#1974）：贵族档 `titleId` 真关联的自动获得称号（#1957 发放已实现） */
  NOBLE: "noble",
  /** 通过成就领取：手动设为该渠道后，才能被成就奖励 `rewards.titleId` 选中 */
  ACHIEVEMENT: "achievement",
  UNAVAILABLE: "unavailable",
} as const;

export const ACQUIRE_CHANNEL_LABELS: Record<string, string> = {
  [ACQUIRE_CHANNEL.UPGRADE]: "称号升级",
  [ACQUIRE_CHANNEL.GRANT]: "系统赠送",
  [ACQUIRE_CHANNEL.NOBLE]: "贵族等级赠送",
  [ACQUIRE_CHANNEL.ACHIEVEMENT]: "通过成就领取",
  [ACQUIRE_CHANNEL.UNAVAILABLE]: "无法获取",
};

/**
 * 货币道具的币种（服务端 `common/constants/money-items.ts` 的镜像）
 *
 * 取值就是**角色存档里的账本字段名**（唯一货币 `bindGold`）—— 货币道具
 * 使用后直接把面值加进对应字段，所以「币种」没有独立枚举，字段名本身即是标识。
 * 与 PERMISSION 同一约定：这份只是界面展示用的镜像，权威在服务端。
 */
export const MONEY_KIND = {
  BIND_GOLD: "bindGold",
} as const;

export const MONEY_KIND_LABELS: Record<string, string> = {
  [MONEY_KIND.BIND_GOLD]: "绑定元宝",
};

/** 货币下拉选项（与服务端 MONEY_KINDS 一致） */
export const MONEY_KIND_OPTIONS = Object.keys(MONEY_KIND_LABELS);

/** 权限点中文名（未登记的原样显示） */
export function permissionLabel(permission: string): string {
  return PERMISSION_LABELS[permission] ?? permission;
}

/**
 * 公告级别（服务端 `common/constants/announcement.ts` 的镜像）
 *
 * 与 PERMISSION 同一约定：这份只是**界面展示用的镜像**，权威在服务端 ——
 * 取值对不上时服务端会按 400 拒掉，不会静默存下一个界面认不出的级别。
 */
export const ANNOUNCEMENT_LEVEL = {
  NORMAL: "normal",
  IMPORTANT: "important",
} as const;

export const ANNOUNCEMENT_LEVEL_LABELS: Record<string, string> = {
  [ANNOUNCEMENT_LEVEL.NORMAL]: "普通",
  [ANNOUNCEMENT_LEVEL.IMPORTANT]: "重要",
};

/**
 * 公告投放范围（服务端 `common/constants/announcement.ts` 的镜像，#963）
 *
 * `zone` = 只投当前区（默认），`all` = 全服（需要 `announcement:publish-all`）。
 * 服务端存的是 `announcements.zone_id`（NULL = 全服），界面按这个枚举翻译。
 */
export const ANNOUNCEMENT_SCOPE = {
  ZONE: "zone",
  ALL: "all",
} as const;

export const ANNOUNCEMENT_SCOPE_LABELS: Record<string, string> = {
  [ANNOUNCEMENT_SCOPE.ZONE]: "当前区",
  [ANNOUNCEMENT_SCOPE.ALL]: "全服",
};

/**
 * 公告跑马灯播放模式（服务端 `common/constants/announcement.ts` 的镜像，#1955）
 *
 * - `off`：不参与定时，仍可手动点「播放」；
 * - `once`：单次时间点（playAt 到点推一次）；
 * - `daily`：每日时刻（playDailyTime，每天到点推一次）。
 *
 * 客户端不存储任何信息 —— 播放内容全部由这里配置、服务端动态推帧。
 */
export const ANNOUNCEMENT_PLAY_MODE = {
  OFF: "off",
  ONCE: "once",
  DAILY: "daily",
} as const;

export const ANNOUNCEMENT_PLAY_MODE_LABELS: Record<string, string> = {
  [ANNOUNCEMENT_PLAY_MODE.OFF]: "不定时（可手动播放）",
  [ANNOUNCEMENT_PLAY_MODE.ONCE]: "单次时间点",
  [ANNOUNCEMENT_PLAY_MODE.DAILY]: "每日时刻",
};

/** 管理员角色 */
export const ADMIN_ROLE = {
  SUPER: "super_admin",
  ADMIN: "admin",
  VIEWER: "viewer",
} as const;

export const ADMIN_ROLE_LABELS: Record<string, string> = {
  [ADMIN_ROLE.SUPER]: "超级管理员",
  [ADMIN_ROLE.ADMIN]: "管理员",
  [ADMIN_ROLE.VIEWER]: "只读观察员",
};

/** 角色中文名（未知角色原样显示） */
export function adminRoleLabel(role: string): string {
  return ADMIN_ROLE_LABELS[role] ?? role;
}

//#endregion

//#region 技能 / 状态的展示字典

/**
 * 技能 / 状态的归属（#367）
 *
 * 服务端权威定义在 `common/constants/game-config.ts` 的 `SKILL_OWNER_LABELS`，
 * 这里只做展示；取值对不上时服务端会按 400 拒掉，不会静默存下一个界面认不出的归属。
 * 枚举值（分类 / 目标类型）直接沿用客户端的 `SkillType` / `SkillTargetType` 数值，
 * 少一层映射就少一处漂移。
 */
export const SKILL_OWNER_LABELS: Record<string, string> = {
  role: "角色",
  monster: "怪物",
};

/** 归属下拉项（顺序固定：角色在前，怪物在后） */
export const SKILL_OWNER_OPTIONS: readonly { value: string; label: string }[] = [
  { value: "role", label: SKILL_OWNER_LABELS.role },
  { value: "monster", label: SKILL_OWNER_LABELS.monster },
];

/** 技能分类（键 = 客户端 SkillType：0 主动 / 1 被动 / 2 状态 / 3 回复） */
export const SKILL_CATEGORY_LABELS: Record<string, string> = {
  "0": "主动",
  "1": "被动",
  "2": "状态",
  "3": "回复",
};

/** 目标类型（键 = 客户端 SkillTargetType：0 区域 / 1 单体 / 2 群体 / 3 自身） */
export const SKILL_TARGET_TYPE_LABELS: Record<string, string> = {
  "0": "区域",
  "1": "单体",
  "2": "群体",
  "3": "自身",
};

/** 释放行为（#1166；与服务端 `SKILL_BEHAVIOR_VALUES` 同集合） */
export const SKILL_BEHAVIOR_LABELS: Record<string, string> = {
  attack: "单体攻击",
  status: "自身状态",
  dash: "自身突进",
};

/**
 * 角色 / 怪物动作中文名（**唯一权威在服务端**，管理端与客户端读同一份）
 *
 * - 角色 11 段：`server/src/common/constants/role-actions.ts` → 快照 `speedSettings.roleActionLabels`
 * - 怪物 5 段：`server/src/common/constants/monster-actions.ts` → 快照 `speedSettings.monsterActionLabels`
 *
 * 两套资源的键集、中文名、帧段顺序各自独立；本文件只放首屏镜像，登录后
 * `ensureGameData()` 会用服务端快照原地覆写（对象引用恒定，避免多处手写漂移）。
 */
export const ROLE_ACTION_LABELS: Record<string, string> = {
  stand: "站立",
  walk: "行走",
  run: "奔跑",
  other: "其他",
  attack_crit: "暴击",
  attack_normal: "普通攻击",
  attack_jump: "跳跃攻击",
  attack_remote: "远程攻击",
  crouch: "蹲下",
  injured: "受击 / 后仰",
  die: "倒地",
};

export const MONSTER_ACTION_LABELS: Record<string, string> = {
  stand: "待机",
  walk: "行走",
  attack: "攻击",
  injured: "受击",
  die: "死亡",
};

/** 快照到达后原地覆写两套中文名（保持对象引用恒定） */
export function applyActionLabels(
  role?: Record<string, string>,
  monster?: Record<string, string>,
): void {
  for (const [key, value] of Object.entries(role ?? {})) {
    if (typeof value === "string" && value) ROLE_ACTION_LABELS[key] = value;
  }
  for (const [key, value] of Object.entries(monster ?? {})) {
    if (typeof value === "string" && value) MONSTER_ACTION_LABELS[key] = value;
  }
}

/** 角色动作中文名（兼容旧引用） */
export const SKILL_ACTION_LABELS = ROLE_ACTION_LABELS;

/**
 * 施法动作下拉项（#1166；键 = 客户端 `types/animation.ts` 的 `ACTION` 枚举，**逐值一致**）
 *
 * 显示名直接取 `ROLE_ACTION_LABELS` / `MONSTER_ACTION_LABELS`（服务端权威）；以前是自由文本输入，
 * 填错动作键客户端就不播动画（还不报错），改下拉后配错的可能性归零。
 * `die` 不当施法动作，不进下拉 —— 配它等于让角色当场躺下。
 */
export const SKILL_ACTION_OPTIONS: readonly { value: string; label: string; hint: string }[] = [
  { value: "", label: "（不播动作）", hint: "释放时不改变角色动画" },
  { value: "stand", hint: "原地施法，多数持续型技能用它" },
  // #1251：怪物普攻与施法统一播 attack 段（怪物攻击不区分远近动画），不再读此字段
  { value: "attack", hint: "怪物素材的攻击动作；怪物技能统一播它" },
  { value: "attack_crit", hint: "近战挥砍动作（角色专用，普通攻击段）" },
  { value: "attack_normal", hint: "普通攻击段（角色专用，帧 264-325）" },
  { value: "attack_jump", hint: "跳跃攻击段（角色专用，帧 328-391）" },
  { value: "attack_remote", hint: "远程攻击段（角色专用，帧 392-453；怪物素材包没有）" },
  { value: "other", hint: "其他（每方向 1 帧素材试验段）" },
  { value: "crouch", hint: "蹲下（每方向 2 帧素材试验段）" },
  { value: "walk", hint: "一般不当施法动作" },
  { value: "run", hint: "一般不当施法动作（怪物素材无此段）" },
  { value: "injured", hint: "一般不当施法动作" },
].map((option) => ({
  ...option,
  label: option.value
    ? (ROLE_ACTION_LABELS[option.value] ?? MONSTER_ACTION_LABELS[option.value] ?? option.value)
    : "（不播动作）",
}));

/** 状态来源 */
export const STATUS_SOURCE_LABELS: Record<string, string> = {
  skill: "技能",
  equipment: "装备",
  privilege: "特权",
  // 贵族等级（#1798）：贵族档位激活的永久特权状态，与一般「特权」区分开便于按来源筛选
  noble: "贵族等级",
  other: "其他",
};

//#endregion

//#region 展示用的字典

// 职业名 / 性别名**不在这里** —— 它们的权威定义在客户端（`configs/role.occupations`
// 与 `types/role.ts` 的枚举注释），由 `tools/gen-shared-data.cjs` 快照成公共生成物，
// 本目录的 `./gameData` 直接引用那一份（三端同一个文件，谁都不许自己抄一份）。
// 此前这里手写过一张 `OCCUPATION_LABELS` / `SEX_LABELS`，客户端改了这边不会知道。

/**
 * 背包格子的行 / 列上限（与服务端 role-data.util.ROLE_BAG_AXIS_MAX 一致）
 *
 * 界面用它做输入约束（只是体验，服务端才是权威）。
 */
export const ROLE_BAG_AXIS_MAX = 64;

/** 口令长度约束（与服务端 modules/admin/dto/password.dto 一致；界面预校验用，服务端才是权威） */
export const PASSWORD_MIN_LENGTH = 6;
export const PASSWORD_MAX_LENGTH = 32;

/** 时间戳 → 本地时间文本（空值显示 —） */
export function formatTime(value: number | null | undefined): string {
  if (!value) return "—";
  const date = new Date(value);
  const pad = (num: number) => String(num).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

/** 时间戳 → 本地时间文本（到秒）。操作日志要按秒看顺序，故不复用上面那个到分的版本 */
export function formatTimeFull(value: number | null | undefined): string {
  if (!value) return "—";
  const date = new Date(value);
  const pad = (num: number) => String(num).padStart(2, "0");
  return `${formatTime(value)}:${pad(date.getSeconds())}`;
}

/**
 * 字节 → 人读（`340 B` / `1.2 MB`）
 *
 * 内存与数据文件体积的量级跨度很大（几十 KB 到几 GB），统一在这里换算一次，
 * 界面上就不会出现「12345678 字节」这种要自己数位数的数字。`null`/非有限值显示 —（内存库没有文件体积）。
 */
export function formatBytes(value: number | null | undefined): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return "—";
  if (value < 1024) return `${value} B`;
  const units = ["KB", "MB", "GB", "TB"];
  let size = value / 1024;
  let index = 0;
  while (size >= 1024 && index < units.length - 1) {
    size /= 1024;
    index += 1;
  }
  return `${size < 10 ? size.toFixed(1) : Math.round(size)} ${units[index]}`;
}

/** 时间戳 → `<input type="datetime-local">` 的值（本地时区，空值给空串） */
export function msToLocalInput(value: number | null | undefined): string {
  if (!value) return "";
  const date = new Date(value);
  const pad = (num: number) => String(num).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

/** `<input type="datetime-local">` 的值 → 毫秒时间戳（空串或非法值给 undefined） */
export function localInputToMs(text: string): number | undefined {
  if (!text) return undefined;
  const ms = new Date(text).getTime();
  return Number.isFinite(ms) ? ms : undefined;
}

//#endregion

//#region 封禁（原因 / 时长 / 到期）

/** 封禁时长快选；`null` = 永久。界面只做快选，服务端接收任意 1~8760 的整数小时 */
export const BAN_DURATION_PRESETS: readonly { hours: number | null; label: string }[] = [
  { hours: 1, label: "1 小时" },
  { hours: 6, label: "6 小时" },
  { hours: 24, label: "1 天" },
  { hours: 72, label: "3 天" },
  { hours: 168, label: "7 天" },
  { hours: 720, label: "30 天" },
  { hours: null, label: "永久" },
];

/** 封禁原因长度上限（与服务端 dto/query.dto 的 UpdateAccountStatusDto 一致） */
export const BAN_REASON_MAX_LENGTH = 100;

/** 封禁时长上限（小时，一年）—— 与服务端 BAN_DURATION_MAX_HOURS 同口径 */
export const BAN_DURATION_MAX_HOURS = 24 * 365;

/** 毫秒时长 → 人话（口径与后端 humanizeDuration 一致：已经有「天」就不报分钟） */
export function formatDuration(ms: number): string {
  const totalMinutes = Math.max(1, Math.ceil(ms / 60_000));
  const days = Math.floor(totalMinutes / 1440);
  const hours = Math.floor((totalMinutes % 1440) / 60);
  const minutes = totalMinutes % 60;
  const parts: string[] = [];
  if (days > 0) parts.push(`${days} 天`);
  if (hours > 0) parts.push(`${hours} 小时`);
  if (minutes > 0 && days === 0) parts.push(`${minutes} 分钟`);
  return parts.join(" ") || "1 分钟";
}

/**
 * 封禁的展示状态
 *
 * **不能只看 `status`**：后端为了让「到期自动解封」不依赖定时器，判定一律按时间算，
 * 于是库里可能出现 `status = disabled` 而 `banUntil` 已经过去的情况（定时器最多晚一分钟扫到）。
 * 那种账号现在就能登录 —— 界面必须用与后端同一套判据，否则会把一个能玩的号显示成封禁中。
 */
export function banStateOf(
  account: { status: string; banUntil: number | null },
  now: number = Date.now(),
): { banned: boolean; expired: boolean; text: string } {
  if (account.status !== "disabled") return { banned: false, expired: false, text: "正常" };
  if (account.banUntil !== null && account.banUntil <= now) return { banned: false, expired: true, text: "封禁已到期" };
  if (account.banUntil === null) return { banned: true, expired: false, text: "永久封禁" };
  return { banned: true, expired: false, text: `封禁中 · 剩余 ${formatDuration(account.banUntil - now)}` };
}

//#endregion

//#region 操作日志的展示字典

/** 审计目标类型中文名 */
export const AUDIT_TARGET_LABELS: Record<string, string> = {
  account: "玩家账号",
  role: "角色",
  admin: "管理员",
  announcement: "公告",
  mail: "邮件",
  gameMail: "游戏内消息（群发）",
  title: "称号配置",
  soul: "战魂配置",
  rank: "军衔配置",
  equipment: "装备配置",
  drug: "药品配置",
  moneyItem: "货币物品",
  levelScroll: "升级卷轴",
  skillBook: "技能书",
  item: "物品配置",
  monster: "怪物配置",
  npc: "NPC 配置",
  mall: "商城定价",
  fashion: "时装配置",
  dropTable: "掉落表",
  monsterDrop: "怪物掉落",
  skill: "技能配置",
  status: "状态配置",
  growthScalar: "成长参数",
  levelCurve: "等级曲线",
  guild: "帮会",
  equipAlign: "装备外观对齐",
  equipInAlign: "装备内观对齐",
  uiEffect: "界面特效",
  runtimeParams: "运行时参数",
  combatWeights: "战斗力权重",
  guideSteps: "新手引导步骤",
  /** 副本配置（dungeons）：增删改副本定义 */
  dungeon: "副本配置",
  /** 配置版本（#882）：回滚的目标类型 —— 一次改全部配置表，不是任何单张表的日志 */
  config: "配置版本",
};

/** 目标类型中文名（未知类型原样显示） */
export function auditTargetLabel(type: string | null | undefined): string {
  if (!type) return "—";
  return AUDIT_TARGET_LABELS[type] ?? type;
}

/**
 * 动作中文名
 *
 * 键 = 接口的 `operationId`（审计日志里的 action 就是它，两处永远是同一个字符串）。
 * 这里只做**展示**：界面上的「动作」下拉是从 `/admin/audit-logs/actions` 拉的，
 * 出现没登记过的动作时原样显示标识符，不影响任何逻辑。
 */
export const AUDIT_ACTION_LABELS: Record<string, string> = {
  "auth.register": "玩家注册",
  "auth.login": "玩家登录",
  "adminAuth.register": "管理员注册",
  "adminAuth.login": "管理员登录",
  "adminAuth.changePassword": "管理员改密（自己）",
  "adminAccount.updateStatus": "封禁 / 解封玩家账号",
  "adminAccount.remove": "删除玩家账号",
  "adminAccount.purgeRoles": "清空账号角色",
  "adminAccount.resetPassword": "重置玩家密码",
  "adminAccount.kick": "把玩家踢下线",
  "adminAdmin.update": "修改管理员（角色 / 启停）",
  "adminAdmin.remove": "删除管理员",
  "adminAdmin.resetPassword": "重置管理员密码",
  "adminRole.patch": "修改角色",
  "adminRole.remove": "删除角色",
  "adminRole.batchRemove": "批量删除角色",
  "adminRole.select": "设为在线角色",
  "adminAnnouncement.create": "发布公告",
  "adminAnnouncement.update": "编辑公告",
  "adminAnnouncement.remove": "删除公告",
  "adminMail.send": "发送邮件",
  "adminMail.retry": "重投邮件",
  "adminGameMail.send": "补发游戏消息",
  "adminUiEffect.save": "保存特效参数",
  "adminMoneyItem.create": "新建货币物品",
  "adminMoneyItem.update": "编辑货币物品",
  "adminMoneyItem.delete": "删除货币物品",
  "adminConfig.restore": "回滚配置到某一版",
  "role.create": "创建角色",
  "role.save": "保存角色进度",
  "role.remove": "删除角色",
  "role.select": "选择角色（进游戏）",
};

/** 动作中文名（未登记的原样返回标识符） */
export function auditActionLabel(action: string): string {
  return AUDIT_ACTION_LABELS[action] ?? action;
}

//#endregion
