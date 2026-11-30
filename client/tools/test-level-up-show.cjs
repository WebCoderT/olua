#!/usr/bin/env node
/**
 * 升级演出的接线守点（#1567）
 *
 * 「升级要有光效 + 音效」这件事，客户端有四条接回来的路径：
 * 击杀奖励 / 队友分账 / 升级卷轴单条 / 自动使用批量。演出本身只有一份
 * （`storage/level-up-show.ts` 的 `playLevelUpShow`），这里钉的是**四条都调它**。
 *
 * 为什么值得一条守点：这三行曾经被分别抄在两条路径上，而卷轴那两条从一开始就没抄 ——
 * 表现是「用卷轴升级，等级涨了、属性也变了，就是没有那一道光」，玩家以为是客户端卡了。
 * 抄漏一处是完全静默的，没有任何报错，只能靠这条断言拦。
 *
 * 口径（与仓库测试纪律一致）：只校验**接线与判据形状**，不校验数值
 * （特效摆位 / 缩放 / 时长在 `ui_effects` 表里，属于配置，进断言只会变成改配置就红）。
 *
 * 用法：`make client-test`（或 `node client/tools/test-level-up-show.cjs`）
 */
const fs = require("fs");
const path = require("path");

let passed = 0;
const failures = [];

function check(condition, label, extra) {
  if (condition) {
    passed += 1;
    console.log(`  [OK] ${label}`);
    return true;
  }
  failures.push(extra === undefined ? label : `${label}（实际：${extra}）`);
  console.log(`  [!!] ${failures[failures.length - 1]}`);
  return false;
}

const root = path.join(__dirname, "..");
const storageDir = path.join(root, "assets/ui/core/storage");
const read = (name) => fs.readFileSync(path.join(storageDir, name), "utf8");
const showSource = read("level-up-show.ts");
const battleSource = read("battle-applier.ts");
const bagSource = read("bag-service.ts");

/**
 * 按大括号配对切出方法体（切法与 `test-role-vitals.cjs` 同一份，多一步跳过参数列表）
 *
 * 为什么不直接从签名往后找第一个 `{`：`applyPartyExpGain(gain: { exp: number; ... })`
 * 的形参里有 `{}` 类型字面量，那样切出来的「方法体」其实是类型定义 —— 里面永远不含目标调用，
 * 断言会变成一条永远红的假红（或者把校验挪到别处后变成假绿）。先按圆括号配对跳过形参，
 * 再从 `)` 之后找方法体的 `{`。
 *
 * 签名找不到时返回**空串**：调用方必须判空，方法改名了也要红。
 */
function methodBody(source, signature) {
  const start = source.indexOf(signature);
  if (start < 0) return "";
  let i = source.indexOf("(", start);
  if (i < 0) return "";
  let paren = 0;
  for (; i < source.length; i += 1) {
    if (source[i] === "(") paren += 1;
    else if (source[i] === ")") {
      paren -= 1;
      if (paren === 0) {
        i += 1;
        break;
      }
    }
  }
  const open = source.indexOf("{", i);
  if (open < 0) return "";
  let depth = 0;
  for (let j = open; j < source.length; j += 1) {
    const ch = source[j];
    if (ch === "{") depth += 1;
    else if (ch === "}") {
      depth -= 1;
      if (depth === 0) return source.slice(open + 1, j);
    }
  }
  return "";
}

// 反证：切法本身可信 —— 方法名对不上必须拿到空串；形参带类型字面量的方法也要切到真方法体
check(methodBody(bagSource, "static async useNoSuchMethodAtAll(") === "", "反证：方法名不存在时切出空串（切法可信）");
check(
  methodBody(battleSource, "static applyPartyExpGain(").includes("playLevelUpShow()"),
  "反证：形参带 `{ ... }` 类型字面量时仍切到真方法体（不会被类型定义带偏）",
);

console.log("— 统一入口（level-up-show.ts）—");
check(/export function playLevelUpShow\(\): void/.test(showSource), "导出 playLevelUpShow()（唯一入口）");
const showBody = methodBody(showSource, "export function playLevelUpShow(");
check(showBody !== "", "能切到 playLevelUpShow 方法体（函数没被改名）");
check(/GameUiHelper\.createUpgradeEffect\(\)/.test(showBody), "方法体里建升级特效节点");
check(/if \(upgradeEffect\) LayerManager\.addToUILayer\(upgradeEffect\)/.test(showBody), "节点非空才挂 UI 层（服务端关了不建节点）");
check(/SoundManager\.play\("level_up"\)/.test(showBody), "方法体里播 level_up 音效");

console.log("— 四条升级路径都接同一入口 —");
const killBody = methodBody(battleSource, "static applyKillReward(");
check(killBody !== "" && /playLevelUpShow\(\)/.test(killBody), "击杀奖励（applyKillReward）走 playLevelUpShow");
const partyBody = methodBody(battleSource, "static applyPartyExpGain(");
check(partyBody !== "" && /playLevelUpShow\(\)/.test(partyBody), "队友分账（applyPartyExpGain）走 playLevelUpShow");
const scrollBody = methodBody(bagSource, "static async useLevelScroll(");
check(scrollBody !== "" && /playLevelUpShow\(\)/.test(scrollBody), "升级卷轴单条（useLevelScroll）走 playLevelUpShow（#1567 补上）");
check(
  /if \(result\.toLevel > result\.fromLevel\) playLevelUpShow\(\)/.test(scrollBody),
  "卷轴判据是服务端 DTO 的 toLevel > fromLevel（不比本地等级）",
);
const batchBody = methodBody(bagSource, "static async useGoodsBatch(");
check(batchBody !== "" && /playLevelUpShow\(\)/.test(batchBody), "自动使用批量（useGoodsBatch）走 playLevelUpShow（#1567 补上）");
check(
  /if \(result\.levelsGained > 0\) playLevelUpShow\(\)/.test(batchBody),
  "批量判据是服务端 DTO 的 levelsGained > 0，且只演一次（多级不叠特效）",
);

console.log("— 不再各自拼节点（防抄第三份）—");
const files = fs.readdirSync(storageDir).filter((f) => f.endsWith(".ts"));
const effectBuilders = files.filter((f) =>
  // 注释里提到 `createUpgradeEffect()` 不算（带反引号）；只认真正的调用 `GameUiHelper.createUpgradeEffect(`
  /GameUiHelper\.createUpgradeEffect\(/.test(fs.readFileSync(path.join(storageDir, f), "utf8")),
);
check(
  effectBuilders.length === 1 && effectBuilders[0] === "level-up-show.ts",
  "storage/ 里只有 level-up-show.ts 直接建升级特效",
  effectBuilders.join(", ") || "（无）",
);
const layerCallers = files.filter((f) =>
  /LayerManager\.addToUILayer\(/.test(fs.readFileSync(path.join(storageDir, f), "utf8")),
);
check(
  layerCallers.length === 1 && layerCallers[0] === "level-up-show.ts",
  "storage/ 里只有 level-up-show.ts 往 UI 层挂节点（新增路径只许调入口）",
  layerCallers.join(", ") || "（无）",
);

console.log("");
if (failures.length === 0) {
  console.log(`PASS：升级演出接线（共 ${passed} 条断言）`);
  process.exit(0);
}
console.log(`FAIL：${failures.length} 条断言未通过（通过 ${passed} 条）`);
process.exit(1);
