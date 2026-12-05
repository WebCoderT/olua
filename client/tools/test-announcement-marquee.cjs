#!/usr/bin/env node
/**
 * 公告跑马灯守点单测（#1955）
 *
 * 现场：管理端公告只有「公告板」与「公告提醒弹窗」两个入口，运营想「点一次，全服滚一遍」
 * 没有通道。#1955 加了顶部满宽跑马灯：服务端 `announcement_playbacks` 指令表 + realtime
 * 轮询广播，客户端收到一帧滚一遍、滚完隐藏。
 *
 * 本测试锁的是**形状**（不锁文案值、不锁配色）：
 * 1. 纯函数现算（真跑编译后的 `planAnnouncementMarquee` / `marqueeTextWidth`）：起点/终点
 *    对称、时长 = 距离/速度、宽度非法返回 null（组件丢弃该帧，不摆空跑马灯）；
 * 2. **客户端零存储**：组件不写 localStorage / 存档 / 已读记录，seq 判重是纯内存；
 * 3. prefab 契约三处对齐：configs 节点路径 ↔ prefab 节点名 ↔ 组件取用；静态件全烘
 *    prefab（底板/标签是实例、视口有 Mask、内联手画为 0）；
 * 4. 帧链路四处接线：RealtimeClient 分支 → CombatChannel sink + 形状校验 → Game 组合根
 *    接线与 onDestroy 清理 → 组件 play（滚完隐藏）；
 * 5. 场景与登记：Game.scene 注入第 6 件 HUD 实例、catalog / composition 基线 / DYNAMIC_CONTENT；
 * 6. 服务端与管理端的形状反证：帧协议 seq+text、dedupe_key 三前缀、realtime 游标起跳、
 *    管理端播放按钮与三档定时。
 */
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");

const PROJECT_ROOT = path.resolve(__dirname, "..");
const REPO_ROOT = path.resolve(PROJECT_ROOT, "..");
const read = (rel) => fs.readFileSync(path.join(PROJECT_ROOT, rel), "utf8");
const readRepo = (rel) => fs.readFileSync(path.join(REPO_ROOT, rel), "utf8");

//#region 编译 configs（cc 垫片；announcement.ts 依赖 texts.ts，两者都是纯数据层）

const CC_SHIM = `class Vec2 { constructor(x = 0, y = 0) { this.x = x; this.y = y; } }
class Vec3 { constructor(x = 0, y = 0, z = 0) { this.x = x; this.y = y; this.z = z; } }
class Size { constructor(width = 0, height = 0) { this.width = width; this.height = height; } }
class Color { constructor(r = 255, g = 255, b = 255, a = 255) { this.r = r; this.g = g; this.b = b; this.a = a; } }
Color.WHITE = new Color(255, 255, 255, 255);
Color.BLACK = new Color(0, 0, 0, 255);
module.exports = { Vec2, Vec3, Size, Color };
`;

function findTsc() {
  const candidates = [process.env.TSC, path.join(PROJECT_ROOT, "node_modules/typescript/bin/tsc")];
  for (const creatorRoot of ["/Applications/Cocos/Creator", "/Applications/CocosCreator"]) {
    if (!fs.existsSync(creatorRoot)) continue;
    for (const version of fs.readdirSync(creatorRoot)) {
      const base = path.join(
        creatorRoot,
        version,
        "CocosCreator.app/Contents/Resources/app.asar.unpacked/node_modules/typescript/bin",
      );
      candidates.push(path.join(base, "tsc"), path.join(base, "tsc.js"));
    }
  }
  return candidates.find((candidate) => candidate && fs.existsSync(candidate)) ?? null;
}

