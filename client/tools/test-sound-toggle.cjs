#!/usr/bin/env node
/**
 * 全局声音开关的守点单测（#1953）
 *
 * 现场：小地图 rail 第五颗「声音」按钮在设计稿里就是摆设（config/sound 都没接线），
 * 登录页另有一个只管登录曲的局部 `muted` —— 两处各管各的，关了登录曲进游戏照样全响。
 *
 * 本测试锁的是**形状**（不锁文案值、不锁配色）：
 * 1. `SoundManager` 只有一条真相 `isEnabled/setEnabled/toggleEnabled`，落本机存储；
 * 2. 四条播放入口（play / playFile / playMove / startLoop）**各自**在最前面判闸门；
 * 3. 关的那一刻停掉正在响的循环音（stopMusic + stopLoop），不是只拦新播；
 * 4. 小地图按钮与登录页开关都读写这条真相，不再有第二份状态；
 * 5. 反证：把任一闸门 / 停播 / 接线拿掉，必须被拦。
 */
const fs = require("fs");
const path = require("path");

const PROJECT_ROOT = path.resolve(__dirname, "..");
const read = (rel) => fs.readFileSync(path.join(PROJECT_ROOT, rel), "utf8");

let failures = 0;
const check = (name, ok, detail) => {
  if (ok) return;
  failures += 1;
  console.log(`  [!!] ${name}${detail ? "：" + detail : ""}`);
};
const finish = (msg) => {
  if (failures > 0) {
    console.log(`${msg} —— ${failures} 项未过`);
    process.exit(1);
  }
  console.log(msg);
};

/** 取方法体：从签名后第一个 { 起按大括号配对（字符串 / 注释先抹掉） */
function bodyOf(src, signature) {
  const at = src.indexOf(signature);
  if (at < 0) return "";
  const open = src.indexOf("{", at + signature.length - 1);
  if (open < 0) return "";
  let depth = 0;
  for (let i = open; i < src.length; i += 1) {
    const ch = src[i];
    if (ch === "{") depth += 1;
    else if (ch === "}") {
      depth -= 1;
      if (depth === 0) return src.slice(open, i + 1);
    }
  }
  return "";
}

