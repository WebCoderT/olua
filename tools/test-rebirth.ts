/**
 * 转生口径的单测（#1781）
 *
 * 跑法：`node --experimental-strip-types tools/test-rebirth.ts`（`make ci-stage`/`make test-changed` 会带上）
 *
 * 转生的两个等级很容易被写成同一个东西，而写混之后**不会有任何报错**：
 * 面板照样显示、经验照样加，只是「转生一次 = 永久残疾」。这一份把三条纯规则钉死：
 *
 * 1. **累计等级**（`totalLevelOf`）：当前等级 + 历次扣掉的门槛之和，下限 1。
 *    转生后当前等级掉到 10，累计仍是 1010 —— 进图 / 穿戴 / 击杀经验的等级差读的都是它。
 *    写成「读当前等级」的症状：转生后原图进不去、原装备穿不上、怪给 80 经验。
 * 2. **倍率查表**（`rebirthRateOf`）：`times <= N` 的最后一条；空表 = 1（不回落）；
 *    某档被删 / 次数超出配置时**回落到更早一档**，不是掉回 1（战力凭空减半最难解释）。
 * 3. **不跳号**（`nextRebirthOf`）：只认 `reborn + 1`。库被手改过（只剩第 2 转）时返回 null，
 *    而不是让 0 次的号直接去转第 2 转。
 *
 * 数值不锁：门槛取 1000 / 2000 这类**输入**，断言的是「关系」而不是某个数 ——
 * 运行时倍率读的是运营现配的行（`attr_rate` 可改），写死期望值会让这套测试先于产品坏掉。
 */

import assert from "node:assert/strict";

import { defaultRebirthLabel, defaultRebirthRate } from "../server/src/common/constants/rebirth.ts";
import {
  applyRebirthOverrides,
  nextRebirthOf,
  rebirthCount,
  rebirthRateOf,
  type RebirthSource,
} from "../server/src/common/constants/rebirth-runtime.ts";
import { rebornCountOf, rebornLevelOffsetOf, rebirthsOf, totalLevelOf } from "../server/src/common/utils/rebirth.util.ts";

let passed = 0;

function ok(label: string, fn: () => void): void {
  try {
    fn();
    passed += 1;
    console.log(`  ✓ ${label}`);
  } catch (err) {
    console.error(`  ✗ ${label}`);
    throw err;
  }
}

/** 造一行配置（只写关心的列，其余取缺省） */
function row(times: number, levelNeed: number, attrRate = times + 1, label = `第 ${times} 转`): RebirthSource {
  return { times, level_need: levelNeed, attr_rate: attrRate, label };
}

//#region 一、累计等级
console.log("totalLevelOf · 累计等级");

ok("累计等级 = 当前等级 + 历次门槛和（转生只搬数字，总量不变）", () => {
  assert.equal(totalLevelOf(10, 1000), 1010);
  assert.equal(totalLevelOf(100, 1000 + 2000), 3100);
});

ok("没转过（offset = 0）就是当前等级", () => {
  assert.equal(totalLevelOf(1010, 0), 1010);
});

ok("下限 1：转生扣到 0 级也不会出现 0 / 负数（等级 0 会让经验曲线与进图判定都除零）", () => {
  assert.equal(totalLevelOf(0, 0), 1);
  assert.equal(totalLevelOf(-5, 0), 1);
});

ok("脏列（字符串 / NaN / 小数）收口成非负整数，不抛也不变 NaN", () => {
  assert.equal(totalLevelOf("10", "1000"), 1010);
  assert.equal(totalLevelOf(10.9, 1000.9), 1010);
  assert.equal(totalLevelOf(undefined, null), 1);
  assert.equal(totalLevelOf(Number.NaN, 1000), 1000);
});

ok("门槛为负（脏数据）不抵扣累计等级", () => {
  assert.equal(totalLevelOf(100, -50), 100);
});
//#endregion