function compileConfigs() {
  const tscPath = findTsc();
  if (!tscPath) throw new Error("找不到 tsc：装 typescript 或用环境变量 TSC=/path/to/tsc 指定");
  const sandbox = path.join(os.tmpdir(), "olua-announcement-marquee-client");
  const outDir = path.join(sandbox, "out");
  fs.rmSync(sandbox, { recursive: true, force: true });
  fs.mkdirSync(path.join(sandbox, "node_modules/cc"), { recursive: true });
  fs.writeFileSync(path.join(sandbox, "node_modules/cc/index.js"), CC_SHIM);
  fs.writeFileSync(path.join(sandbox, "node_modules/cc/package.json"), JSON.stringify({ name: "cc", main: "index.js" }));
  const configPath = path.join(sandbox, "tsconfig.json");
  fs.writeFileSync(
    configPath,
    JSON.stringify({
      compilerOptions: {
        target: "ES2019",
        module: "CommonJS",
        moduleResolution: "node",
        strict: false,
        skipLibCheck: true,
        esModuleInterop: true,
        experimentalDecorators: true,
        noEmitOnError: false,
        rootDir: path.join(PROJECT_ROOT, "assets"),
        outDir,
        baseUrl: PROJECT_ROOT,
        paths: { cc: [path.join(PROJECT_ROOT, "temp/declarations/cc.d.ts")] },
        types: [],
      },
      files: [path.join(PROJECT_ROOT, "assets/configs/announcement.ts")],
    }),
  );
  const result = spawnSync(process.execPath, [tscPath, "-p", configPath], { encoding: "utf8" });
  if (result.status !== 0) {
    throw new Error(`configs 编译失败（tsc 退出码 ${result.status}）\n${result.stdout || ""}${result.stderr || ""}`);
  }
  return outDir;
}

//#endregion

let failed = 0;
function check(ok, label, detail = "") {
  if (ok) console.log(`  [OK] ${label}${detail ? " —— " + detail : ""}`);
  else {
    failed++;
    console.log(`  [!!] ${label}${detail ? " —— " + detail : ""}`);
  }
}
function checkEqual(actual, expected, label) {
  check(actual === expected, label, `期望 ${JSON.stringify(expected)}，实际 ${JSON.stringify(actual)}`);
}

