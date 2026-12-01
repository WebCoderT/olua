/**
 * 特效工作台「参考物」表的单测（#1739）
 *
 * 跑法：`node --experimental-strip-types tools/test-role-reference.ts`
 * （由 `make admin-test` / `make ci-static` 自动带上）
 *
 * 现场：工作台的「8 向施法」原来指到了 `role/boy/attack_skill_1` —— 那是角色素材的
 * **「攻击 1」**段（重击类近战），画面与普攻几乎一样、节奏慢 4 倍。运营选「施法」看到的是
 * 攻击动作，选「攻击」只觉得「变快了」，据此拖出来的 8 方向偏移全是错的，而且**不会报错**。
 *
 * 客户端真正播的施法动作是技能表 `action`（现网 `attack_far`，见
 * `types/animation.ts` 的 `ATTACK_FAR` 注释与 `admin/src/api/types.ts` 的
 * `SKILL_ACTION_OPTIONS`）。这里守三件事：
 *
 * 1. 表里的每一段都真在盘上（`role/boy/<键>` 成对的 plist + png），8 方向各若干帧；
 * 2. 每段的节奏 = `1 / 客户端 defaultRoleSpeedRate[动作]`，不许在管理端手填一个「看着舒服」的数；
 * 3. 「施法」这个参考物必须是 `attack_far`（回归守点），且工作台真的从这张表取图集。
 */

import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

import {
  DEFAULT_ROLE_REFERENCE,
  ROLE_REFERENCE_ACTIONS,
  ROLE_REFERENCES,
  isRoleReferenceAction,
} from "../admin/src/components/roleReferences.ts";

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), "..");
const RESOURCES = path.join(ROOT, "client/assets/resources");

let passed = 0;
function ok(name: string, fn: () => void) {
  try {
    fn();
    passed += 1;
    console.log(`  ✓ ${name}`);
  } catch (err) {
    console.error(`  ✗ ${name}`);
    throw err;
  }
}

/** 客户端 `defaultRoleSpeedRate` 表（`ACTION.X → 每秒循环数`） */
function clientSpeedRates(): Map<string, number> {
  const source = fs.readFileSync(path.join(ROOT, "client/assets/configs/role.ts"), "utf8");
  const start = source.indexOf("defaultRoleSpeedRate");
  assert.ok(start >= 0, "role.ts 里找不到 defaultRoleSpeedRate（本断言读不到）");
  const block = source.slice(start, source.indexOf("};", start));
  const rates = new Map<string, number>();
  for (const matched of block.matchAll(/\[ACTION\.([A-Z0-9_]+)\]:\s*([\d.]+)/g)) {
    rates.set(matched[1].toLowerCase(), Number(matched[2]));
  }
  assert.ok(rates.size >= 4, "速度倍率表解析不出动作（格式变了？）");
  return rates;
}

/** 图集里的帧名（`d0_00.png` …），用来核「8 方向各几帧」 */
function frameKeysOf(atlas: string): string[] {
  const dir = path.join(RESOURCES, atlas);
  const name = atlas.split("/").pop() ?? "";
  const plist = path.join(dir, `${name}.plist`);
  assert.ok(fs.existsSync(plist), `图集缺 plist：${atlas}/${name}.plist`);
  assert.ok(fs.existsSync(path.join(dir, `${name}.png`)), `图集缺 png：${atlas}/${name}.png`);
  return [...fs.readFileSync(plist, "utf8").matchAll(/<key>([^<]+\.png)<\/key>/g)].map((m) => m[1]);
}

console.log("参考物表：四段动作与帧数");

ok("四个参考物都是 8 方向、每方向帧数一致（方向前缀 d0…d7）", () => {
  for (const action of ROLE_REFERENCE_ACTIONS) {
    const keys = frameKeysOf(ROLE_REFERENCES[action].atlas);
    const perDirection = new Map<string, number>();
    for (const key of keys) {
      const direction = key.split("_")[0];
      perDirection.set(direction, (perDirection.get(direction) ?? 0) + 1);
    }
    assert.deepEqual(
      [...perDirection.keys()].sort(),
      ["d0", "d1", "d2", "d3", "d4", "d5", "d6", "d7"],
      `${action} 的帧不是 8 个方向（实际 ${[...perDirection.keys()].join(",")}）`,
    );
    const counts = new Set(perDirection.values());
    assert.equal(counts.size, 1, `${action} 各方向帧数不一致：${JSON.stringify([...perDirection])}`);
    assert.ok([...counts][0] >= 1, `${action} 每方向 0 帧`);
  }
});

ok("节奏 = 1 / 客户端速度倍率（不许在管理端另调一套）", () => {
  const rates = clientSpeedRates();
  for (const action of ROLE_REFERENCE_ACTIONS) {
    const rate = rates.get(action);
    assert.ok(rate && rate > 0, `客户端没给 ${action} 定义速度倍率`);
    const expected = 1 / (rate as number);
    assert.ok(
      Math.abs(ROLE_REFERENCES[action].cycle - expected) < 1e-6,
      `${action} 的 cycle=${ROLE_REFERENCES[action].cycle}，客户端倍率 ${rate} → 应为 ${expected}`,
    );
  }
});

console.log("施法参考物归属（#1739 回归守点）");

ok("「施法」就是 attack_far（`attack_skill_1` 是「攻击 1」段，不是施法）", () => {
  const castActions = ROLE_REFERENCE_ACTIONS.filter((action) => ROLE_REFERENCES[action].label.includes("施法"));
  assert.deepEqual(castActions, ["attack_far"], `标了「施法」的参考物：${castActions.join(",")}`);
  assert.ok(
    !ROLE_REFERENCES.attack_skill_1.label.includes("施法"),
    "attack_skill_1 的文案又写成施法了 —— 它是重击类近战段，画面与普攻几乎一样",
  );
  // 现网技能表的 action 只有这两种「会播动作」的值，参考物必须都覆盖到
  assert.ok(ROLE_REFERENCE_ACTIONS.includes("attack_near"), "少了 attack_near（近战普攻）");
  assert.ok(ROLE_REFERENCE_ACTIONS.includes("attack_far"), "少了 attack_far（施法）");
});

ok("默认参考物是站立，且是表里的键", () => {
  assert.equal(DEFAULT_ROLE_REFERENCE, "stand");
  assert.ok(isRoleReferenceAction(DEFAULT_ROLE_REFERENCE));
  assert.equal(isRoleReferenceAction("ground"), false);
  assert.equal(isRoleReferenceAction("attack"), false, "attack 是怪物段，角色素材没有");
});

console.log("工作台接线（源码守点）");

ok("工作台从 roleReferences 取图集与节奏，不自己写死", () => {
  const source = fs.readFileSync(path.join(ROOT, "admin/src/components/SkillEffectWorkbench.tsx"), "utf8");
  assert.ok(source.includes('from "./roleReferences"'), "工作台没引参考物表");
  assert.ok(
    source.includes("ROLE_REFERENCES[reference].atlas"),
    "装载裸模时没从表里取图集（写死的话改了表也不生效）",
  );
  assert.ok(
    source.includes("ROLE_REFERENCES[reference].cycle"),
    "节拍没从表里取（「选哪个只是变快」就是这么来的）",
  );
  assert.ok(
    !/REFERENCES\.(attack|skill)\b/.test(source),
    "工作台还留着手写的 REFERENCES 键（旧的 attack/skill 映射）",
  );
});

console.log(`\n${passed} 项全部通过`);