//#region 二、存档历史
console.log("rebirthsOf / rebornCountOf / rebornLevelOffsetOf · 存档历史");

ok("正常历史：条数 = 转生次数、门槛和 = 累计偏移", () => {
  const history = [
    { times: 1, levelNeed: 1000 },
    { times: 2, levelNeed: 2000 },
  ];
  assert.equal(rebornCountOf(history), 2);
  assert.equal(rebornLevelOffsetOf(history), 3000);
  assert.equal(totalLevelOf(10, rebornLevelOffsetOf(history)), 3010);
});

ok("不是数组 / 空数组 = 0 次（脏档按「没转过」处理，不拦人进游戏）", () => {
  for (const bad of [undefined, null, "", "[]", {}, 42]) {
    assert.equal(rebornCountOf(bad), 0);
    assert.equal(rebornLevelOffsetOf(bad), 0);
  }
  assert.deepEqual(rebirthsOf([]), []);
});

ok("门槛 <= 0 的条目丢掉：白转的条目留在历史里会让累计等级虚高", () => {
  const history = [{ times: 1, levelNeed: 0 }, { times: 2, levelNeed: 2000 }];
  assert.equal(rebornCountOf(history), 1);
  assert.equal(rebornLevelOffsetOf(history), 2000);
});

ok("条目缺 times 时按序号补（只做展示，判定只认 levelNeed）", () => {
  const rows = rebirthsOf([{ levelNeed: 1000 }, { levelNeed: 2000 }]);
  assert.deepEqual(rows.map((r) => r.times), [1, 2]);
});

ok("历史只增不改：运营改当前配置不影响已付出的门槛和", () => {
  // 第 1 转当年扣的是 1000，运营后来把门槛调成 800 —— 老玩家不会退 200 级
  const history = [{ times: 1, levelNeed: 1000 }];
  applyRebirthOverrides([row(1, 800)]);
  assert.equal(rebornLevelOffsetOf(history), 1000);
  assert.equal(totalLevelOf(10, rebornLevelOffsetOf(history)), 1010);
});
//#endregion

//#region 三、倍率
console.log("rebirthRateOf · 属性倍率（只乘等级曲线那一份）");

ok("空表 = 没配 → 一律 1（不回落任何出厂门槛）", () => {
  applyRebirthOverrides([]);
  assert.equal(rebirthCount(), 0);
  assert.equal(rebirthRateOf(0), 1);
  assert.equal(rebirthRateOf(3), 1);
});

ok("没转过（0 次）→ 1，即使配了表也不读", () => {
  applyRebirthOverrides([row(1, 1000, 5)]);
  assert.equal(rebirthRateOf(0), 1);
  assert.equal(rebirthRateOf(undefined), 1);
});

ok("转 N 次取第 N 行的倍率（1 转 ×2 / 2 转 ×3）", () => {
  applyRebirthOverrides([row(1, 1000, 2), row(2, 2000, 3)]);
  assert.equal(rebirthRateOf(1), 2);
  assert.equal(rebirthRateOf(2), 3);
});

ok("次数超出配置 → 停在最后一档，不掉回 1（战力凭空减半最难解释）", () => {
  applyRebirthOverrides([row(1, 1000, 2), row(2, 2000, 3)]);
  assert.equal(rebirthRateOf(9), 3);
});

ok("中间某档被删 → 回落到更早一档，不是掉回 1", () => {
  // 只剩第 1 转（倍率 2）与第 3 转（倍率 5）；停在第 3 转的号拿 5，停在第 2 转的号拿 2
  applyRebirthOverrides([row(1, 1000, 2), row(3, 3000, 5)]);
  assert.equal(rebirthRateOf(1), 2);
  assert.equal(rebirthRateOf(2), 2);
  assert.equal(rebirthRateOf(3), 5);
});

ok("attr_rate <= 0 的行跳过（0 倍 = 属性清零，不是「没配」）", () => {
  applyRebirthOverrides([row(1, 1000, 2), row(2, 2000, 0)]);
  assert.equal(rebirthRateOf(2), 2);
});