try {
  console.log("— 一、滚动计划纯函数（真跑编译后的实现）—");
  const configs = require(path.join(compileConfigs(), "configs/announcement.js"));
  const plan = configs.planAnnouncementMarquee(1920, 600);
  check(plan !== null, "合法宽度算出计划");
  // 起点 = 右缘外：1920/2 + 600/2 + edgeGap；终点 = 其相反数（从左缘外退场，对称）
  const edge = 1920 / 2 + 600 / 2 + configs.announcementMarquee.edgeGap;
  checkEqual(plan.startX, edge, "起点 = 视口半宽 + 文字半宽 + 留白（右缘外）");
  checkEqual(plan.endX, -edge, "终点 = 起点相反数（左缘外，对称滚出）");
  checkEqual(plan.durationSec, (2 * edge) / configs.announcementMarquee.speedPxPerSec, "时长 = 总距离 / 速度");
  check(configs.planAnnouncementMarquee(0, 600) === null, "视口宽非法 → null（组件丢弃该帧）");
  check(configs.planAnnouncementMarquee(1920, 0) === null, "文字宽非法 → null");
  check(configs.planAnnouncementMarquee(1920, 600, 0) === null, "速度非法 → null");
  const w1 = configs.marqueeTextWidth("测试公告", 18);
  const w2 = configs.marqueeTextWidth("test", 18);
  check(w1 > 4 * 18 && w1 < 6 * 18, "中文按整字宽估算", `got ${w1}`);
  check(w2 > 0 && w2 < w1, "ASCII 按半宽估算（同字数更短）", `got ${w2}`);
  check(configs.marqueeTextWidth("", 18) >= 18, "空串至少给一个字宽（不为 0，保证能算出计划）");

  console.log("— 二、客户端零存储（组件源码反证）—");
  const component = read("assets/ui/components/hud/AnnouncementMarquee.ts");
  // 剥掉注释再查：注释里写「不写 localStorage」不该把自己判成违规（#1188 同款口径）
  const componentCode = component
    .split("\n")
    .map((line) => (line.trim().startsWith("//") || line.trim().startsWith("*") ? "" : line))
    .join("\n");
  for (const banned of [
    "localStorage", "sys.localStorage", "setItem", "StorageManager",
    "AnnouncementReadStore", "writeFile", "saveToStorage", "userData",
  ]) {
    check(!componentCode.includes(banned), `组件不碰 ${banned}（客户端不存储任何信息）`);
  }
  check(/seq <= this\.lastSeq/.test(component), "seq 乱序/重复帧被内存判重丢弃（不落盘）");
  check(/this\.active = false/.test(component), "滚完整条隐藏（滚一遍就停）");
  check(/label\.string = ""/.test(component), "滚完清掉内存里的文字引用");
  check(/dispose\(\)/.test(component), "有 dispose（离场停 tween）");

  console.log("— 三、prefab 契约三处对齐 —");
  const contract = read("assets/configs/hud.ts");
  const contractNodes = contract.slice(contract.indexOf("announcementMarqueePrefab"), contract.indexOf("};", contract.indexOf("announcementMarqueePrefab")));
  check(/viewport: "MarqueeViewport"/.test(contractNodes), "configs 契约：视口路径");
  check(/text: "MarqueeViewport\/MarqueeText"/.test(contractNodes), "configs 契约：文字路径（视口下逐段匹配）");
  const prefabObjs = JSON.parse(read("assets/ui/prefabs/hud/AnnouncementMarquee.prefab"));
  const nodes = prefabObjs.filter((o) => o && o.__type__ === "cc.Node");
  // 编辑器保存会清掉实例 stub 的 `_name`（真名只剩 override，#1945 已知形态）——
  // 读名字要带 override 回退，生成器形态与编辑器形态都要能红能绿
  const overrideName = (n) => {
    if (!n?._prefab) return null;
    const info = prefabObjs[n._prefab.__id__];
    const inst = info?.instance ? prefabObjs[info.instance.__id__] : null;
    for (const ref of inst?.propertyOverrides ?? []) {
      const item = prefabObjs[ref.__id__];
      if (item?.propertyPath?.join(".") === "_name") return item.value;
    }
    return null;
  };
  const nameOf = (n) => n._name || overrideName(n) || "";
  const names = nodes.map(nameOf);
  for (const name of ["AnnouncementMarquee", "MarqueePlate", "MarqueeTag", "MarqueeViewport", "MarqueeText"]) {
    check(names.includes(name), `prefab 有静态件 ${name}`);
  }
  const viewport = nodes.find((n) => nameOf(n) === "MarqueeViewport");
  const viewportComps = (viewport?._components ?? []).map((r) => prefabObjs[r.__id__]?.__type__);
  check(viewportComps.includes("cc.Mask"), "视口带 cc.Mask（文字出界即裁）");
  const isInstance = (name) => {
    const n = nodes.find((x) => nameOf(x) === name);
    if (!n || !n._prefab) return false;
    return Boolean(prefabObjs[n._prefab.__id__]?.instance);
  };
  for (const name of ["MarqueePlate", "MarqueeTag", "MarqueeText"]) {
    check(isInstance(name), `${name} 是 prefab 实例（底板/标签/文字不手拼，#1810）`);
  }
  const root = nodes.find((n) => nameOf(n) === "AnnouncementMarquee" && n._parent === null);
  const rootUi = (root?._components ?? []).map((r) => prefabObjs[r.__id__]).find((c) => c?.__type__ === "cc.UITransform");
  checkEqual(rootUi?._contentSize?.width, 1920, "根满宽 1920");
  checkEqual(rootUi?._anchorPoint?.x, 0.5, "根锚点横中");
  checkEqual(rootUi?._anchorPoint?.y, 1, "根锚点顶对齐（贴屏幕上沿）");
  // 内联手画为 0（底板/标签/文字全是实例；Mask 不算渲染组件 —— 编辑器保存还会给 Mask
  // 自动补挂 cc.Graphics 作遮罩载体，同 #1958 摘要口径：载体不算手拼的第二份 UI）
  const RENDER = new Set(["cc.Sprite", "cc.Label", "cc.RichText", "cc.Graphics", "cc.Button", "cc.EditBox", "cc.ProgressBar", "cc.Toggle", "cc.UIOpacity"]);
  const mounted = new Set();
  for (const o of prefabObjs) {
    if (o && o.__type__ === "cc.PrefabInstance") for (const info of o.mountedChildren ?? []) for (const ref of (prefabObjs[info?.__id__]?.nodes ?? [])) mounted.add(ref?.__id__);
  }
  const inline = prefabObjs.filter((o, id) => {
    if (!o || o.__type__ !== "cc.Node" || o._parent === null || id === 0) return false;
    if (o._prefab && prefabObjs[o._prefab.__id__]?.instance) return false;
    if (mounted.has(id)) return false;
    const comps = (o._components ?? []).map((r) => prefabObjs[r.__id__]?.__type__).filter(Boolean);
    const painted = comps.filter((t) => RENDER.has(t));
    // Mask 节点上的 Graphics 是引擎自动补的遮罩载体，不算内联手画
    if (comps.includes("cc.Mask")) return painted.some((t) => t !== "cc.Graphics");
    return painted.length > 0;
  });
  checkEqual(inline.length, 0, "prefab 零内联手画节点");

  console.log("— 四、帧链路四处接线 —");
  const client = read("assets/ui/utils/net/RealtimeClient.ts");
  check(/frame\.type === "announcementMarquee"/.test(client), "RealtimeClient 有 announcementMarquee 分支");
  check(/dispatchAnnouncementMarquee\(frame\.data\)/.test(client), "分支交给 CombatChannel 派发");
  const channel = read("assets/ui/utils/net/CombatChannel.ts");
  check(/export interface AnnouncementMarqueeFrame \{[\s\S]*?seq: number;[\s\S]*?text: string;\s*\}/.test(channel),
    "CombatChannel 声明 AnnouncementMarqueeFrame（seq + text）");
  check(/static onAnnouncementMarquee: \(\(data: AnnouncementMarqueeFrame\) => void\) \| null = null/.test(channel),
    "CombatChannel 有 onAnnouncementMarquee sink");
  const dispatch = channel.slice(channel.indexOf("static dispatchAnnouncementMarquee"), channel.indexOf("/**\n   * 换图意图"));
  check(/typeof frame\.seq !== "number"/.test(dispatch), "dispatch 形状校验：seq 必须是数字");
  check(/typeof frame\.text !== "string" \|\| !frame\.text/.test(dispatch), "dispatch 形状校验：text 必须非空串");
  check(/if \(!this\.onAnnouncementMarquee\) return;/.test(dispatch), "未接线时静默丢弃（新增帧，旧构建属正常）");
  const game = read("assets/ui/Game.ts");
  check(/CombatChannel\.onAnnouncementMarquee = \(frame\) => this\.announcementMarquee\?\.play\(frame\.seq, frame\.text\)/.test(game),
    "组合根接线：帧 → play(seq, text)");
  check(/CombatChannel\.onAnnouncementMarquee = null;/.test(game), "onDestroy 摘 sink");
  check(/new AnnouncementMarquee\(this\.announcementMarqueeNode!\)/.test(game), "构造跑马灯（收养场景实例）");
  check(/LayerManager\.addToUILayer\(this\.announcementMarquee\)/.test(game), "挂进 UI 层");
  check(/this\.announcementMarquee\?\.dispose\(\)/.test(game), "onDispose 清 tween");

  console.log("— 五、场景与登记 —");
  const scene = JSON.parse(read("assets/scenes/Game.scene"));
  const sceneNodes = scene.filter((o) => o && o.__type__ === "cc.Node").map((o) => o._name);
  check(sceneNodes.includes("announcement_marquee"), "Game.scene 有 announcement_marquee 实例");
  const { scriptType } = require("./lib/prefab-builder.cjs");
  const gameComp = scene.find((o) => o && o.__type__ === scriptType("ui/Game.ts.meta"));
  const marqueeStub = scene.find((o) => o && o.__type__ === "cc.Node" && o._name === "announcement_marquee");
  check(!!gameComp && !!marqueeStub && gameComp.announcementMarqueeNode?.__id__ === scene.indexOf(marqueeStub),
    "Game 组件 announcementMarqueeNode 指向场景实例");
  const sceneGen = readRepo("client/tools/gen-game-scene.cjs");
  check(/name: "announcement_marquee", rel: "ui\/prefabs\/hud\/AnnouncementMarquee\.prefab", field: "announcementMarqueeNode"/.test(sceneGen),
    "gen-game-scene.cjs 登记第 6 件 HUD");
  const catalog = readRepo("client/tools/lib/prefab-catalog.cjs");
  check(/AnnouncementMarquee: "hud"/.test(catalog), "prefab catalog 登记在 hud 域");
  const baseline = JSON.parse(readRepo("client/tools/lib/prefab-composition-baseline.json"));
  checkEqual(baseline["hud/AnnouncementMarquee.prefab"], 0, "composition 基线登记（内联手画 0）");
  const auditOnly = readRepo("tools/audit-ui-prefab-only.cjs");
  check(auditOnly.includes("client/assets/ui/components/hud/AnnouncementMarquee.ts"),
    "prefab-only 审计把组件登记为 DYNAMIC_CONTENT（滚动动画是动态内容）");

  console.log("— 六、服务端与管理端形状反证 —");
  const protocol = readRepo("server/src/modules/realtime/realtime.protocol.ts");
  check(/type: "announcementMarquee";[\s\S]*?seq: number;[\s\S]*?text: string;/.test(protocol),
    "服务端帧协议：seq + text");
  check(/RealtimeAnnouncementMarqueeMessage/.test(protocol.split("export type RealtimeServerMessage")[1] ?? ""),
    "帧类型已并入 RealtimeServerMessage 联合");
  const playbackRepo = readRepo("server/src/database/repositories/announcement-playback.repository.ts");
  check(/INSERT OR IGNORE/.test(playbackRepo), "指令表幂等写入（dedupe_key 唯一索引兜底）");
  check(/maxSeq\(\)/.test(playbackRepo) && /afterSeq\(/.test(playbackRepo), "游标三件套：maxSeq / afterSeq");
  const playbackService = readRepo("server/src/modules/announcement/announcement-playback.service.ts");
  for (const prefix of ["manual:", "once:", "daily:"]) {
    check(playbackService.includes(`\`${prefix}`), `dedupe_key 前缀 ${prefix}`);
  }
  check(/marqueeTextOf/.test(playbackService), "服务端拼「标题：正文全文」（客户端零拼装）");
  const realtime = readRepo("server/src/modules/realtime/realtime.service.ts");
  check(/announcementPlaybacks\.maxSeq\(\)/.test(realtime), "realtime 启动游标从 maxSeq 起跳（跳过历史）");
  check(/type: "announcementMarquee"/.test(realtime), "realtime 真广播跑马灯帧");
  const page = readRepo("admin/src/pages/AnnouncementsPage.tsx");
  check(/announcementsApi\.play\(/.test(page), "管理端列表有播放按钮（点一次滚一次）");
  check(/ANNOUNCEMENT_PLAY_MODE/.test(readRepo("admin/src/components/AnnouncementDialog.tsx")),
    "管理端表单有三档定时配置");

  if (failed === 0) console.log("\nPASS：公告跑马灯（纯函数 / 零存储 / prefab 契约 / 帧链路 / 场景登记 / 三端形状反证）全部通过。");
  else {
    console.log(`\n失败 ${failed} 条`);
    process.exitCode = 1;
  }
} catch (error) {
  console.error(error);
  process.exitCode = 1;
}
