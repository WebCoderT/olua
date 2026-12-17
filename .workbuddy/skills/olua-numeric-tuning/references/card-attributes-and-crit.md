# 卡片累积属性与暴击口径（olua 实战沉淀）

> 触发：用户问"卡片属性怎么算进人物""暴击率怎么算""暴击伤害/破甲配置值怎么变成面板百分比"
> "按品质批量配卡片属性""1 星卡怎么没加成""角色暴击率为什么是 9.8"。

## 一、卡片累积属性怎么进人物

- **存档字段**：`data.cardAttributes`（12 键对象），由 `common/utils/card-attributes.util.ts`
  的 `computeCardAttributes(held, configs, rules, thresholds)` 纯函数算出：每张持有卡独立算星级
  （`cardStarOf(count, thresholds)`），累积值 = `2..star` 每星 `attr_value` 之和
  （**1 星规则是"持有即享"的基础加成**，从 2 星起才叫合成），同名键跨卡相加。
- **写入时机**：发卡（`drop.service → roles.applyCardGrant`）、写档重算
  （`applyAuthoritativeAttributes` 加 roleId）、管理端设数量（`CardLevelService.setCount`）三处，
  共用同一算法避免"发卡加了升级又没了"。
- **汇总读取**：`roleAttributeSourceOf` 从 data 读 `cardAttributes`，`role-attributes.ts` 把它转成
  bundle 加进面板/伤害；rate 三键单独读。
- **在线号必须走服务接口重算**（见 SKILL.md 必查第 5 条），直接改库会被覆盖。

## 二、rate 三键的单位换算（最容易口误）

配置层 `monster_card_stars.attr_value` 是**整数**（DB INTEGER + DTO `@IsInt`）。
暴击率 / 暴击伤害 / 破甲的加成值语义是**百分点整数**：

```
面板暴击率 = clamp01(成长标量critRate + cardAttributes.critRate / 100 + 技能crit_rate)
面板暴击倍率 = max(1, 成长标量critDamage + cardAttributes.critDamage / 100)
角色破防   = clamp01(cardAttributes.defIgnore / 100)
roleUpdate 帧推的是 0~1 比例 → 客户端 ×100 显示为百分比
```

- **配置填 1 = 1 个百分点**（`/100` → 0.01 → 面板 1%），不是 0.1%。曾多次口误成 0.1%，注意。
- 整数键（maxHp / hpRecover）每星默认 100、rate 键每星默认 1，配置层缺省按属性类型选
  （`defaultStarValueOfAttrKey`），别全局改 `CARD_DEFAULT_STAR_VALUE`（会让新建暴击卡默认 100 = 100%）。
- 暴击倍率显示 `1.59 → 159%`；技能自带暴击率**不进面板**，只在结算时 `critProfileOf` 相加。

## 三、面板暴击率不是"卡片值"——还有贵族倍率

`roleUpdate` 帧推的是 `summarizeOnlineAttributes(属性, 状态倍率)`，状态倍率里除了限时 buff，
还有**贵族永久虚拟状态**（按充值额度现算，不写 `role_status` 表）：

```
贵族4级（充值 5000 解锁，状态 2013「富贵荣华」）→ critRate ×1.4
实例：卡片 7% × 贵族 1.4 = 面板 9.8%
```

看到面板值和卡片值对不上，先查贵族档（`nobles.status_ids` → `statuses.levels` 的倍率），
别急着判 bug。只算卡片不算状态的"裸值"测试脚本会得到不同结果，是正常的。

## 四、按品质批量配属性（用户口径）

品质 → 默认属性（新建卡自动选，运营可覆盖）：

| 品质 | 属性 | 键 |
|---|---|---|
| 普通 1 | 生命 | maxHp |
| 稀有 2 | 生命回复 | hpRecover |
| 传说 3 | 暴击率 | critRate |
| 珍藏 4 | 暴击伤害 | critDamage |
| 特殊 5 | 破甲 | defIgnore |

常量唯一真相：`common/constants/monster-cards.ts` 的 `CARD_QUALITY_ATTR` /
`defaultAttrKeyOfQuality`。管理端 `MonsterCardsPage` 有一份同源镜像（守点比对防漂移）。
批量改存量用一次性脚本改库 + 走服务接口重算老号（见必查第 5 条）。

## 五、1 星为什么没加成

星级规则从 2 星起是历史设计（1 星=初始态），`cumulativeCardValue` 累加 `target_star <= star`
的规则——1 星卡一条都不满足 → 加成 0。用户往往直觉"持有就该有基础加成"。
修法选"给所有卡补一条 `target_star=1` 规则"（不动算法），并把服务端 `assertStarRange` 下限
从 2 放开到 1、管理端表格/一键补齐从 1 星起（1 星标注"持有即享·无需合成"）。
补规则后**必须走服务接口重算老号**，否则在线号卡在旧值。
