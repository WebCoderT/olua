/**
 * 转生口径的单测（#1781 / #2073）
 *
 * 跑法：`node --experimental-strip-types tools/test-rebirth.ts`（`make ci-stage`/`make test-changed` 会带上）
 *
 * 转生的两个等级很容易被写成同一个东西，而写混之后**不会有任何报错**：
 * 面板照样显示、经验照样加，只是「转生一次 = 永久残疾」。这一份把规则钉死：
 *
 * 1. **累计等级**（`totalLevelOf`）：当前等级 + 最后一转的累计门槛，下限 1。
 *    转生后当前等级回到 1，累计仍是 61 / 121 —— 进图 / 穿戴 / 击杀经验、以及属性
 *    读的都是它。写成「读当前等级」的症状：转生后原图进不去、原装备穿不上、面板归零。
 * 2. **门槛是累计值**（`rebornLevelOffsetOf`）：取最后一转的 `levelNeed`，不是历次求和。
 *    #2073 之前是求和（100 + 200 = 300），现在第 2 转门槛就是 120。
 * 3. **不跳号**（`nextRebirthOf`）：只认 `reborn + 1`。库被手改过（只剩第 2 转）时返回 null，
 *    而不是让 0 次的号直接去转第 2 转。
 *
 * 数值不锁：门槛取 60 / 120 这类**输入**，断言的是「关系」而不是某个数 ——
 * 运营随时能在管理端改门槛，写死期望值会让这套测试先于产品坏掉。
 */

import assert from "node:assert/strict";

import { defaultRebirthLabel } from "../server/src/common/constants/rebirth.ts";
import { applyRebirthOverrides, nextRebirthOf, parseBindGoldCost, parseRebirthCosts, rebirthCount, type RebirthSource } from "../server/src/common/constants/rebirth-runtime.ts";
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
function row(times: number, levelNeed: number, label = `第 ${times} 转`): RebirthSource {
  return { times, level_need: levelNeed, label };
}

//#region 一、累计等级
console.log("totalLevelOf · 累计等级");

ok("累计等级 = 当前等级 + 最后一转的累计门槛", () => {
  assert.equal(totalLevelOf(1, 60), 61);
  assert.equal(totalLevelOf(60, 120), 180);
});

ok("没转过（offset = 0）就是当前等级", () => {
  assert.equal(totalLevelOf(60, 0), 60);
});

ok("下限 1：转生扣到 0 级也不会出现 0 / 负数（等级 0 会让经验曲线与进图判定都除零）", () => {
  assert.equal(totalLevelOf(0, 0), 1);
  assert.equal(totalLevelOf(-5, 0), 1);
});

ok("脏列（字符串 / NaN / 小数）收口成非负整数，不抛也不变 NaN", () => {
  assert.equal(totalLevelOf("10", "60"), 70);
  assert.equal(totalLevelOf(10.9, 60.9), 70);
  assert.equal(totalLevelOf(undefined, null), 1);
  assert.equal(totalLevelOf(Number.NaN, 60), 60);
});

ok("门槛为负（脏数据）不抵扣累计等级", () => {
  assert.equal(totalLevelOf(100, -50), 100);
});

ok("台阶接得上：1 转后 1 级 = 累计 61，练回 60 级 = 累计 120（正好够第 2 转）", () => {
  const firstNeed = 60;
  const afterFirst = totalLevelOf(1, firstNeed);
  assert.equal(afterFirst, 61);
  assert.equal(totalLevelOf(60, firstNeed), 120);
  assert.ok(totalLevelOf(60, firstNeed) >= 120);
});
//#endregion

//#region 二、存档历史
console.log("rebirthsOf / rebornCountOf / rebornLevelOffsetOf · 存档历史");

ok("正常历史：条数 = 转生次数、偏移 = **最后一转**的累计门槛（不是历次求和）", () => {
  const history = [
    { times: 1, levelNeed: 60 },
    { times: 2, levelNeed: 120 },
  ];
  assert.equal(rebornCountOf(history), 2);
  assert.equal(rebornLevelOffsetOf(history), 120);
  assert.equal(totalLevelOf(1, rebornLevelOffsetOf(history)), 121);
});

ok("不是数组 / 空数组 = 0 次（脏档按「没转过」处理，不拦人进游戏）", () => {
  for (const bad of [undefined, null, "", "[]", {}, 42]) {
    assert.equal(rebornCountOf(bad), 0);
    assert.equal(rebornLevelOffsetOf(bad), 0);
  }
  assert.deepEqual(rebirthsOf([]), []);
});

ok("门槛 <= 0 的条目丢掉：白转的条目留在历史里会让累计等级虚高", () => {
  const history = [{ times: 1, levelNeed: 0 }, { times: 2, levelNeed: 120 }];
  assert.equal(rebornCountOf(history), 1);
  assert.equal(rebornLevelOffsetOf(history), 120);
});

ok("条目缺 times 时按序号补（只做展示，判定只认 levelNeed）", () => {
  const rows = rebirthsOf([{ levelNeed: 60 }, { levelNeed: 120 }]);
  assert.deepEqual(rows.map((r) => r.times), [1, 2]);
});

ok("历史只增不改：运营改当前配置不影响已记下的累计门槛", () => {
  // 第 1 转当年记的是 60，运营后来把门槛调成 70 —— 老玩家累计等级不会跟着涨
  const history = [{ times: 1, levelNeed: 60 }];
  applyRebirthOverrides([row(1, 70)]);
  assert.equal(rebornLevelOffsetOf(history), 60);
  assert.equal(totalLevelOf(1, rebornLevelOffsetOf(history)), 61);
});

