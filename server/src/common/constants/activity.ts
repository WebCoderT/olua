/**
 * 客户端活动入口（活动配置）的取值域与校验常量
 *
 * 一行 = 一个「客户端固定 key 对应的活动入口」：管理端只配名称 + 固定 key + 启停，
 * 客户端按钮脚本按住同一把 key 读后台开启活动，据此显隐入口并打开对应弹窗。
 * 活动表不 seed（与抽奖奖池同口径：运营在管理端自己添加）。
 */

/** 活动名称长度 */
export const ACTIVITY_NAME_MAX = 40;

/** 固定 key 长度（与客户端按钮脚本上的 activityKey 对齐） */
export const ACTIVITY_KEY_MAX = 64;

/**
 * 固定 key 格式：小写字母开头，只含小写字母 / 数字 / 下划线
 *
 * 例：`mo_long_bao_zang`（魔龙宝藏）。客户端 prefab 上的 key 是静态烘值，
 * 约束成标识符风格避免大小写 / 空格导致前后端对不上。
 */
export const ACTIVITY_KEY_PATTERN = /^[a-z][a-z0-9_]*$/;