ok("乱序入表也按第几转排序查（仓储 ORDER BY 不是唯一保障）", () => {
  applyRebirthOverrides([row(2, 2000, 3), row(1, 1000, 2)]);
  assert.equal(rebirthRateOf(1), 2);
  assert.equal(rebirthRateOf(2), 3);
});
//#endregion

//#region 四、下一转
console.log("nextRebirthOf · 下一转（不跳号）");

ok("0 次 + 配了第 1 转 → 下一转是第 1 转", () => {
  applyRebirthOverrides([row(1, 1000)]);
  const next = nextRebirthOf(0);
  assert.equal(next && next.times, 1);
  assert.equal(next && next.level_need, 1000);
});

ok("已经转到最后一转 → null（到头了，客户端据此隐藏入口）", () => {
  applyRebirthOverrides([row(1, 1000)]);
  assert.equal(nextRebirthOf(1), null);
});

ok("跳号：只配了第 2 转时 0 次的号拿到 null（不许跳过第 1 转）", () => {
  applyRebirthOverrides([row(2, 2000)]);
  assert.equal(nextRebirthOf(0), null);
  assert.equal(nextRebirthOf(1)?.times, 2);
});

ok("空表 → 谁都没有下一转（转生接口据此回 50156）", () => {
  applyRebirthOverrides([]);
  assert.equal(nextRebirthOf(0), null);
});

ok("下一转带回的是当前配置（改门槛立刻生效，不是历史值）", () => {
  applyRebirthOverrides([row(2, 2600, 4)]);
  const next = nextRebirthOf(1);
  assert.equal(next?.level_need, 2600);
  assert.equal(next?.attr_rate, 4);
});
//#endregion

//#region 五、装表时的收口
console.log("applyRebirthOverrides · 脏行收口");

ok("times <= 0 的行丢掉：第 0 转会让倍率查表错位", () => {
  applyRebirthOverrides([row(0, 500, 2), row(1, 1000, 2)]);
  assert.equal(rebirthCount(), 1);
  assert.equal(nextRebirthOf(0)?.level_need, 1000);
});

ok("列是字符串也认（node:sqlite 的 REAL / 手改的库都可能给字符串）", () => {
  applyRebirthOverrides([
    { times: "1" as unknown as number, level_need: "1000" as unknown as number, attr_rate: "2.5" as unknown as number, label: "一" },
  ]);
  const next = nextRebirthOf(0);
  assert.equal(next?.level_need, 1000);
  assert.equal(rebirthRateOf(1), 2.5);
});

ok("门槛小数向下取整（等级是整数，门槛带小数会让「刚好压线」变成浮点比较）", () => {
  applyRebirthOverrides([row(1, 1000.9)]);
  assert.equal(nextRebirthOf(0)?.level_need, 1000);
});
//#endregion

//#region 六、默认值
console.log("defaultRebirthLabel / defaultRebirthRate · 管理端新建的缺省");

ok("名称缺省 = 第 N 转", () => {
  assert.equal(defaultRebirthLabel(1), "第 1 转");
  assert.equal(defaultRebirthLabel(7), "第 7 转");
});

ok("倍率缺省 = 上一转 + 1（首次 ×2）", () => {
  assert.equal(defaultRebirthRate(null), 2);
  assert.equal(defaultRebirthRate(undefined), 2);
  assert.equal(defaultRebirthRate(2), 3);
  assert.equal(defaultRebirthRate(9), 10);
});

ok("上一转是脏值 / 小于下限时给 2，不给 NaN", () => {
  assert.equal(defaultRebirthRate(Number.NaN), 2);
  assert.equal(defaultRebirthRate(0), 2);
  assert.equal(defaultRebirthRate(-3), 2);
});
//#endregion

console.log(`\n转生口径（#1781）：${passed} 条通过`);