ok("历史乱序也取最大的那条门槛（第 3 转 180 不会被第 1 转 60 覆盖）", () => {
  const history = [{ times: 3, levelNeed: 180 }, { times: 1, levelNeed: 60 }];
  assert.equal(rebornLevelOffsetOf(history), 180);
});
//#endregion

//#region 三、下一转
console.log("nextRebirthOf · 下一转（不跳号）");

ok("0 次 + 配了第 1 转 → 下一转是第 1 转", () => {
  applyRebirthOverrides([row(1, 60)]);
  const next = nextRebirthOf(0);
  assert.equal(next && next.times, 1);
  assert.equal(next && next.level_need, 60);
});

ok("已经转到最后一转 → null（到头了，客户端据此隐藏入口）", () => {
  applyRebirthOverrides([row(1, 60)]);
  assert.equal(nextRebirthOf(1), null);
});

ok("跳号：只配了第 2 转时 0 次的号拿到 null（不许跳过第 1 转）", () => {
  applyRebirthOverrides([row(2, 120)]);
  assert.equal(nextRebirthOf(0), null);
  assert.equal(nextRebirthOf(1)?.times, 2);
});

ok("空表 → 谁都没有下一转（转生接口据此回 50156）", () => {
  applyRebirthOverrides([]);
  assert.equal(nextRebirthOf(0), null);
});

ok("下一转带回的是当前配置（改门槛立刻生效，不是历史值）", () => {
  applyRebirthOverrides([row(2, 130)]);
  const next = nextRebirthOf(1);
  assert.equal(next?.level_need, 130);
});
//#endregion

//#region 四、装表时的收口
console.log("applyRebirthOverrides · 脏行收口");

ok("times <= 0 的行丢掉：第 0 转会让下一转查表错位", () => {
  applyRebirthOverrides([row(0, 30), row(1, 60)]);
  assert.equal(rebirthCount(), 1);
  assert.equal(nextRebirthOf(0)?.level_need, 60);
});

ok("列是字符串也认（node:sqlite 的 REAL / 手改的库都可能给字符串）", () => {
  applyRebirthOverrides([{ times: "1" as unknown as number, level_need: "60" as unknown as number, label: "一" }]);
  const next = nextRebirthOf(0);
  assert.equal(next?.level_need, 60);
});

ok("门槛小数向下取整（等级是整数，门槛带小数会让「刚好压线」变成浮点比较）", () => {
  applyRebirthOverrides([row(1, 60.9)]);
  assert.equal(nextRebirthOf(0)?.level_need, 60);
});
//#endregion

//#region 五、默认值
console.log("defaultRebirthLabel · 管理端新建的缺省");

ok("名称缺省 = 第 N 转", () => {
  assert.equal(defaultRebirthLabel(1), "第 1 转");
  assert.equal(defaultRebirthLabel(7), "第 7 转");
});
//#endregion

//#region 六、转生费用与所需道具
console.log("parseRebirthCosts / parseBindGoldCost · 费用与道具清单的脏值收口");

ok("只认后台物品配置里的 item 道具，bindGold / money 一律不认", () => {
  const raw = JSON.stringify([
    { kind: "bindGold", id: "", count: 100 },
    { kind: "money", id: "money_gold_100", count: 2 },
    { kind: "item", id: "material_1", count: 5 },
  ]);
  assert.deepEqual(parseRebirthCosts(raw), [{ kind: "item", id: "material_1", count: 5 }]);
});

ok("道具 id 去首尾空格", () => {
  assert.deepEqual(parseRebirthCosts([{ kind: "item", id: " material_1 ", count: 2 }]), [
    { kind: "item", id: "material_1", count: 2 },
  ]);
});

ok("非法类别 / 空 id / 数量 <= 0 / 重复同 id 一律丢掉", () => {
  assert.deepEqual(
    parseRebirthCosts([
      { kind: "unknown", id: "x", count: 1 },
      { kind: "item", id: "", count: 1 },
      { kind: "item", id: "material_1", count: 0 },
      { kind: "item", id: "material_1", count: 3 },
      { kind: "item", id: "material_1", count: 9 },
    ]),
    [{ kind: "item", id: "material_1", count: 3 }],
  );
});

ok("坏 JSON / 非数组 / 空串 = 没配消耗", () => {
  for (const bad of [undefined, null, "", "{bad", 42, {}]) {
    assert.deepEqual(parseRebirthCosts(bad), []);
  }
});

ok("bindGoldCost 脏值收口：负数 / 小数 / 非数值 = 0", () => {
  assert.equal(parseBindGoldCost(50), 50);
  assert.equal(parseBindGoldCost("50.9"), 50);
  for (const bad of [undefined, null, "", "bad", -1, {}]) {
    assert.equal(parseBindGoldCost(bad), 0);
  }
});

ok("applyRebirthOverrides 后 nextRebirthOf 带回 bind_gold_cost 与解析好的 costs", () => {
  applyRebirthOverrides([
    {
      times: 1,
      level_need: 60,
      label: "第 1 转",
      bind_gold_cost: "100",
      costs: JSON.stringify([
        { kind: "money", id: "money_gold_100", count: 2 },
        { kind: "item", id: "material_1", count: 5 },
      ]),
    },
  ]);
  const next = nextRebirthOf(0);
  assert.equal(next?.bind_gold_cost, 100);
  assert.deepEqual(next?.costs, [{ kind: "item", id: "material_1", count: 5 }]);
});
//#endregion

console.log(`\n转生口径（#1781 / #2073）：${passed} 条通过`);
