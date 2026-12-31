import type { TextRef } from "../types/common";

/**
 * 界面文案（**唯一来源**）
 *
 * 核心代码（ui/、skills/）只做逻辑，不写任何面向玩家的中文：
 * - 静态文案：`uiTexts.xxx`
 * - 带数据：模板里写 `{占位符}`，调用处传 params（如 `getText("soul_bind_gold_tip", { need: 100 })`）
 * - 校验/拒绝原因：产出 `TextRef`（见 GameHelper），由提示层统一取文案
 *
 * 命名：`*_tip` = 浮动提示（可能带错误色）；`reject_*` = 穿戴/进图校验原因；
 * `label_*` = 界面上的固定标签；`hover_*` = 悬停详情的行模板；`progress_*` = 加载进度。
 * 自查：`node tools/audit-config-leak.cjs`（ui/ 里出现中文即报警）。
 */
export const uiTexts = {
  //#region 浮动提示：三条成长线共用（称号 / 战魂 / 军衔）
  /** 运营一档都没开放（链为空）—— 与「已满级」「断链」分开，别把没开放的线说成玩家满级了 */
  title_growth_closed_tip: "称号升级暂未开放",
  soul_growth_closed_tip: "战魂升级暂未开放",
  rank_growth_closed_tip: "军衔晋升暂未开放",
  /** 升级弹窗左列表在链为空时的占位（不铺一排假卡片） */
  label_growth_chain_empty: "暂未开放",

  //#region 浮动提示：战魂
  /** 战魂已到最高阶 */
  soul_max_tip: "战魂已满级",
  /** 当前阶不在运营配置的成长链上（与「满级」区分：是路被改了，不是到头了） */
  soul_chain_locked_tip: "当前战魂不在可升级的成长链上，无法续升",
  /** 绑定元宝不足以升级（{need} = 所需绑定元宝） */
  soul_bind_gold_tip: "绑定元宝不足，升级需要 {need}",
  /** 战魂升级成功（{level} 阶 · {label}） */
  soul_upgrade_tip: "战魂升级成功：{level} 阶 · {label}",

  //#region 浮动提示：称号
  /** 称号已到最高阶 */
  title_max_tip: "称号已满级",
  /** 当前称号不在运营配置的成长链上（渠道被改成非「称号升级」，或这一级被移出链） */
  title_chain_locked_tip: "当前称号不在可升级的成长链上，无法续升",
  /** 绑定元宝不足以升级（{need} = 所需绑定元宝） */
  title_bind_gold_tip: "绑定元宝不足，升级需要 {need}",
  /** 称号升级成功（{level} 阶 · {label}） */
  title_upgrade_tip: "称号升级成功：{level} 阶 · {label}",

  //#region 浮动提示：军衔
  /** 军衔已到最高阶 */
  rank_max_tip: "军衔已满衔",
  /** 当前阶不在进阶链上（军衔按阶连续，正常不会出现；留作三条线同一口径的兜底） */
  rank_chain_locked_tip: "当前军衔不在进阶链上，无法晋升",
  /** 绑定元宝不足以晋升（{need} = 所需绑定元宝） */
  rank_bind_gold_tip: "绑定元宝不足，晋升需要 {need}",
  /** 军衔晋升成功（{level} 阶 · {label}） */
  rank_upgrade_tip: "军衔晋升：{level} 阶 · {label}",

  //#region 浮动提示：物品与背包
  /** 该物品没有可用的使用方式 */
  good_unsupported_tip: "该物品暂无可以使用的方式",
  /** 该物品不能穿戴 */
  equip_unsupported_tip: "该物品不能穿戴",
  /** 背包已满，脱不下装备 */
  bag_full_tip: "背包已满，无法脱下装备",
  /** 槽位里的装备已不在配置表中 */
  equip_missing_tip: "该装备已不存在",
  /** 整理完成 */
  bag_tidy_tip: "背包已整理",
  /** 背包本身已经整齐，无需整理 */
  bag_tidy_noop_tip: "背包已经很整齐了",
  /** 批量回收无可回收装备 */
  bag_recycle_empty_tip: "背包里没有可回收的装备",
  /** 批量回收结果（{count} 件 · {price} 绑定元宝） */
  bag_recycle_tip: "回收 {count} 件装备，获得 {price} 绑定元宝",
  /** 批量回收二次确认（{count} 件 · {price} 绑定元宝） */
  bag_recycle_confirm_tip: "将回收 {count} 件装备，可得 {price} 绑定元宝（再点一次确认）",
  /** 背包满触发自动回收的结果（{count} 件 · {price} 绑定元宝；#1278，只回收勾选清单里的东西） */
  auto_recycle_tip: "背包已满，自动回收 {count} 件，获得 {price} 绑定元宝",
  /** #1289 */
  auto_recycle_scan_tip: "自动回收 {count} 件，获得 {price} 绑定元宝",
  /** #2139：自动回收弹窗说明行（只列部位勾选，勾了就回收该部位全部等级；文字烘在 prefab） */
  auto_recycle_hint: "勾选要回收的部位（勾选后自动生效）",
  /** 自动回收弹窗标题（openFrame 外壳与 prefab 烘的样板字同源，#1871） */
  auto_recycle_title: "自动回收",
  /** 自动回收弹窗内「一键回收」按钮（按当前勾选清单立即执行，保留两步确认） */
  label_auto_recycle_now: "一键回收",
  /** 自动使用弹窗的说明行（文字烘在 prefab） */
  auto_use_hint: "勾选后：背包里只要有就自动使用（药品血蓝不满才喝）",
  /** 自动使用弹窗标题（openFrame 外壳与 prefab 烘的样板字同源，#1871） */
  auto_use_title: "自动使用",
  /** 自动使用弹窗清单空态（配置里没有可使用物品） */
  auto_use_empty_list: "暂无可使用的物品",
  /** 自动使用一次扫描的批量结果（#1304：一次请求用掉多件，只飘一条合计） */
  auto_use_scan_tip: "自动使用 {count} 件物品",
  /** 右键菜单「批量使用」的结果（#2064：一整格一次用掉，只飘一条合计） */
  bag_use_all_tip: "共使用 {count} 件物品",
  /** 进入丢弃模式 */
  bag_discard_mode_tip: "点击物品即可丢弃（整格丢弃，不可恢复）",
  /** 丢弃的两步确认（第一次点击，{name} 物品名 · {count} 整格数量） */
  bag_discard_confirm_tip: "再点一次丢弃「{name}」×{count}，丢弃后无法恢复",
  /** 销毁确认框标题（拖出背包弹窗时弹出，见 components/dialogs/ConfirmDialog） */
  bag_discard_confirm_title: "销毁物品",
  /** 销毁确认框正文（{name} 物品名 · {count} 整格数量） */
  bag_discard_confirm_text: "确定销毁「{name}」×{count}？销毁后无法恢复。",
  /** 右键菜单「卖出」的二次确认（#2058；{name} 物品名 · {count} 整格数量） */
  bag_sell_confirm_title: "卖出物品",
  bag_sell_confirm_text: "确定卖出「{name}」×{count}？换绑定元宝，卖出后无法撤回。",
  /** 丢弃完成（{name} · {count}） */
  bag_discard_done_tip: "已丢弃「{name}」×{count}",
  /** 格子里没有可丢弃的物品 */
  bag_discard_empty_tip: "这里没有可丢弃的物品",
  /** 药品效果未实现 */
  drug_unsupported_tip: "该药品效果暂未开放",
  /** 血量已满 */
  drug_full_tip: "血量已满",
  /** 魔法值已满 */
  drug_mp_full_tip: "魔法值已满",
  /** 使用货币道具（{name} 道具名 · {amount} 本次入账 · {currency} 货币名 · {balance} 入账后余额） */
  money_use_success_tip: "使用「{name}」：+{amount} {currency}（当前 {balance}）",
  /** 该道具暂时用不了（服务端表里没有这一行 / 面额没配 / 币种认不出） */
  money_use_invalid_tip: "该道具暂时用不了",
  /** 使用升级卷轴（{name} 道具名 · {from} 使用前等级 · {level} 使用后等级） */
  level_scroll_use_success_tip: "使用「{name}」：等级 {from} → {level}",
  return_stone_use_invalid_tip: "这个道具不能当回城石用",
  return_stone_use_success_tip: "使用「{name}」：回城 → {map}",
  /** 使用红包（#1798：{name} 道具名 · {amount} 额度（元） · {granted} 到手绑定元宝 · {recharge} 累计充值额度（元）） */
  red_packet_use_success_tip: "使用「{name}」：+{granted} 绑定元宝（{amount} 元，累计充值 {recharge} 元）",
  /** 该道具暂时用不了（不是红包 / 服务端红包表里没有这一行 / 额度没配） */
  red_packet_use_invalid_tip: "该道具暂时用不了",
  /** 使用礼包（#2170：{name} 礼包名 · {items} 获得的物品清单） */
  gift_use_success_tip: "使用「{name}」：获得 {items}",
  /** 该道具暂时用不了（不是礼包 / 服务端礼包表里没有这一行） */
  gift_use_invalid_tip: "该道具暂时用不了",
  /** 该道具暂时用不了（不是升级卷轴 / 服务端卷轴表里没有这一行） */
  level_scroll_use_invalid_tip: "该道具暂时用不了",
  /** 使用技能书（#2164：{name} 道具名 · {skill} 教会技能 id）；已学会时服务端拒且不退书 */
  skill_book_use_success_tip: "使用「{name}」：学会技能 {skill}",
  skill_book_use_invalid_tip: "该道具暂时用不了",
  /** 等级不在这一卷的区间里（{name} 道具名 · {min} 下限 · {max} 上限 · {level} 当前等级） */
  level_scroll_level_out_of_range_tip: "「{name}」只能在 {min} ~ {max} 级使用（当前 {level} 级）",
  /**
   * 等级不在这一卷的区间里 —— **转生角色**（#2047）：
   * 面板上是「3转300级」，判定用的是累计等级（{level}），两个数不一样时必须都报出来，
   * 否则玩家会以为服务端算错了（{current} 当前等级 · {level} 累计等级）
   */
  level_scroll_level_out_of_range_tip_reborn: "「{name}」只能在 {min} ~ {max} 级使用（当前 {current} 级，累计 {level} 级）",
  /** 复活请求失败（服务端拒绝或网络不通；死亡弹窗保留可重试） */
  revive_failed_tip: "复活失败，请稍后重试",

  //#region 通用 NPC 对话框（#1337；固定文案烘进 prefab，这里只留随数据变化的模板与提示）
  /** 后台没配对话文案且没有可操作任务时的兜底 */
  npc_dialog_empty: "（这位 NPC 还没有话要说。）",
  /** NPC 名字没进快照时的兜底 */
  npc_dialog_unknown: "旅人",
  /** 名牌下的来源标识（{id} = NPC id） */
  npc_dialog_meta: "NPC {id}",
  /** 实时通道未连接时点「打开副本」的提示 */
  dungeon_enter_offline_tip: "实时通道未连接，暂时无法进入副本，请稍后重试",
  /** 服务端拒绝进副本时的兜底提示（{label} = 副本名） */
  dungeon_enter_reject: "暂时无法进入「{label}」，请稍后重试",
  /** 副本不存在或配置已删除 */
  reject_dungeon_unknown: "副本不存在或配置已删除，请联系管理员",
  /** 等级不足（{label} = 副本名，{level} = 需要等级） */
  reject_dungeon_level: "等级不足：进入「{label}」需要 {level} 级",
  /** 副本未开放（{label} = 副本名） */
  reject_dungeon_disabled: "「{label}」暂未开放",
  /** 本场已结束（{label} = 副本名） */
  reject_dungeon_closed: "「{label}」本场已结束，请重新进入",
  /** 本场已超时（{label} = 副本名） */
  reject_dungeon_expired: "「{label}」本场已超时，请重新进入",
  /** 今日次数已用完（{label} = 副本名，{need} = 每日上限） */
  reject_dungeon_limit: "今日进入「{label}」的次数已用完（每天 {need} 次）",
  /** 队友今日次数已用完（{label} = 副本名，{need} = 每日上限） */
  reject_dungeon_member_limit: "队友今日进入「{label}」的次数已用完（每天 {need} 次）",
  /** 需要组队（{label} = 副本名） */
  reject_dungeon_party: "「{label}」需要组队才能进入",
  /** 队伍人数不符（{label} = 副本名，{need} = 要求人数） */
  reject_dungeon_players: "队伍人数不符合「{label}」要求（需 {need} 人）",
  /** 当前区服不可进入 */
  reject_dungeon_zone: "当前区服暂不可进入副本",
  /** 战斗中不可进入 */
  reject_dungeon_combat: "战斗中无法进入副本，请先脱离战斗",
  /** 副本已满（{label} = 副本名，{need} = 人数上限） */
  reject_dungeon_full: "「{label}」人数已满（上限 {need} 人）",
  /** 不在本场名单（{label} = 副本名） */
  reject_dungeon_forbidden: "你不在「{label}」本场名单中",

  //#region 浮动提示：拾取
  /** 背包满导致拾取失败（成功拾取不再飘字：物品进包的反馈在背包与地面节点上） */
  pickup_full_tip: "背包已满",
  /** 多件物品并列时的分隔符 */
  label_list_separator: "、",
  /** 单件物品的「名称 x数量」写法 */
  label_good_count: "{name} x{count}",
  /** 装备格右下角角标（装备恒不可叠加，数量位改显等级）：{level} = 装备等级 */
  good_slot_equip_level: "Lv.{level}",

  //#region 浮动提示：同类合并
  /** 多条顶部飘字合并到同一条时的分隔符 */
  tip_batch_separator: " · ",
  /** 多条货币入账合并后的简短写法（{value} = 合计绑定元宝） */
  tip_merged_bind_gold: "共获得 {value} 绑定元宝",

  //#region 浮动提示：拾取失败（#804 / docs/18 §6.4 的九种 code，每种都有话说）
  /**
   * 别人的掉落还在保护期（{owner} 归属者名字 · {n} 剩余秒数）
   *
   * 服务端也会回同样的意思，但那条要等一个来回；本地预判能省掉这次请求，
   * 提示就提前量出来了（判不出来时不拦，见 DropRule.canPickLocally）。
   */
  drop_protected_tip: "「{owner}」击杀的物品，{n} 秒后可拾取",
  /** 已经被别人捡走了（{name} = 拾取者名字） */
  drop_already_picked_tip: "物品已被「{name}」拾取",
  /** 过期了（服务端清场掉了，玩家主动点它时给一句解释） */
  drop_expired_tip: "物品已消失",
  /** 站得太远（服务端拾取距离闸拒了） */
  drop_too_far_tip: "距离太远，请靠近后再拾取",
  /** 不在同一张图上（换图时的迟到请求） */
  drop_not_on_map_tip: "不在同一地图，无法拾取",
  /** 这件掉落物服务端已经没有了（不再无限重试，节点直接收掉） */
  drop_unknown_tip: "物品已不存在",
  /** 物品被运营下架了（配置里查不到这件东西） */
  drop_item_gone_tip: "该物品已下架，无法拾取",
  /** 登录态异常（角色被踢 / 账号已下线）：拾取链路整体不可用，提示重登 */
  drop_login_abnormal_tip: "登录状态异常，请重新登录",
  /** 其余没归类的失败（服务端加了新 code 而客户端还没跟上时兜底） */
  drop_pick_failed_tip: "拾取失败，请稍后再试",
  /** 归属者前缀（{name} = 归属者名字；只在别人的掉落上出现，保护期内可见） */
  drop_owner_prefix: "{name}的",
  /** 稀有掉落全服公告（{killer} 击杀者 · {map} 地图名 · {monster} 怪物名 · {items} 物品列表） */
  drop_notice_tip: "{killer} 在 {map} 击败 {monster}，掉落 {items}",

  //#region 浮动提示：商城
  /** 购买成功（{name} = 物品全名，{price} = 成交价） */
  mall_buy_success_tip: "购买成功：{name}（{price} 绑定元宝）",
  /** 绑定元宝不足 */
  mall_bind_gold_not_enough_tip: "绑定元宝不足，无法购买",
  /** 商品已下架（id 解析不到配置，或该物品不在商城上架范围） */
  mall_good_missing_tip: "该商品已下架",
  /** 商城购买按钮 */
  label_mall_buy: "购 买",
  /** 购买等级不足时的按钮文案（{level} = 商城配置的购买等级；按钮同时置灰禁点，#758） */
  mall_level_lock: "{level} 级解锁",
  /** 当前分类没有商品 / 商城还没建分类时的空提示（#758） */
  mall_empty_tip: "暂无商品，请稍后再来",
  /**
   * 卡片品质行里表示「药品」的那两个字（#763）
   *
   * 药品没有前后缀，那一行不能空着：空着会和「品质配置异常」看起来一样。
   */
  mall_good_kind_drug: "药品",
  /**
   * 卡片品质行里表示「时装」的那两个字（#2088）
   *
   * 时装在商城是可上架商品但不进背包（买进 fashionsOwned），类别行同样不能空着。
   */
  mall_good_kind_fashion: "时装",
  /**
   * 卡片品质行里表示「技能书」的那三个字（#2164：商城可上架技能书）
   *
   * 技能书不是药品也不是时装，类别行不能跟着写「药品」——买了用不了的书要看清楚。
   */
  mall_good_kind_skill_book: "技能书",
  /**
   * 卡片品质行里表示「礼包」的那两个字（商城上架礼包后类别行不能写成「药品」）
   */
  mall_good_kind_gift: "礼包",
  /**
   * 卡片品质行里表示「货币道具」的那四个字（#2352：商城上架货币道具，使用后入账绑定元宝）
   */
  mall_good_kind_money: "货币道具",
  /**
   * 卡片品质行里表示「物品」（材料 / 其它）的那两个字（#2362：商城上架 items 后类别行不能写成「药品」）
   */
  mall_good_kind_item: "物品",
  /**
   * 卡片品质行里表示「回城石」的那三个字（商城上架回城石后类别行不能写成「物品」）
   */
  mall_good_kind_return_stone: "回城石",
  /**
   * 卡片品质行里表示「升级卷轴」的那四个字（商城上架升级卷轴后类别行不能写成「物品」）
   */
  mall_good_kind_scroll: "升级卷轴",
  /**
   * 商城卡片上的价格（{value} = configs/mall.getMallPrice 的结果）
   *
   * 带单位：卡片右侧孤零零一个数字会被读成「数量」而不是「要花多少」。
   */
  mall_price: "{value} 绑元",
  /**
   * 贵族折扣生效时的价格：{value} = 折后价，{original} = 后台配置的原价（都已按万格式化）。
   * 折前折后一起显示，玩家能看出省了多少；没折扣时仍用 mall_price，不出现两个相同数字。
   */
  mall_price_discount: "{value}({original}) 绑元",
  /** 商城分页：翻页按钮文案与页码（{page} = 当前页，{total} = 总页数，见 configs/mall.getMallGoods 分页） */
  label_mall_first_page: "首 页",
  label_mall_prev_page: "上一页",
  label_mall_next_page: "下一页",
  label_mall_last_page: "末 页",
  mall_page_indicator: "第 {page} / {total} 页",
  /**
   * 限购与库存（#846）
   *
   * 卡片只有 100 高、塞不下第四行，所以这两条挤在**品质行左侧**（品质行让出价格那一段宽度
   * 之后还剩一截），由 SHRINK 兜长文案：
   * - `mall_daily_bought`：今天买了几件 / 每天限购几件（只有配置了每日限购才显示）
   * - `mall_lifetime_bought`：累计买了几件 / 终生限购几件（只有配置了终生限购才显示，与每日限购互斥）
   * - `mall_stock_left`：全服还剩几件（只有配置了库存才显示）
   * - `mall_extra_sep`：两条同时存在时的分隔符
   */
  mall_daily_bought: "今日{bought}/{limit}",
  mall_lifetime_bought: "终生{bought}/{limit}",
  mall_stock_left: "剩{count}",
  mall_extra_sep: " · ",
  /** 限购 / 库存用尽时按钮文案（按钮同时置灰禁点；服务端仍是权威，50029 / 50030 / 50048） */
  mall_sold_out: "已售罄",
  mall_daily_full: "今日买满",
  mall_lifetime_full: "已买满",

  //#region 浮动提示 / 标签：抽奖（#1818）
  /** 抽奖弹窗标题（#1875 布局内联，标题单一真相迁这里） */
  lottery_dialog_title: "抽奖",
  /** 还没建奖池 / 奖池全停用时的空提示（服务端只下发启用且有奖品的池） */
  lottery_empty_tip: "暂无可用奖池",
  /** 启用了但还没配奖品的池：页签可见，但抽奖键置灰 */
  lottery_pool_empty_tip: "该奖池暂无奖品",
  /** 顶部小结：奖池名 + 每抽消耗（{name} = 奖池名，{value} = cost_bind_gold） */
  lottery_pool_summary: "{name} · 每次消耗 {value} 绑定元宝",
  /** #2031 翻页行页码：当前页/总页数 + 奖池总件数（概率仍按全量算，分页只切展示范围） */
  lottery_page_indicator: "{page}/{count}页 · 共{total}件",
  /** 结果视图的小结（十连 / 单抽开奖后，列表换成奖品清单） */
  lottery_result_heading: "本次获得",
  /** NPC 商店弹窗标题（#1875 布局内联，标题单一真相迁这里） */
  npc_shop_dialog_title: "商店",
  /** 页脚左侧的今日次数：配置了每日限抽（{drawn} = 已抽，{limit} = 上限；服务端权威） */
  lottery_daily_drawn: "今日已抽 {drawn}/{limit} 次",
  /** 页脚左侧的今日次数：未配置限抽（daily_limit = 0） */
  lottery_daily_unlimited: "今日已抽 {drawn} 次",
  /** 奖品行右侧的概率（{pct} = 服务端按 weight/Σweight 算好的百分数，一位小数） */
  lottery_chance: "概率 {pct}%",
  /** 奖品行 / 结果行的件数（{count} = 件数） */
  lottery_count_suffix: "x{count}",
  /** 抽奖按钮（gold 档；扣费与入包都在服务端，失败提示由请求层弹） */
  label_lottery_draw_one: "单 抽",
  label_lottery_draw_ten: "十 连",
  /** 结果视图的返回按钮（回到奖池陈列） */
  label_lottery_back: "返 回",
  //#endregion

  //#region 浮动提示：技能
  /** 技能未学习（{skill}） */
  skill_not_learned_tip: "尚未学习 {skill}",
  /** 技能冷却中（{skill}） */
  skill_cooldown_tip: "{skill} 冷却中",
  /** 技能释放飘字（{skill} 技能名，{level} 技能等级） */
  skill_cast_tip: "{skill}(Lv.{level})",
  /** 魔法值不足（当前 {mp}，需要 {cost}） */
  skill_mp_tip: "魔法值不足（当前 {mp}，需要 {cost}）",
  /** 要求合法目标的攻击技能无选中目标（{skill}） */
  skill_no_target_tip: "{skill} 无目标无法攻击",
  /** 超出技能距离 */
  skill_distance_tip: "距离太远，无法攻击！",
  /** 右键开启客户端自动释放（{skill}） */
  skill_auto_on_tip: "{skill} 已允许自动释放",
  /** 右键关闭客户端自动释放（{skill}） */
  skill_auto_off_tip: "{skill} 已取消自动释放",
  /** 服务端不允许该技能自动释放，右键无效（{skill}） */
  skill_auto_not_allowed_tip: "{skill} 不允许自动释放",
  /** 基础攻击永远自动释放（{skill}） */
  skill_auto_basic_always_tip: "{skill} 基础攻击始终自动释放",
  /** 区域技能不允许自动释放，恒跟随鼠标位置释放（{skill}） */
  skill_auto_area_not_allowed_tip: "{skill} 区域技能不可自动释放，请朝鼠标位置手动释放",

  //#region HUD 血蓝球小标题（#1813：血/蓝共用一份 RoleOrb prefab，文案在门面构造期给）
  /** 血球小标题 */
  role_orb_hp_caption: "生命",
  /** 蓝球小标题 */
  role_orb_mp_caption: "法力",

  //#region 浮动提示：自动战斗与寻路
  /** 底部挂机按钮的文案（用户口径 2026-12-13：状态只由文字体现，不再换边框 / 外圈 / 图标色） */
  auto_fight_button_idle: "挂机(alt+z)",
  /** 挂机进行中的按钮文案 */
  auto_fight_button_on: "挂机中",
  /** 自动战斗状态提示（挂机开启期间跟随主角常显） */
  auto_battle_status_attack: "自动战斗中",
  /** 自动寻路状态提示（自动战斗走位期间跟随主角常显） */
  auto_battle_status_path: "自动寻路中",
  /** 没有可自动释放的技能 */
  auto_battle_no_skill_tip: "没有可自动释放的技能，无法挂机",
  /** 挂机开启 */
  auto_battle_on_tip: "自动挂机已开启",
  /** 挂机关闭 */
  auto_battle_off_tip: "自动挂机已关闭",
  /** 目标不可达，停止自动攻击 */
  auto_battle_unreachable_tip: "无法接近目标，已停止自动攻击",
  /** 瞬移 / 传送导致挂机停止 */
  auto_battle_stop_teleport_tip: "发生瞬移 / 传送，自动挂机已停止",
  /** 切换地图 / 退出副本导致挂机停止 */
  auto_battle_stop_map_change_tip: "已切换地图 / 退出副本，自动挂机已停止",
  /** 四周无可攻击目标导致挂机停止 */
  auto_battle_stop_no_target_tip: "四周没有可攻击的目标，自动挂机已停止",
  /** 寻路到达 */
  map_move_arrive_tip: "已到达目的地",
  /** 寻路无解 */
  map_move_unreachable_tip: "无法到达目标位置",
  /**
   * 服务端把位置拉回来了（#811）
   *
   * 措辞刻意模糊（「网络波动」而不是「你在作弊」）：正常玩家遇到这条基本都是上报抖动，
   * 而作弊的人看到这句话也不会因此收敛 —— 说清楚反而让前者以为自己被封了
   */
  position_corrected_tip: "网络波动，位置已校正",
  /** 当前状态不允许寻路 */
  map_move_refuse_tip: "当前状态无法寻路",
  /** 死亡状态不可传送 */
  map_teleport_dead_tip: "死亡状态无法传送",
  /** 小地图右键瞬移：落点落在碰撞体内 / 出图，本地吸附失败或服务端裁决拒绝 */
  map_teleport_blocked_tip: "该位置无法落脚",
  /** 小地图右键瞬移：连接未就绪、裁决超时或角色状态不允许 */
  map_teleport_unavailable_tip: "当前无法传送",
  /** 地图预览大图加载失败 */
  map_preview_load_error_tip: "地图预览图加载失败",
  map_config_loading_tip: "地图配置还没加载完，请稍后再打开",
  /** 传送弹窗的本体 prefab 没注入 / 引用不全（#1788：不再有代码手拼的降级路径） */
  map_teleport_prefab_missing_tip: "界面资源未就绪，请重新登录后再试",

  /** 世界地图总览弹窗（#worldmap-static：带参提示唯一来源，TS 不拼中文） */
  /** 底部详情横条默认态：{map} = 当前地图名（mapLabelOf） */
  world_map_here_current: "你在 {map}",
  /** 点锁定节点的提示：{map} = 地图名，{level} = 累计等级门槛（judgeLevelOf） */
  world_map_node_locked: "{map} · 需累计 {level} 级进入",
  /** 点未锁定节点的详情：{map} = 地图名，{level} = 该图等级 */
  world_map_node_detail: "{map} · Lv.{level}",
  /** 详情横条右侧动作（固定文案，走 getText 不在 TS 里写死） */
  world_map_preview_go: "本图预览",

  //#region 大陆传送官弹窗（#1865：原 configs/layout/dialogs/world.ts mapTeleportDialogLayout.texts）
  /** 弹窗标题 */
  map_teleport_title: "大陆传送官",
  /** 等级行：{level} = 进入所需等级 */
  map_teleport_level: "Lv.{level}",
  /** 等级 0 = 不限 */
  map_teleport_unlimited: "不限",
  /** 没达到等级时点按钮的提示（{map} 名称 / {level} 所需等级）
   *  写「累计」不是措辞偏好：门槛判的就是累计等级（`judgeLevelOf`，#2047），
   *  转生角色面板上是「10转60级[3360级]」，只说「需要 601 级」玩家对不上数（#2103） */
  map_teleport_locked_tip: "需要累计 {level} 级才能进入「{map}」",
  /** 当前所在地图按钮内的角标（稿 35：金键 + 小字） */
  map_teleport_current_badge: "当前",
  /** 点当前图的提示（{map} 名称）：不发传送，别让玩家白跑一次 */
  map_teleport_current_tip: "已经在这张地图了（{map}）",

  //#region 小地图弹窗（#1865：原 mapPreviewDialogLayout 的兜底标题与操作提示）
  /** 兜底标题（正常显示当前地图名，见 SmallMap 传入） */
  map_preview_title: "小地图",
  /** 操作提示行（稿 19-map 原文，一字不改：死亡态那半句是玩家最容易踩的坑，别省） */
  map_preview_hint: "左键 点击自动寻路 · 右键 点击直接传送（死亡状态不可传送）",
  /** 只读预览别的地图时的提示行（#2053：世界地图点节点进来看图，人不在那张图，没有寻路 / 传送） */
  map_preview_readonly_hint: "地图预览 · 滚轮缩放 / 拖动查看，点「世界地图」返回",
  /** 预览图传送点标记：放置行没填显示名时的兜底文案（{id} 换成放置行 id） */
  map_preview_teleport_fallback: "传送点 {id}",
  /** 预览图刷怪区第二行：怪物等级（{level} 换成该区怪物的 level） */
  map_preview_monster_level: "Lv.{level}",

  //#region 浮动提示：活动与功能解锁
  /** 泡点活动开启 */
  activity_started_tip: "泡点活动已开启，尽情享受吧～",
  /**
   * 入口已放出但功能还没做（{feature} = 入口名）
   *
   * 别和「等级不够」混用：以前底栏按 openLevel 拦人时有 `feature_locked_tip`
   * （「{feature}功能需要在{level}级后开放」），功能取消等级限制后一并删除了。
   * 把「还没做」说成「练级能解锁」，会让玩家以为练级能开一个根本不存在的功能（#485）
   */
  feature_coming_soon: "{feature}功能正在开发中",

  //#region 浮动提示：选角与角色管理
  /** 删除角色的确认弹窗（{name} = 角色名） */
  role_delete_confirm_title: "删除角色",
  role_delete_confirm_text: "确定删除角色「{name}」吗？删除后无法恢复。",
  /** 删除成功（{name}） */
  role_delete_done_tip: "角色「{name}」已删除",
  /** 待删除的角色已不存在（存档被外部改动等） */
  role_delete_missing_tip: "角色不存在，无法删除",

  //#region 穿戴 / 进图校验（GameHelper 产出 TextRef）
  /** 取不到在线角色 */
  reject_no_role: "角色不存在",
  /** 装备等级不足（{level}） */
  reject_equip_level: "需要等级 {level}",
  /** 装备性别不符（{sex}） */
  reject_equip_sex: "{sex}角色才能穿戴",
  /** 装备职业不符 */
  reject_equip_occupation: "职业不符，无法穿戴",
  /** 装备详情「穿戴要求 · 职业」文案（与服务端 game-enums.OCCUPATION_LABELS 逐值一致） */
  label_equip_occupation_1: "战士",
  label_equip_occupation_2: "魔法师",
  label_equip_occupation_3: "道士",
  label_equip_occupation_4: "全职业",
  /** 装备详情「穿戴要求 · 性别」文案（与服务端 game-enums.SEX_LABELS 逐值一致） */
  label_equip_sex_1: "男",
  label_equip_sex_2: "女",
  label_equip_sex_3: "全性别",
  /** 地图配置不存在（服务端回 field=unknown：#859 起未知图直接拒） */
  reject_map_missing: "地图不存在",
  /** 副本地图不能当普通地图直接进（服务端回 field=dungeon） */
  reject_map_dungeon: "副本地图只能从副本入口进入",
  /** 还没有位置记录（新号 / 老档第一次上线）：服务端只准进新手村（#859） */
  reject_map_start: "还没有落脚点，先回新手村再来",
  /** 地图等级不足（{map} · {level}） */
  reject_map_level: "{map} 需要等级达到 {level} 级",
  //#region 界面标签：角色与战魂
  /** 战魂卡片状态（已激活 / 未激活） */
  label_soul_active: "已激活",
  label_soul_locked: "未激活",
  /** 当前战魂（未激活时用 label_soul_none） */
  label_soul_current: "当前战魂：{level} 阶 · {label}",
  label_soul_none: "尚未激活战魂",
  /** 称号卡片状态（已激活 / 未激活） */
  label_title_active: "已激活",
  label_title_locked: "未激活",
  /** 当前称号（未激活时用 label_title_none） */
  label_title_current: "当前称号：{label}",
  label_title_none: "尚未激活称号",
  /** 军衔卡片状态（已授衔 / 未授衔） */
  label_rank_active: "已授衔",
  label_rank_locked: "未授衔",
  /** 当前军衔（未授衔时用 label_rank_none） */
  label_rank_current: "当前军衔：{level} 阶 · {label}",
  label_rank_none: "尚未授衔",
  /** 军衔徽记上的阶数进度（{level} / {total}） */
  label_rank_progress: "第 {level} 阶 / 共 {total} 阶",
  /**
   * 头顶红字上的军衔（{rank} = 军衔名，如「振威校尉」）
   * 军衔没有素材动画，头顶这行红字就是它的外显；未授衔时不显示（整行清空）
   */
  label_rank_head: "【{rank}】",
  /** 绑定元宝余额（{value}） */
  label_bind_gold: "绑定元宝：{value}",
  //#region 界面标签：成长线总览弹窗（#1406 双槽位）
  /** 左列表页签（{count} = 全链档数 / 已获得档数） */
  label_wardrobe_tab_all: "全部 {count}",
  label_wardrobe_tab_owned: "已获得 {count}",
  /** 右栏属性对比列标题（稿 25/26 的 .wside h4） */
  label_wardrobe_attr_title: "属性（较生效中档）",
  /** 中栏来源行的档位与状态（{index} = 链上第几档，{state} = 下方五个状态词之一） */
  label_wardrobe_source_title: "升级链第 {index} 档 · {state}",
  label_wardrobe_source_locked: "升级链外称号 · 未获得（发放后可佩戴）",
  label_wardrobe_source_soul: "第 {index} 阶 · {state}",
  /** 选中「不佩戴」空卡时的来源行 */
  label_wardrobe_source_none: "不佩戴 · 名牌与灵体隐藏，属性仍按生效档计算",
  /** 卡片与来源行共用的槽位状态词 */
  label_wardrobe_state_none: "不佩戴",
  label_wardrobe_state_worn: "佩戴中",
  label_wardrobe_state_effective: "生效中",
  label_wardrobe_state_both: "佩戴中 · 生效中",
  label_wardrobe_state_owned: "已获得",
  label_wardrobe_state_locked: "未获得",
  /** 双按钮（精简后由 TS 改文字 / 置灰，不再切三态节点） */
  label_wardrobe_wear_on: "佩戴外显",
  label_wardrobe_wear_off: "取消佩戴",
  label_wardrobe_effective_on: "属性生效",
  label_wardrobe_effective_off: "取消生效",
  /** 成长线右栏「消耗」行的名称（称号 / 战魂是升级，军衔是晋升） */
  label_growth_cost: "升级消耗",
  label_rank_cost: "晋升消耗",
  /** 成长线右栏属性表的列标题（历史「晋升加成」/「升级加成」，三窗现已不显示对比） */
  label_growth_bonus: "升级加成",
  label_rank_bonus: "晋升加成",
  /** 成长线右栏属性表新标题：只显示选中目标自身属性，不显示与下一档的对比 */
  label_growth_attributes: "属性",
  /** 成长线右栏「当前余额」行（稿 17-growth 的 .gcost 第二行） */
  label_growth_balance: "当前余额",
  /** 消耗值（{value} = 绑定元宝数，界面已带千分位） */
  label_growth_cost_value: "{value} 绑定元宝",
  /** 无法续升（满级 / 断链）时的消耗值占位 */
  label_growth_cost_none: "—",
  /** 成长线单按钮三态文案（精简后由 TS 改文字 / 置灰，不再切三态节点） */
  label_growth_upgrade_action: "升 级",
  label_growth_maxed_action: "已满级",
  label_growth_locked_action: "不可续升",
  /** 通用等级行（{level} = 数字）：怪物等级 / 角色等级 / 转生门槛共用同一个模板 */
  label_level_value: "{level} 级",
  /** 性别文案（校验提示用） */
  label_sex_boy: "男性",
  label_sex_girl: "女性",
  /**
   * 角色等级（**全客户端唯一格式串**，#2097）
   *
   * `{reborn}` 转生次数（0 也写出来）、`{level}` 当前等级、`{total}` 累计等级
   * （= 当前 + 历次转生门槛和，进图 / 穿戴 / 属性都按它判）。
   * 例：`0转1级[1级]`、`3转300级[1000级]`。取值统一走 `ui/core/role-level-text.ts`
   * 的 `roleLevelText`，别在调用点自己拼（守点 test-role-level-display 盯着）。
   */
  role_level_display: "{reborn}转{level}级[{total}级]",
  /** 删除角色按钮（确认弹窗的红色主按钮也用它，见 configs/hudLayout.roleSelectorLayout） */
  label_role_delete: "删除",
  /** 创建角色弹窗的确认按钮（矢量朱红主按钮 + 这行字，见 configs/scenes.roleSelectorLayout.createDialog.createButton（#1901 迁入）） */
  label_role_create: "创建",
  /** 创建角色弹窗标题（文字，替代原图片标题） */
  role_create_title: "创建角色",
  /** 创建角色弹窗分组小字：性别 / 职业 / 角色名称（选项也是文字） */
  role_create_gender_label: "性别",
  role_create_occupation_label: "职业",
  role_create_name_label: "角色名称",
  /** 选角界面角色名牌（脚下；{name} = 角色名，{level} = 等级） */
  label_role_name_plate: "{name} {level}级",
  /** 创建角色弹窗右上角关闭按钮（通用红底图 + 这行字，见 configs/hudLayout.roleSelectorLayout.createDialog.closeButton） */
  label_close: "×",

  //#region 界面标签：选角（#1059 按 design/olua-ui/screens/02-role-select 重排）
  /** 顶栏「区服 · 账号」胶囊（{zone} = 区名，{account} = 账号名） */
  role_select_who: "{zone} · {account}",
  /** 顶栏退出登录 */
  role_select_logout: "退出登录",
  /** 底栏左侧标识 */
  role_select_footer_left: "角 色 选 择",
  /** 左栏眉题 */
  role_select_cap: "选 择 您 的 英 雄",
  /** 左栏一句话说明（{level} = 角色等级） */
  role_select_sub: "这位英雄已在沙城征战 {level} 级，装备与背包都保存在服务端。",
  /** 左栏说明：一个角色都没有时 */
  role_select_sub_empty: "选择一位英雄开始你的传奇，或创建一位新的英雄。",
  /** 左栏主按钮（进游戏） */
  role_select_enter: "进 入 游 戏",
  /** 左栏次按钮（返回登录） */
  role_select_back: "返回登录",
  /** 右面板标题 */
  role_select_roster_title: "我的角色",
  /** 右面板管理模式开关（打开 / 关闭两态） */
  role_select_manage: "管理",
  role_select_manage_done: "完成",
  /** 角色卡上的「已选择」角标 */
  role_select_selected_badge: "已选择",
  /** 卡片网格末尾的建号卡 */
  role_select_new_card: "创建角色",
  /** 一个角色都没有时的空状态 */
  role_select_empty_title: "还没有角色",
  role_select_empty_sub: "创建第一位英雄，从黄昏的沙场开始你的传奇。",
  //#endregion

  //#region 界面标签：属性与装备
  /** 属性分组标题（特殊属性暂未接入，等有行可填时再加回来，见 GameUiHelper.applyRoleAttributeListStyle 的注释） */
  label_attributes_base: "基础属性",
  // —— 转生（#1781）：确认框 / 提示 ——
  /** 转生确认框标题 */
  rebirth_confirm_title: "转 生",
  /**
   * 转生确认框正文
   *
   * 门槛判的是**累计等级**（当前等级 + 最后一转门槛）：转生后当前等级回到 1 级，
   * 但累计等级只涨不跌，进图 / 穿戴 / 经验差都按它算 —— 这两句话必须一起说，
   * 否则玩家会以为掉级等于自废武功。
   */
  rebirth_confirm_message:
    "第 {times} 转：需要累计 {need} 级，你现在累计 {total} 级。\n转生后等级回到 1 级、经验清零，属性按累计等级计算。\n" +
    "已转生 {reborn} 次；进图 / 穿戴 / 击杀经验按累计等级算，掉级不影响这些。",
  /** 转生成功后的浮动提示 */
  rebirth_done_tip: "转生成功：{label} · 等级 {level} · 累计等级 {total}",
  /** 没有下一转（运营没配 / 已经到头） */
  rebirth_closed_tip: "转生暂未开放",
  /** 累计等级不够 */
  rebirth_level_tip: "还差 {gap} 累计等级才能转生（需要累计 {need} 级）",
  // —— 转生弹窗（#1787，prefab 化；入口：NPC 点击功能 `rebirth` / 角色信息弹窗的「转 生」） ——
  /** 左侧转数卡片状态（已转生 / 未转生） */
  label_rebirth_active: "已转生",
  label_rebirth_locked: "未转生",
  /** 右栏属性表列标题（转生不改具体属性，只决定累计等级从哪一级起算） */
  label_rebirth_bonus: "转生加成",
  /** 右栏行名（行内只有 52px，最多 4 个字） */
  label_rebirth_attr_need: "门槛",
  label_rebirth_attr_total: "累计等级",
  label_rebirth_attr_after: "转生后",
  /** 选中的不是「玩家的下一转」时没有可算的转生后等级 */
  label_rebirth_attr_after_none: "—",
  /** 中栏徽记环内的大字（转生名是运营填的整句，不能像军衔那样取末字） */
  label_rebirth_badge_glyph: "转",
  /** 中栏徽记环内下方的小字（{times} = 第几转） */
  label_rebirth_badge_tier: "第 {times} 转",
  /** 中栏：这一转的条件（描述两行，与三条成长线的 .gdesc 同高） */
  rebirth_stage_desc: "需要累计 {need} 级；转生后当前等级回到 1 级重练、经验清零。\n属性按累计等级取等级曲线，没有额外倍率。",
  /** 中栏：玩家当前状态（已转 `reborn` 次、累计等级） */
  rebirth_stage_current: "已转生 {reborn} 次 · 累计等级 {total}",
  /** 中栏：一次都没转过 */
  rebirth_stage_none: "尚未转生（累计等级 = 当前等级）",
  /** 快照里没有这一转（运营删了 / 还没配）—— 徽记与中栏都用它 */
  rebirth_stage_missing: "尚未配置",
  /** 转生缺口提示：绑定元宝的名字（账本货币，不在物品总表里；材料区不再摆元宝槽） */
  rebirth_cost_bind_gold: "绑定元宝",
  /** 转生材料区：某一项材料不足的提示（拼进 errors 行） */
  rebirth_cost_shortage: "{name}不足（需 {need} / 有 {have}）",
  // —— 贵族 / 充值进度 / 转生显示（#1803） ——
  /** 角色信息弹窗里新增的信息区标题 */
  label_noble_entry: "贵族",
  label_noble_section: "贵族 · 充值",
  /** 信息区行名：当前档位 / 累计充值 / 转生 */
  label_noble_tier: "当前档位",
  label_noble_recharge: "累计充值",
  label_noble_rebirth: "转生",
  /** 运营没配任何贵族档（合法状态，不回落出厂档位） */
  noble_none: "贵族暂未开放",
  /** 已到最高档（进度条填满，不显示「还差」） */
  noble_max: "已达最高档",
  /** 本档 → 下一档的进度文案（{value} 已充元数 · {remain} 差额 · {label} 下一档名） */
  noble_progress: "已充 {value} 元 · 还差 {remain} 元升「{label}」",
  /** 最高档时的进度文案 */
  noble_progress_max: "已充 {value} 元 · 已达最高档",
  /** 空表时的进度文案（只报已充额度，不画一条假进度） */
  noble_progress_none: "累计充值 {value} 元 · 贵族暂未开放",
  /** 信息区转生行：次数 / 累计等级 / 等级属性倍率 */
  noble_rebirth_line: "{reborn} 次 · 累计等级 {total}",
  noble_rebirth_none: "尚未转生",
  // —— 贵族等级弹窗（#1951 设计稿 34）——
  noble_dialog_title: "贵族等级",
  noble_dialog_section: "本档特权",
  /** 左列档位门槛行 */
  noble_dialog_threshold: "门槛 {value} 元",
  /** 空态中栏描述（{threshold} 最低档门槛） */
  noble_dialog_desc_empty: "累计充值额度达到最低档 {threshold} 元即成为贵族；档位由额度现算，无需领取、即时生效。",
  /** 空态中栏档名 */
  noble_dialog_empty_name: "未获得贵族",
  /** 右栏四项特权行名 */
  noble_dialog_priv_discount: "商城折扣",
  noble_dialog_priv_status: "专属状态",
  noble_dialog_priv_title: "专属称号",
  noble_dialog_priv_effect: "专属特效",
  /** 未激活 / 无折扣的回落文案 */
  noble_dialog_no_discount: "无折扣",
  noble_dialog_inactive: "未激活",
  /** 右栏「专属状态」卡（从真实 status 取数；类型标签与说明是固定口径） */
  noble_dialog_status_tag: "状态 · 增益 · 稀有",
  noble_dialog_status_tip: "随贵族档自动生效，无需手动使用",
  noble_dialog_status_effect: "效果",
  noble_dialog_title_tag: "称号 · 自动获得",
  noble_dialog_title_tip: "达到档位自动进收藏；属性需在称号总览里激活（一次只能激活一个）",
  noble_dialog_effect_tag: "特效 · 自动生效",
  noble_dialog_effect_tip: "达到档位自动常驻播放，无需佩戴",
  /** 右栏底部 kv */
  noble_dialog_tier_threshold: "本档门槛",
  noble_dialog_recharge_total: "累计充值额度",
  noble_dialog_min_threshold: "最低档门槛",
  /** 底部「前往商城」按钮 */
  noble_dialog_go_mall: "前往商城",
  /** HUD 头像旁的「N 转」小标（0 转时不显示） */
  /** 装备详情：等级与部位（{level} · {slot}） */
  label_good_detail_info: "等级 {level} · {slot}",
  /** 装备详情：部位兜底名（配置里查不到槽位时） */
  label_good_slot_fallback: "装备",
  /** 装备详情：回收价（{price}） */
  label_good_detail_recycle: "回收价 {price} 绑定元宝",
  /** 战斗力（角色信息弹窗沿用） */
  label_combat: "战斗力",
  /** 物品详情：已绑定（绑定角色 = 不允许交易；#789 只做标记与展示，交易系统另行开工） */
  label_good_detail_bound: "已绑定 · 不可交易",
  /** 物品详情：掉落溯源三段（只有装备带溯源；{role} 击杀者 · {monster} 怪物 · {time} 掉落时间） */
  label_good_detail_origin_role: "掉落者 {role}",
  label_good_detail_origin_monster: "怪物 {monster}",
  label_good_detail_origin_time: "掉落于 {time}",
  /** 物品详情：溯源时间格式（MM-DD HH:mm，日期跨天时要看得见） */
  label_good_detail_origin_time_format: "{month}月{day}日 {hour}:{minute}",

  //#region 界面标签：背包操作按钮（文案在这里；按钮/计数行/页脚带几何烘在 BagDialog.prefab 与生成器快照里）
  /** 背包弹窗标题（openFrame 外壳与 prefab 烘的样板字同源） */
  bag_dialog_title: "背包",
  /** 「一键整理」按钮 */
  label_bag_tidy: "一键整理",
  /** 「自动回收」按钮（点击开关自动回收弹窗；#1278 起一键回收按钮移入弹窗内） */
  label_bag_auto_recycle: "自动回收",
  /** 自动回收弹窗里的「自动穿戴更好装备」开关（勾上后背包变化自动换装；行宽有限，文案取「自动穿戴」） */
  label_bag_auto_wear: "自动穿戴",
  /** 「自动使用」按钮（点击开关自动使用弹窗） */
  label_bag_auto_use: "自动使用",
  /** 「一键回收」按钮（正常态 / 两步确认的待确认态） */
  label_bag_recycle: "一键回收",
  label_bag_recycle_confirm: "确认回收",
  /** 「丢弃」按钮（正常态 / 丢弃模式激活态 —— 点击开关丢弃模式） */
  label_bag_discard: "丢弃",
  label_bag_discard_exit: "退出丢弃",
  /**
   * 背包计数行（稿 05-bag 的 `.count-line`）：左「已用 / 总数 格」，右操作提示
   *
   * {used} 已占格数、{total} 服务端给的格子总数 —— 都是实时算的真实值，不写死
   */
  bag_count_line: "容量 {used} / {total} 格",
  bag_count_hint: "拖出背包到地图即丢弃（需确认） · 右键穿戴 · 左键使用",

  //#region 仓库（#1410：点城镇仓库管理员 NPC 打开；存取走服务端 warehouse-op）
  /** 仓库弹窗标题（openFrame 外壳与 prefab 烘的样板字同源） */
  warehouse_dialog_title: "仓库",
  /** 仓库底部唯一按钮（没有自动回收 / 自动使用 / 丢弃） */
  label_warehouse_tidy: "一键整理",
  /** 仓库计数行左端（稿 31-warehouse 的 `.count-line` 左半：「34 / 308 格」，**没有「容量」前缀**，与背包不同文案） */
  warehouse_count_line: "{used} / {total} 格",
  /** 仓库计数行右端的操作提示（稿 31：「与背包同款格子 · 双击取出 / 拖拽放入」） */
  warehouse_count_hint: "与背包同款格子 · 双击取出 / 拖拽放入",

  //#region 界面标签：通用确认框（几何见 configs/layout/dialogs.confirmDialogLayout）
  /** 「确定」按钮（确认不可恢复的操作） */
  label_confirm_ok: "确 定",
  /** 「取消」按钮（放弃操作，数据保持原样） */
  label_confirm_cancel: "取 消",

  //#region 界面标签：设置弹窗（几何见 configs/layout/dialogs.settingsDialogLayout）
  /** 选择角色行：按钮（直接执行 —— 清在线角色回选角，进度由 RoleSync 自动同步） */
  settings_select_role: "选择角色",
  /** 选择角色行的说明小字 */
  settings_select_role_desc: "返回选角界面，当前进度已自动保存",
  /** 退出登录行：按钮（二次确认后吊销令牌回登录页，见 NetworkSetup.logoutToLogin） */
  settings_logout: "退出登录",
  /** 退出登录行的说明小字 */
  settings_logout_desc: "退出当前账号，返回登录页",
  /** 退出登录的确认框：标题与正文（确认框几何见 confirmDialogLayout） */
  settings_logout_confirm_title: "退出登录",
  settings_logout_confirm_text: "确定要退出当前账号吗？退出后将返回登录页。",

  //#region 界面标签：飘字与技能列表
  /** 伤害飘字（{value} = 伤害数值） */
  label_damage: "-{value}",
  /** 格挡飘字（{value} = 格挡后实际扣减的伤害） */
  label_damage_block: "格挡 {value}",
  /** 闪避飘字 */
  label_damage_miss: "闪避",
  /** 经验飘字（{exp}） */
  label_exp_gain: "+{exp} 经验",
  /** 生命回复飘字（{value} = 回复量） */
  label_hp_gain: "+{value} 生命",
  /** 技能熟练等级后缀（N 级）/ 未学习 */
  label_skill_level: "{level} 级",
  label_skill_unlearned: "未学习",
  /** 技能行右端的键位标注（稿 07-skill 的 `.nm .key`；{key} = 键位名） */
  label_skill_shortcut: "快捷键 {key}",
  /** 快捷键设置弹窗（稿 07-skill 的 .key-dlg）：副标题 / 空键位 */
  label_shortcut_hint: "选择一个键位，立即生效并关闭",
  label_shortcut_empty: "空",
  /** 技能点行的左标签（稿 07-skill 的 `.pt-line`；数值是同行右侧的数字，不带前缀） */
  label_skill_points: "技能点",
  /** 技能升级成功的浮动提示（{skill} 技能名 / {level} 新等级 / {cost} 花费 / {remain} 剩余点数） */
  label_skill_upgrade_tip: "「{skill}」升到 {level} 级（花 {cost} 点，剩 {remain} 点）",
  /** 战斗属性总览的段标题与两个不在 BattleAttributes 显示名表里的键（魔法上限 / 战斗力） */
  label_attributes_combat: "战斗属性",
  label_attr_max_mp: "魔法上限",
  label_attr_combat_power: "战斗力",
  /** 角色信息右栏的「暴击率」行（#1851，06 稿；数值 = 角色暴击率 × 100，保留两位小数） */
  label_attr_crit_rate: "暴击率",
  /** 角色信息右栏的「暴击伤害 / 破甲」行（#2202；与暴击率同帧下发，百分比显示） */
  label_attr_crit_damage: "暴击伤害",
  label_attr_def_ignore: "破甲",

  //#region 悬停详情行模板
  hover_skill_type: "类型：{type}（{target}）",
  hover_skill_level: "开启等级：{level}",
  hover_skill_mp: "魔法消耗：{cost}",
  hover_skill_cooldown: "冷却时间：{seconds} 秒",
  hover_skill_distance: "使用距离：{distance}",
  hover_skill_mastery: "熟练等级：{level}",
  /** 悬停详情：自动释放状态（服务端 + 客户端双闸） */
  hover_skill_auto_on: "自动释放：已开启（右键快捷栏可关闭）",
  hover_skill_auto_off: "自动释放：未开启（右键快捷栏可开启）",
  hover_skill_auto_disabled: "自动释放：不可设置",
  hover_skill_auto_always: "自动释放：始终开启（基础攻击）",
  /** 悬停详情：区域技能恒跟随鼠标位置释放，不允许自动释放 */
  hover_skill_auto_area: "自动释放：不可设置（区域技能始终跟随鼠标位置）",
  /** 统一详情弹窗的属性行取值（keyLabel 已显示「剩余时间」，这里只给 value，避免前缀重复） */
  hover_row_seconds_value: "{seconds} 秒",
  hover_row_ready_value: "就绪",
  /** 永久状态（到期时刻为 Infinity，如贵族特权）的剩余时间显示为「永久」 */
  hover_row_permanent_value: "永久",

  //#region 技能详情弹窗（#1711：后台技能配置的全量展示；hover 仍是轻量提示，两者不互相膨胀）
  /** 四个分段标题（按后台配置分区，缺项的那段仍显示标题，让「这里没有配」也可见） */
  skill_detail_section_basic: "基础信息",
  skill_detail_section_growth: "成长数值",
  skill_detail_section_combat: "战斗特效",
  skill_detail_section_effects: "特效槽位",
  /** 行模板（字段名与值都从配置来，不在代码里拼中文冒号） */
  skill_detail_row: "{label}：{value}",
  /** 按等级的一档（{label} = 冷却 / 耗蓝 / 伤害系数，{level} = 等级 - 1 + 1） */
  skill_detail_tier: "{label} Lv.{level}：{value}",
  /** 字段名 */
  skill_detail_field_type: "技能类型",
  skill_detail_field_target: "目标类型",
  skill_detail_field_occupation: "职业",
  skill_detail_field_level_req: "开启等级",
  skill_detail_field_distance: "施法距离",
  skill_detail_field_aoe_radius: "伤害半径",
  skill_detail_field_max_targets: "最大目标数",
  /** 伤害半径 0 = 沿用施法距离 */
  skill_detail_value_inherit_distance: "同施法距离",
  skill_detail_field_behavior: "释放行为",
  skill_detail_field_action: "施法动作",
  skill_detail_field_level: "熟练等级",
  skill_detail_field_cooldown: "冷却",
  skill_detail_field_mp: "魔法消耗",
  skill_detail_field_damage: "伤害系数",
  skill_detail_field_status: "挂载状态",
  skill_detail_field_require_target: "需要目标",
  skill_detail_field_can_auto: "自动释放",
  skill_detail_field_crit_rate: "自带暴击率",
  skill_detail_field_crit_damage: "自带暴击倍率",
  skill_detail_field_def_ignore: "无视防御",
  skill_detail_field_second_hit: "二段连击",
  skill_detail_field_push: "击退距离",
  skill_detail_field_push_chance: "撞飞概率",
  skill_detail_field_pull: "拉人距离",
  /** 值格式（都不会参与任何结算，纯粹给玩家看后台配了什么） */
  skill_detail_value_yes: "是",
  skill_detail_value_no: "否",
  skill_detail_value_none: "无",
  skill_detail_value_unlimited: "不限",
  skill_detail_value_percent: "{value}%",
  skill_detail_value_seconds: "{value} 秒",
  skill_detail_value_px: "{value} 像素",
  skill_detail_value_x: "×{value}",
  skill_detail_value_level: "{level} 级",
  /** 枚举翻译（与服务端 DTO 的取值逐项对应） */
  skill_detail_behavior_attack: "攻击",
  skill_detail_behavior_status: "自身状态",
  skill_detail_behavior_dash: "突进",
  skill_detail_occupation_all: "全职业",
  skill_detail_status_none: "不挂载",
  skill_detail_mode_once: "单次",
  skill_detail_mode_loop: "循环",
  skill_detail_mode_hold: "停尾帧",
  skill_detail_layer_over: "人物上方",
  skill_detail_layer_under: "人物下方",
  skill_detail_offset_none: "无固定偏移",
  skill_detail_offset_yes: "含方向偏移",
  /** 动作伴随特效行：主行是「名字（资源）」，副行是形态 / 层级 / 时长 / 缩放（#1742 只有一条） */
  skill_detail_effect_main: "{name}（{resource}）",
  skill_detail_effect_extra: "{mode} · {layer} · {duration} 秒 · ×{scale} · {offsets}",
  /** 底部：剩余技能点与升级按钮；快照未到 / 后台没这条时的空态 */
  skill_detail_points: "剩余技能点：{points}",
  /** 未学技能：明确告诉玩家「要先学会才能升级」，别让人盯着灰按钮猜（#2164） */
  skill_detail_need_book: "未学习：需要对应技能书",
  skill_detail_upgrade: "升级",
  skill_detail_empty: "暂无这条技能的后台配置",

  // #1713 起状态数值只剩「按等级的属性调整倍率」，格挡 / 防御倍率文案随 combat 一起下线

  //#region 加载进度
  /** 加载中（{percent}），无阶段说明时用 */
  progress_loading: "加载中 {percent}%",
  /** 加载中 + 阶段说明（{percent} · {tip}） */
  progress_loading_tip: "加载中 {percent}% · {tip}",
  /** 加载失败 */
  progress_failed: "加载失败，请重新进入",
  /** 阶段：拉运营配置快照（#604：进游戏前的硬依赖） */
  progress_config: "运营配置",
  /** 运营配置快照没拿到（#604）：停下并等玩家点重试，不构建游戏世界 */
  progress_config_failed: "配置加载失败，请重试",
  /** 失败确认框上的重试按钮 */
  progress_config_retry: "重试",
  /** 失败确认框的「取消 / 关闭」按钮：清会话回登录场景 */
  progress_back_login: "返回登录",
  /** 契约破坏（服务端漏发段 / 形状不对）：{detail} = 逐条清单（段名 + 原因） */
  config_snapshot_incomplete: "服务端配置快照不完整：{detail}",
  /** 快照过了校验但落库时抛错：{detail} = 错误信息 */
  config_snapshot_apply_failed: "配置快照落库失败：{detail}",
  /** 请求本身没成（服务端没起 / 断网 / 令牌失效） */
  config_snapshot_unreachable: "连不上服务端，配置没拉下来",
  /** 同上，带错误详情 */
  config_snapshot_unreachable_detail: "连不上服务端，配置没拉下来（{detail}）",

  // 段名（「称号配置」「等级表」…）不在这里：它们是契约清单的一部分，跟着
  // configs/snapshot-contract.ts 的 SNAPSHOT_SECTIONS 一起写 —— 两处各留一份必然漂。
  /** 阶段：读地图 */
  progress_map: "地图信息",
  /** 阶段：无需预加载 */
  progress_none: "无需预加载",
  /** 阶段：帧动画（{done}/{total}） */
  progress_frames: "帧动画 {done}/{total}",
  /** 底部四阶段刻度的短名（#1059）：场景资源 / 帧动画 / 进入世界 */
  progress_stage_scene: "场景资源",
  progress_frames_short: "帧动画",
  progress_world: "进入世界",
  /** 失败确认框标题（#1059；正文沿用 progress_config_failed） */
  progress_failed_title: "加载失败",

  //#region 网络与账号（服务端互动；兜底文案 —— 服务端给了提示语时优先用服务端的）
  /** 连不上服务端 */
  net_unreachable_tip: "无法连接服务器，请检查网络后重试",
  /** 请求超时 */
  net_timeout_tip: "网络超时，请稍后重试",
  /** 服务端返回的不是约定格式 */
  net_parse_tip: "服务器返回数据异常，请稍后重试",
  /** 其它网络异常兜底 */
  net_unknown_tip: "网络异常，请稍后重试",
  /** 实时通道断了（会自动重连；重连成功另有一条提示） */
  realtime_disconnected_tip: "与服务器的连接已断开，正在重新连接…",
  /** 全屏自动拾取已开启（#1380：运营开关，每次进游戏提示一次） */
  full_screen_pickup_tip: "全屏自动拾取已开启，屏幕内的掉落物会自动拾取",
  /** 实时通道断线之后又连回来了 */
  realtime_reconnected_tip: "已重新连接服务器",
  /** 实时通道被同账号的另一条连接顶掉（服务端一个账号只留一条连接，见 utils/net/RealtimeClient） */
  realtime_replaced_tip: "账号已在其它窗口登录，本窗口已断开",
  /** 实时通道连接状态指示（#1324：HUD 角色信息栏的小圆点文字；四条都取三个字，右对齐不跳位） */
  realtime_status_connected: "已连接",
  realtime_status_connecting: "连接中",
  realtime_status_disconnected: "已断开",
  realtime_status_idle: "未连接",
  /**
   * 实时连接日志（console 诊断口径）
   *
   * 连接全生命周期各点位写 console，排查「连到哪 / 卡在哪一步 / 错在哪」。
   * {url} 是完整建连网址（含一次性票据参数，票据 30 秒过期）。
   */
  realtime_log_start: "开始建立实时连接",
  realtime_log_ticket_failed: "取票失败：{detail}",
  realtime_log_connecting: "建连：{url}",
  realtime_log_connect_failed: "建立连接失败：{detail}",
  realtime_log_socket_error: "连接出错",
  realtime_log_handshake_timeout: "握手超时（没等到 welcome），重建连接",
  realtime_log_connected: "已连接（账号 {user}，心跳 {heartbeat}ms）",
  realtime_log_pong_timeout: "心跳无应答，判为掉线",
  realtime_log_replaced: "本连接已被顶掉（账号已在别处连接），不再重连",
  realtime_log_zone_blocked: "本区暂不可进（{reason}），不再重连",
  realtime_log_wrong_shard: "连接落在错误的分片上（第 {count} 次），重新取票后立即重连",
  realtime_log_disconnected: "连接断开（{reason}），退避后重连",
  realtime_log_retry: "第 {attempt} 次重试，{delay}ms 后重开",
  /** 登录/注册表单未填写完整 */
  login_input_empty_tip: "请输入账号和密码",
  /**
   * 登录页顶部：当前区服（{zone} = 区名）
   *
   * 区服在**登录页**就定（#1009）：登录前拉公共活区列表 `GET /zones` 选一个，
   * 登录成功后先按它 `POST /zones/select`，选角页拉到的就是这个区的角色。
   * 登录前拿不到「我在这个区有几个角色」（那要令牌），所以只显示区名，不显示角色数。
   */
  zone_current_label: "区服：{zone}",
  /** 登录页顶部：当前区服 + 可点击切换（只有两个及以上活区时才用这条） */
  zone_switch_label: "区服：{zone}（点击切换）",
  /** 选服弹窗标题 */
  zone_select_title: "选择区服",
  /** 选服弹窗说明（为什么必须先选一个区） */
  zone_select_hint: "不同区服的角色互不相通，进游戏前先选一个区",
  /** 选服弹窗的取消按钮（#1865：打开选服窗不等于必须换区，关掉就停在原来那个） */
  zone_select_cancel: "取消",
  /** 弹窗里标记「上次在」的区（= 本机记着的那个区，勾在登录页默认选中的那行） */
  zone_tag_current: "上次在",
  /** 弹窗里标记运营推荐的区（管理端 zones.recommended） */
  zone_tag_recommended: "推荐",
  /** 区状态：开放中（弹窗里每行中间那列） */
  zone_status_open: "开放中",
  /** 区状态：维护中（列举里置灰，点不了） */
  zone_status_maintenance: "维护中",
  /** 区状态：已关闭（不可逆，只能等运营合区处理） */
  zone_status_closed: "已关闭",
  /** 点维护中的区时的提示（不静默，否则玩家以为点坏了） */
  zone_unavailable_tip: "该区正在维护，暂时进不去",
  /** 点已关闭的区时的提示 */
  zone_closed_tip: "该区已关闭，无法进入",
  /** 在登录页选好区（{zone} = 区名；真正落到服务端是在点登录之后） */
  zone_picked_tip: "已选择 {zone}",
  /** 登录后按所选区切换失败、自动换了一个还能进的区（{from} = 原区名，{to} = 兜底区名） */
  zone_fallback_tip: "{from} 暂时进不去，已切换到 {to}",
  /**
   * 列表标题上的区名前缀（{zone} = 区名）
   *
   * 排行榜与帮会列表都是**按区**的数据（P2 / P3 之后），标题不写区名的话，
   * 玩家在 2 区打开看到「共 30 人上榜」，会以为是全服的数据。
   */
  zone_title_prefix: "{zone} · ",
  /**
   * 登录页区服列表拉取失败
   *
   * 不阻塞登录：拿不到列表就不显示区名，登录后按服务端记着的当前区走
   * （角色列表本来也是按那个区拉的）。这条提示只是让玩家知道「这次没得选」。
   */
  zone_load_failed_tip: "区服列表拉取失败，按上次的区进入",
  /**
   * 登录页整版文案（#1036，按 design/olua-login 设计稿）
   *
   * 全部是玩家可见文案，按仓库惯例收在这里（config-leak 审计：ui/ 不写中文字面量）。
   * 顶栏 / 面板标题这类要拉宽字距的标题直接把空格写进文案（客户端 Label 没有字距属性）。
   */

  /** 左上品牌副标（主标是真实 LOGO 图，见 images.ts.gameLogo） */
  login_brand_sub: "墨龙诀・初章",
  /** 首屏主标（金文字，替代原 LOGO 图；与选角页品牌字同一档 f72） */
  login_hero_title: "墨龙诀・初章",
  /** 顶栏版本胶囊（{version} = 服务端配置版本号，GET /game-config/version） */
  login_version_label: "VER {version}",
  /** 版本号拉取失败：整个胶囊隐藏，不显示编造的版本 */
  login_version_unavailable: "-",
  /** 首屏左列眉题 */
  login_eyebrow: "全新开源游戏",
  /** 首屏左列一句话简介 */
  login_tagline: "屠龙再启，兄弟聚首；一刀一级，热血攻沙。尘封的石门今日再度开启，等待归来的城主。",
  /** 职业预览标签：战士 / 法师 / 道士（与本作三职业对应） */
  login_class_warrior: "战士",
  login_class_mage: "法师",
  login_class_taoist: "道士",
  /** 职业预览说明（点对应标签时显示） */
  login_class_desc_warrior: "近战肉搏，高血高防；一柄重剑冲锋破甲，是沙城里最可靠的前排。",
  login_class_desc_mage: "远程法术，火墙雷电群攻清场；爆发极高，走位决定生死。",
  login_class_desc_taoist: "召唤神兽，施毒治愈辅助；攻守兼备，是队伍里稳得住的后背。",
  /** 公告栏左端的标签字 */
  login_notice_label: "公告",
  /** 登录面板左上角小字（稿件 .panel-eyebrow，10px 字距很开） */
  login_panel_eyebrow: "墨龙诀・初章",
  /** 登录面板标题 */
  login_panel_title: "账 号 登 录",
  /** 选服按钮：区列表还没拿到时的占位 */
  login_zone_unknown: "正在获取区服列表…",
  /** 记住账号勾选框（节点已删，文案留档） */
  login_remember: "记住账号",
  /** 忘记密码入口（节点已删，文案留档） */
  login_forgot: "忘记密码",
  /** 主按钮（设计稿「进入游戏」） */
  login_enter_button: "进 入 游 戏",
  /** 面板次要入口：注册新账号（与登录共用上方账号/密码输入框） */
  login_register: "注册新账号",
  /** 面板底部合规文案 */
  login_foot_notice: "健康游戏忠告 · 抵制不良游戏",
  /** 底部条版权 */
  login_copyright: "© 2026 墨龙诀・初章 运营团队 · 保留所有权利",
  /** 底部条协议入口（节点已删，文案留档） */
  login_link_agreement: "用户协议",
  login_link_privacy: "隐私政策",
  login_link_minor: "未成年人保护",
  /** 游戏修复入口（客户端暂无资源校验功能：飘字说明，暂时放置） */
  login_repair: "游戏修复",
  login_repair_tip: "正在校验本地资源完整性…",
  //#region 界面标签：小地图入口按钮（#1310 由图标改文字；几何见 SmallMap.ts 的 RAIL_GRID）
  /**
   * 声音开关的飘字提示（按钮两态文字见下）
   */
  sound_on_tip: "声音已开启",
  sound_off_tip: "声音已关闭",
  /** MapEntryRail 声音按钮的两态文字（随全局开关切换） */
  sound_button_on: "声音已开",
  sound_button_off: "声音已关",
  //#endregion
  /** 登录成功（{name} = 账号名） */
  login_success_tip: "登录成功，欢迎 {name}",
  /** 注册成功（{name} = 账号名） */
  register_success_tip: "注册成功，欢迎 {name}",
  /** 角色创建成功（服务端已保存后才提示） */
  role_create_success_tip: "角色创建成功",

  /**
   * 存档与服务端版本对齐异常（#1133 降噪后只在短时间内连续冲突时弹一次）
   *
   * 触发场景：本地防抖存档带修订号推上去时，服务端那行已被别的写入推进过（击杀经验 /
   * 拾取 / 用药 / 后台改动……绝大多数是战斗写入赛跑，不是后台真改了）。单次冲突静默重拉，
   * 窗口内撞两次才到这里 —— 提示口径是中性「已对齐 + 建议重进」，不再指控「后台被修改」。
   */
  role_sync_conflict_tip: "数据已与服务端对齐；若频繁出现，建议重新进入游戏",
  /** 角色已被后台删除（本地不该继续玩一个不存在的角色，回选角场景重来） */
  role_sync_missing_tip: "角色已被删除，请重新选择角色",
  /**
   * 角色已被管理员下线（账号的在线角色被清掉）
   *
   * 与「已被删除」分开：角色的存档还在，回选角界面重新选一次就能继续玩
   * （见 utils/net/RoleSync 的 kicked 分支）。
   */
  role_sync_kicked_tip: "你的角色已被管理员下线，请重新选择角色进入游戏",

  //#region 公告（玩家侧展示；拉取接口见服务端 GET /announcements/active）
  /** 级别标签：普通 */
  label_announcement_level_normal: "普通",
  /** 级别标签：重要 */
  label_announcement_level_important: "重要",
  /** 时间窗：开始时间未设（立即生效） */
  label_announcement_immediate: "立即生效",
  /** 时间窗：结束时间未设（不设截止） */
  label_announcement_longterm: "长期有效",
  /** 时间窗整体（{from} → {to}） */
  label_announcement_window: "{from} → {to}",
  /** 列表条目的第二行：级别 · 时间窗（{level} = 级别文案，{window} = 上面的时间窗） */
  label_announcement_item_meta: "{level} · {window}",
  /** 公告板：一条公告都没有 */
  label_announcement_empty: "暂无公告",
  /** 公告板：拉取失败（列表位置上的兜底说明） */
  label_announcement_load_failed: "公告加载失败，请稍后再试",
  /** 公告板：还没选公告时的提示 */
  label_announcement_pick: "请从左侧选择一条公告",
  //#region 消息中心（#429）
  // 固定界面文字（标题 / 页签 / 按钮 / 空态 / 翻页条）已烘进 MailDialog.prefab，
  // 这里只留运行时按数据插值的文本；新增静态字请先改 prefab，不要再往这里加。
  mail_claim_success: "附件已领取",
  mail_claim_bag_full: "背包放不下，先清出格子",
  mail_already_claimed: "这封邮件已经领过了",
  /** 行内领取按钮未领态文字（与 prefab 静态字一致，状态切回时用） */
  mail_action_claim: "领取",
  /** 行内领取按钮已领态文字（同时禁用置灰） */
  mail_action_claimed: "已领取",
  mail_claim_all_done: "已领取 {count} 封",
  mail_claim_all_partial: "领了 {ok} 封，{fail} 封没领到",
  mail_claim_all_stopped: "背包满了，先清出格子再领",
  mail_claim_failed: "领取失败，稍后再试",
  mail_remove_failed: "删除失败，稍后再试",
  mail_remove_confirm_title: "删除邮件",
  mail_remove_confirm_text: "确定删除「{title}」？删除后无法恢复。",
  mail_remove_unclaimed: "还有没领的奖励，先领取再删",
  mail_bind_gold: "绑定元宝 {count}",
  mail_exp: "经验 {count}",
  mail_item: "{name}×{count}",
  mail_separator: "　",
  /** 邮件来源标签（MailView.kind → 行右侧中文，数据驱动） */
  mail_kind_system: "系统",
  mail_kind_achievement: "成就",
  mail_kind_reward: "奖励",
  mail_kind_friend: "好友",
  mail_kind_guild: "行会",
  mail_kind_boss: "首领",
  mail_kind_combat: "战斗",
  mail_kind_gm: "运营",
} as const;

/** 文案模板参数 */
export type TextParams = Record<string, string | number>;

/**
 * 模板替换：把 `{name}` 换成 params.name
 * 缺参时保留原样（便于一眼看出漏传），而不是静默变成 undefined
 */
export function formatTemplate(template: string, params?: TextParams): string {
  if (!params) return template;
  return template.replace(/\{(\w+)\}/g, (raw, key: string) => {
    const value = params[key];
    return value === undefined ? raw : `${value}`;
  });
}

/**
 * 取文案（核心代码取文案的唯一入口）
 * key 未登记时返回 key 本身并告警，避免运行期白屏式排查
 */
export function getText(key: string, params?: TextParams): string {
  const template = (uiTexts as Record<string, string>)[key];
  if (template === undefined) {
    console.warn(`[texts] 未登记的文案 key：${key}`);
    return key;
  }
  return formatTemplate(template, params);
}

/** 造一个文案引用（校验层用，省得到处写对象字面量） */
export function textRef(key: string, params?: TextParams): TextRef {
  return { key, params };
}