/** 抹掉注释与字符串字面量：注释里写了 `if (!this.isEnabled())` 不算过 */
function codeOnly(body) {
  return body
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/\/\/[^\n]*/g, "")
    .replace(/`[^`]*`/g, '""')
    .replace(/"[^"\n]*"/g, '""');
}

const GATE = "if (!this.isEnabled()) return;";

function main() {
  const sound = read("assets/ui/core/SoundManager.ts");
  const smallMap = read("assets/ui/components/hud/SmallMap.ts");
  const login = read("assets/ui/Login.ts");
  const texts = read("assets/configs/texts.ts");

  //#region SoundManager：唯一真相 + 持久化
  const isEnabled = bodyOf(sound, "static isEnabled()");
  const setEnabled = bodyOf(sound, "static setEnabled(enabled: boolean)");
  const toggleEnabled = bodyOf(sound, "static toggleEnabled()");
  check("SoundManager 有 isEnabled", !!isEnabled);
  check("SoundManager 有 setEnabled", !!setEnabled);
  check("SoundManager 有 toggleEnabled", !!toggleEnabled);

  const isCode = codeOnly(isEnabled);
  const setCode = codeOnly(setEnabled);
  const toggleCode = codeOnly(toggleEnabled);
  check("开关状态从本机存储读（懒加载）", /localStorage\.getItem\(/.test(isCode) && isCode.includes("this.enabledState === null"));
  check("状态写入本机存储", /localStorage\.setItem\(/.test(setCode));
  check("存储读写包在 try 里（隐私模式不炸）", /try\s*\{/.test(isCode) && /try\s*\{/.test(setCode));
  check("toggleEnabled 取反后走 setEnabled（不另写一份状态）", /this\.setEnabled\(/.test(toggleCode) && /!this\.isEnabled\(\)/.test(toggleCode));
  check("只认明确的关（\"0\"），坏数据按开", isEnabled.includes('raw !== "0"'));

  // 关的那一刻必须停掉正在响的循环音
  check("setEnabled(false) 分支停背景音", setCode.includes("if (!enabled)") && setCode.includes("this.stopMusic()"));
  check("setEnabled(false) 分支停移动循环", setCode.includes("this.stopLoop()"));
  //#endregion

  //#region 四条播放入口各自有闸门，且都在方法体最前面
  const entries = [
    ["play", "static async play(key: string, minGapMs: number = 0)"],
    ["playFile", "static async playFile(filePath: string, volume: number = 0.8)"],
    ["playMove", "static async playMove()"],
    ["startLoop", "static async startLoop(key: string)"],
  ];
  for (const [label, signature] of entries) {
    const body = bodyOf(sound, signature);
    const code = codeOnly(body);
    check(`${label} 有全局开关闸门`, !!body && code.includes(GATE), `body=${body.length}`);
    // 闸门必须是方法体的第一条可执行语句（反证：放到 await 之后 = 已经加载资源 / 排进队列才判，等于没拦）
    check(`${label} 闸门在最前面`, code.indexOf(GATE) >= 0 && code.indexOf(GATE) < 60, `at=${code.indexOf(GATE)}`);
  }
  // play 的闸门要在节流之前：否则关着时点几下，再开时头几下被 minGap 吞掉
  const playCode = codeOnly(bodyOf(sound, "static async play(key: string, minGapMs: number = 0)"));
  check("play 闸门早于节流时间戳", playCode.indexOf(GATE) < playCode.indexOf("minGapMs > 0"));
  //#endregion

  //#region 小地图声音按钮接线
  check("SmallMap import 了 SoundManager", /import SoundManager from "..\/..\/core\/SoundManager";/.test(smallMap));
  const createEntry = bodyOf(smallMap, "private createEntryButtons(anchor: Node, entryPrefab: Prefab)");
  const toggleSound = bodyOf(smallMap, "private toggleSound()");
  const refreshSound = bodyOf(smallMap, "private refreshSoundLabel()");
  check("rail 接线：sound 按钮绑到 toggleSound", /key === "sound"/.test(createEntry) && /bindPointerAction\(button, \(\) => this\.toggleSound\(\)/.test(createEntry));
  check("rail 接线：sound 按钮取文字节点并首次刷新", codeOnly(createEntry).includes("this.refreshSoundLabel()") && codeOnly(createEntry).includes("this.soundLabel ="));
  check("toggleSound 走全局 toggleEnabled（没有第二份状态）", codeOnly(toggleSound).includes("SoundManager.toggleEnabled()"));
  check("toggleSound 飘声音开关提示", /sound_on_tip/.test(toggleSound) && /sound_off_tip/.test(toggleSound));
  check("按钮文案按 isEnabled 切换（开=声音 / 关=静音）", codeOnly(refreshSound).includes("SoundManager.isEnabled()") && /map_entry_sound/.test(refreshSound) && /map_entry_sound_off/.test(refreshSound));
  //#endregion

  //#region 登录页：删掉局部 muted，两处共用同一真相
  check("登录页不再有局部 muted 状态", !/private muted\b/.test(login) && !/this\.muted\b/.test(login));
  const toggleMusic = bodyOf(login, "private toggleMusic(): void");
  const toggleMusicCode = codeOnly(toggleMusic);
  check("登录开关走全局 toggleEnabled", toggleMusicCode.includes("SoundManager.toggleEnabled()"));
  check("登录开关开时显式重播背景音（闸门不补播）", toggleMusic.includes('SoundManager.play("login_bgm")'));
  check("登录开关不再自己 stopMusic（全局 setEnabled 已停）", !toggleMusicCode.includes("stopMusic()"));
  check("登录页启动时按全局状态摆图标", /if \(!SoundManager\.isEnabled\(\)\)/.test(codeOnly(login)));
  //#endregion

  //#region 文案登记
  for (const key of ["map_entry_sound", "map_entry_sound_off", "sound_on_tip", "sound_off_tip"]) {
    check(`texts 有 ${key}`, new RegExp(`\\b${key}:`).test(texts));
  }
  //#endregion

  //#region 反证：拿掉任一闸门 / 停播 / 接线，必须被拦
  const cases = [
    ["play 闸门被删", sound.replace("static async play(key: string, minGapMs: number = 0): Promise<void> {\n    // 全局开关闸门（#1953）", "static async play(key: string, minGapMs: number = 0): Promise<void> {\n    // removed"), sound],
    ["四处闸门全删", sound.split(GATE).join(""), sound],
    ["关时不拆循环音", sound.replace("this.stopMusic();\n      this.stopLoop();", ""), sound],
    ["小地图不接声音按钮", smallMap.replace(/if \(key === "sound"\) \{[\s\S]*?\n      \}/, ""), smallMap],
    ["登录页恢复局部 muted", login.replace("const enabled = SoundManager.toggleEnabled();", "this.muted = true; const enabled = false;"), login],
  ];
  for (const [name, bad, good] of cases) {
    const probe = (src) => {
      if (src === sound) {
        const entriesOk = entries.every(([, sig]) => {
          const c = codeOnly(bodyOf(src, sig));
          return c.indexOf(GATE) >= 0 && c.indexOf(GATE) < 60;
        });
        const setC = codeOnly(bodyOf(src, "static setEnabled(enabled: boolean)"));
        return entriesOk && setC.includes("this.stopMusic()") && setC.includes("this.stopLoop()");
      }
      if (src === smallMap) {
        const c = bodyOf(src, "private createEntryButtons(anchor: Node, entryPrefab: Prefab)");
        return /key === "sound"/.test(c) && /bindPointerAction\(button, \(\) => this\.toggleSound\(\)/.test(c);
      }
      const c = codeOnly(bodyOf(src, "private toggleMusic(): void"));
      return c.includes("SoundManager.toggleEnabled()") && !/this\.muted\b/.test(src);
    };
    check(`反证：${name} 必须被拦`, probe(bad) === false && probe(good) === true);
  }
  //#endregion

  finish("声音开关守点全部通过");
}

main();
