#!/usr/bin/env node
/**
 * 「技能释放音效」的客户端守点（#1767）
 *
 * 这一项的特点是**配错了不报错、只是不响 / 响错**（音效本来就是表现层，失败静默），
 * 所以只能靠静态守点钉住几条接线：
 *
 * 1. **播放通道只有一条**：技能的路径不走音效配置（`audioConfigOf`），走 `SoundManager.playFile` ——
 *    混进去会变成「服务端没下发这个 key → 永远不响」，而且日志里只会说「没有这个 key」。
 * 2. **角色技能响在释放流程里**：`SkillManager.tryCast` 在 `config.onClick` 之后播
 *    `config.castAudio` —— 放在前面会响「点了但被拒」的那一发（冷却 / 蓝量 / 没目标）。
 * 3. **普攻不再有写死的声音**：`skills/warrior.ts` 是全职业共用的三种释放实现，
 *    原 `warrior_attack` 分支必须彻底消失（改了 id / 职业就静默失效的那类代码）。
 * 4. **怪物技能优先读自己的音**：`MonsterManager.playServerCast` 配了 `castAudio` 就播它，
 *    没配才回落通用 `monster_attack`（两条只响一条，不能叠）。
 * 5. **快照映射不能漏**：`toSkillData` 少一行，管理端配得再对客户端也是空串。
 *
 * 用法：node client/tools/test-skill-cast-audio.cjs
 */
const fs = require("node:fs");
const path = require("node:path");

const CLIENT_ROOT = path.resolve(__dirname, "..");
const read = (rel) => fs.readFileSync(path.join(CLIENT_ROOT, rel), "utf8");

let failures = 0;
const check = (name, ok, detail) => {
  if (ok) return;
  failures += 1;
  console.log(`  [!!] ${name}${detail ? "：" + detail : ""}`);
};
const finish = (passMessage) => {
  if (failures > 0) {
    console.log(`${passMessage} —— ${failures} 项未过`);
    process.exit(1);
  }
  console.log(passMessage);
};

/** 去掉注释再断言：注释里会提到被替代的写法（「以前这里写死 warrior_attack」本身就带关键字） */
const stripComments = (src) => src.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");

/** 按大括号配对切出方法体 */
function methodBody(src, signature) {
  const start = src.indexOf(signature);
  if (start < 0) return "";
  const open = src.indexOf("{", start + signature.length - 1);
  if (open < 0) return "";
  let depth = 0;
  for (let i = open; i < src.length; i += 1) {
    if (src[i] === "{") depth += 1;
    else if (src[i] === "}") {
      depth -= 1;
      if (depth === 0) return src.slice(start, i + 1);
    }
  }
  return "";
}

function main() {
  const sound = stripComments(read("assets/ui/core/SoundManager.ts"));
  const skillManager = stripComments(read("assets/ui/core/SkillManager.ts"));
  const warrior = stripComments(read("assets/skills/warrior.ts"));
  const monster = stripComments(read("assets/ui/core/MonsterManager.ts"));
  const gameConfig = stripComments(read("assets/configs/game-config.ts"));
  const skillTypes = stripComments(read("assets/types/skill.ts"));

  //#region 零、模块加载安全：快捷键回调只能惰性注册（#1917）
  // SkillManager → StorageManager → configs/skill → skills/warrior → AutoBattle → SkillManager
  // 是真循环；顶层执行 StorageManager.setShortcutReleaseHandler 时环上模块可能尚未求值完，
  // 一行 TypeError 炸掉整个 chunk → 编辑器/预览全部脚本类 missing。
  check(
    "快捷键释放回调不在模块顶层注册（环加载期 StorageManager 可能是 undefined）",
    !/^StorageManager\.setShortcutReleaseHandler/m.test(skillManager),
  );
  check("回调走 ensureShortcutHandlerRegistered 惰性注册", /function ensureShortcutHandlerRegistered\(\)/.test(skillManager));
  check(
    "release 入口先确保注册（消费点在运行时点击，首次 release 前必须已就位）",
    /static release\(skillId: SkillId\): boolean \{\s*ensureShortcutHandlerRegistered\(\);/.test(skillManager),
  );
  //#endregion

  //#region 一、播放通道：按路径播，不经过音效配置
  const playFile = methodBody(sound, "static async playFile(");
  check("SoundManager.playFile 存在（技能释放音效的唯一通道）", !!playFile);
  check("空串直接返回（= 没配音效，不建节点、不加载）", /if \(!path\) return;/.test(playFile));
  check("初始化常驻节点（跨场景能响）", /this\.init\(\);/.test(playFile));
  check("按路径取 clip（clipOf 负责扩展名 → resources 路径与缓存）", /this\.clipOf\(path\)/.test(playFile));
  check("一次性播放（技能音不循环）", /this\.sfx\.playOneShot\(clip,/.test(playFile));
  check(
    "不读 audioConfigOf（那是固定 key 的通道，技能路径混进去会永远不响）",
    !/audioConfigOf|audioConfigs/.test(playFile),
  );
  //#endregion

  //#region 二、角色技能：响在释放成功之后
  const tryCast = methodBody(skillManager, "static tryCast(");
  check("SkillManager.tryCast 存在（角色技能释放的唯一入口）", !!tryCast);
  check(
    "播的是技能行自己的路径（config.castAudio）",
    /if \(config\.castAudio\) void SoundManager\.playFile\(config\.castAudio\)/.test(tryCast),
  );
  check(
    "响在技能实现之后（冷却 / 蓝量 / 目标校验都过了才响）",
    tryCast.indexOf("config.onClick(castContext)") < tryCast.indexOf("SoundManager.playFile("),
    "提前播会把「点了但被拒」演成成功",
  );
  check("SkillManager 顶部 import 了 SoundManager", /import SoundManager from "\.\/SoundManager";/.test(skillManager));
  //#endregion

  //#region 三、普攻：写死的声音必须彻底消失
  check(
    "warrior.ts 不再引用 warrior_attack（普攻音改由技能行配）",
    !/warrior_attack/.test(warrior),
  );
  check("warrior.ts 不再 import SoundManager（释放实现不自己播音）", !/SoundManager/.test(warrior));
  check("warrior.ts 不再按职业判断「要不要响」", !/OECCUPATION\.ZHAN/.test(warrior));
  //#endregion

  //#region 四、怪物技能：优先自己的音，未配才回落通用音
  const playServerCast = methodBody(monster, "private static playServerCast(");
  check("MonsterManager.playServerCast 存在（怪物施法的唯一演出入口）", !!playServerCast);
  check(
    "配了 castAudio 就播它",
    /if \(config\.castAudio\) void SoundManager\.playFile\(config\.castAudio\);/.test(playServerCast),
  );
  check(
    "没配才回落 monster_attack（同一处 else，两条只响一条）",
    /else void SoundManager\.play\("monster_attack"/.test(playServerCast),
  );
  //#endregion

  //#region 五、快照映射
  const seedType = read("assets/configs/game-config.ts");
  check("SkillSeedLike 收 castAudio（快照段的形状）", /castAudio\?: string;/.test(stripComments(seedType)));
  check(
    "toSkillData 把 castAudio 落进玩法表（缺一行 = 管理端配了客户端也不响）",
    /castAudio: String\(row\.castAudio \?\? ""\)\.trim\(\)/.test(gameConfig),
  );
  check("SkillConfig 有 castAudio（释放流程读它）", /castAudio\?: string;/.test(skillTypes));
  //#endregion

  finish("技能释放音效接线检查通过");
}

main();
