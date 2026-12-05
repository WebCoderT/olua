#!/usr/bin/env node
/**
 * 公告跑马灯播放链路 e2e（server/test/e2e-announcement-playback.cjs，issue #1955）
 *
 * 盯的不变量：
 *
 * 一、**点一次滚一次**：`POST /admin/announcements/:id/play` 每次写一条新指令、
 *    返回单调递增的 seq；连点两次 = 两条指令（手动 dedupe 是 `manual:<uuid>`，永不撞）。
 * 二、**文本由服务端拼好**（客户端零拼装）：`marqueeTextOf` 产出「标题：正文全文」，
 *    正文换行压成空格；只有标题 / 只有正文时不再补分隔符。
 * 三、**定时到点只写一次**：单次（`once`）时间点一过写一条（dedupe `once:<id>:<playAt>`），
 *    每日（`daily`）时刻当天已过写一条（dedupe `daily:<id>:<YYYY-MM-DD>`）；重复 tick
 *    靠唯一索引挡掉 —— 同一 dedupe 前缀的指令**行数恒为 1**，不会反复滚。
 * 四、**配置校验**：`once` 缺 `playAt` / `daily` 不是合法 `HH:MM` 都被拒（400）。
 * 五、**文档契约**：播放接口进 openapi，返回形状是 `{ seq }`。
 *
 * 口径（见 workbuddy memory「只校验代码，不校验数据」）：
 * - 定时幂等断言数**行**（按 dedupe 前缀查库），不数 seq —— `announcement_playbacks.seq`
 *   是 AUTOINCREMENT，`INSERT OR IGNORE` 撞唯一索引被忽略时**照样消耗序号**（行数不涨、
 *   seq 前进，SQLite 文档化行为），seq 的空洞是正常现象，不是重复播放；
 * - 手动播放段的 seq 断言成立的前提是「该阶段表里还没有定时配置，全是真实写入」，所以能钉
 *   「恰好 +1」；一旦有定时配置在场，seq 只能用于「至少 +N」这类方向性断言；
 * - 「确实写入」用 `waitFor` 轮询验证发生，不赌固定等待；每日时刻用 `00:00`（当天必已过），
 *   单次用「一分钟前」；校验拒绝钉 HTTP 400，不钉文案。
 */
const { spawn } = require("child_process");
const net = require("net");
const os = require("os");
const path = require("path");

const SERVER_DIR = path.join(__dirname, "..");
const ENTRY = path.join(SERVER_DIR, "dist", "main.js");

/** 管理端请求所在的区（与其它套件同款） */
const ADMIN_ZONE = 1;
/** 调度器巡检间隔（毫秒）：e2e 里调短，让「到点写入」在一秒内发生 */
const POLL_MS = 400;
/** 等待窗口：覆盖 3 个巡检周期，容忍一次抖动 */
const WAIT_MS = POLL_MS * 3 + 300;

//#region 断言小工具

const failures = [];
let passed = 0;
let failed = 0;

function check(ok, label, detail = "") {
  if (ok) {
    passed += 1;
    console.log(`  [OK] ${label}${detail ? " —— " + detail : ""}`);
  } else {
    failed += 1;
    failures.push(label);
    console.log(`  [!!] ${label}${detail ? " —— " + detail : ""}`);
  }
}

function checkEqual(actual, expected, label) {
  return check(actual === expected, `${label}（期望 ${JSON.stringify(expected)}，实际 ${JSON.stringify(actual)}）`);
}

function group(label) {
  console.log(`\n▶ ${label}`);
}

//#endregion

function freePort() {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.unref();
    server.on("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const { port } = server.address();
      server.close(() => resolve(port));
    });
  });
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * 只读打开库，数某个 dedupe 前缀的指令行数（幂等不变量落在行数上，不落在 seq 上）。
 *
 * 服务进程可能恰好在写库，读瞬间撞上写锁会 SQLITE_BUSY —— 重试几次即过（写入都是单条极快）。
 */
function countByDedupePrefix(dbPath, prefix) {
  const { DatabaseSync } = require("node:sqlite");
  let lastError;
  for (let attempt = 0; attempt < 5; attempt += 1) {
    try {
      const db = new DatabaseSync(dbPath, { readOnly: true });
      try {
        const row = db.prepare(
          "SELECT COUNT(1) AS total FROM announcement_playbacks WHERE dedupe_key LIKE ?",
        ).get(`${prefix}%`);
        return Number(row && row.total);
      } finally {
        db.close();
      }
    } catch (error) {
      lastError = error;
    }
  }
  throw lastError;
}

/** 轮询直到条件为真，超时返回最后值（「确实发生」类断言用它，不赌固定等待） */
async function waitFor(fn, timeoutMs = WAIT_MS) {
  const deadline = Date.now() + timeoutMs;
  let value = fn();
  while (!value && Date.now() < deadline) {
    await sleep(100);
    value = fn();
  }
  return value;
}

async function startServer(dbPath) {
  const port = await freePort();
  const baseUrl = `http://127.0.0.1:${port}`;
  const child = spawn(process.execPath, ["--disable-warning=ExperimentalWarning", ENTRY], {
    cwd: SERVER_DIR,
    env: {
      ...process.env,
      NODE_ENV: "test",
      PORT: String(port),
      API_PREFIX: "api",
      DB_PATH: dbPath,
      JWT_SECRET: "e2e-announcement-playback-secret",
      JWT_EXPIRES_IN: "1h",
      LOG_REQUESTS: "false",
      ADMIN_REGISTER_CODE: "announcement-playback-code",
      ANNOUNCEMENT_PLAY_POLL_MS: String(POLL_MS),
    },
    stdio: ["ignore", "pipe", "pipe"],
  });
  const chunks = [];
  child.stdout.on("data", (chunk) => chunks.push(String(chunk)));
  child.stderr.on("data", (chunk) => chunks.push(String(chunk)));

  const deadline = Date.now() + 30_000;
  while (Date.now() < deadline) {
    if (child.exitCode !== null) throw new Error(`服务进程提前退出（code=${child.exitCode}）\n${chunks.join("")}`);
    try {
      const response = await fetch(`${baseUrl}/api/health`);
      if (response.ok) return { baseUrl, port, child, logs: () => chunks.join("") };
    } catch {
      /* 还没起来 */
    }
    await sleep(100);
  }
  throw new Error("等待服务启动超时");
}

/** 发一个请求，返回 `{ status, body }` */
async function http(baseUrl, method, route, options = {}) {
  const headers = { "Content-Type": "application/json" };
  if (options.token) headers.Authorization = `Bearer ${options.token}`;
  if (options.zoneId !== undefined) headers["X-Zone-Id"] = String(options.zoneId);
  const response = await fetch(`${baseUrl}/api/${route}`, {
    method,
    headers,
    body: options.body === undefined ? undefined : JSON.stringify(options.body),
  });
  let body = null;
  try {
    body = await response.json();
  } catch {
    body = null;
  }
  return { status: response.status, body };
}

/** 只要信封（多数断言看 data / code，不看状态码） */
async function api(baseUrl, method, route, options = {}) {
  return (await http(baseUrl, method, route, options)).body;
}

/** 手动播放一次，返回指令序号（失败返回 null） */
async function play(baseUrl, token, id) {
  const envelope = await api(baseUrl, "POST", `admin/announcements/${id}/play`, {
    token,
    zoneId: ADMIN_ZONE,
    body: {},
  });
  return envelope && envelope.data && typeof envelope.data.seq === "number" ? envelope.data.seq : null;
}

(async () => {
  const dbPath = path.join(os.tmpdir(), `olua-e2e-announcement-playback-${Date.now()}.db`);
  const server = await startServer(dbPath);
  try {
    const { baseUrl } = server;

    //#region 准备
    group("准备：一个超管、一条普通公告");

    const reg = await api(baseUrl, "POST", "admin/auth/register", {
      body: { username: "play_super", password: "super-pass-1", registerCode: "announcement-playback-code" },
    });
    const token = reg.data && reg.data.token;
    check(!!token, "准备：超管已注册", reg.message);

    const made = await api(baseUrl, "POST", "admin/announcements", {
      token,
      zoneId: ADMIN_ZONE,
      body: { title: "维护公告", content: "全服停机更新\n请及时下线" },
    });
    check(!!(made.data && made.data.id), "准备：公告已创建", made.message);
    const announcementId = made.data.id;

    //#endregion

    //#region 一、手动播放：点一次滚一次
    group("一、手动播放：seq 单调递增，连点两次是两条指令");

    const seq1 = await play(baseUrl, token, announcementId);
    check(seq1 !== null && seq1 >= 1, "第一次播放拿到指令序号", String(seq1));
    // 此段还没有任何定时配置，表里全是真实写入（没有 IGNORE 消耗 seq 的空洞），
    // 所以这里能钉「恰好 +1」；有定时配置在场后 seq 只做方向性断言（见头注口径）
    const seq2 = await play(baseUrl, token, announcementId);
    checkEqual(seq2, seq1 + 1, "连点第二次：seq 恰好 +1（手动 dedupe 每次唯一，不合并）");

    const missing = await http(baseUrl, "POST", "admin/announcements/no-such-id/play", {
      token,
      zoneId: ADMIN_ZONE,
      body: {},
    });
    checkEqual(missing.status, 404, "播放不存在的公告被拒（404）");

    //#endregion

    //#region 二、文本拼接（客户端零拼装）
    group("二、marqueeTextOf：服务端拼「标题：正文全文」，换行压空格");

    // 直接加载编译产物里的纯函数（与进程内跑的是同一份实现）
    const { marqueeTextOf } = require(path.join(SERVER_DIR, "dist/modules/announcement/announcement-playback.service.js"));
    checkEqual(marqueeTextOf({ title: "维护公告", content: "全服停机更新\n请及时下线" }),
      "维护公告：全服停机更新 请及时下线", "标题 + 正文，换行压成空格");
    checkEqual(marqueeTextOf({ title: "", content: "只有正文" }), "只有正文", "无标题不补分隔符");
    checkEqual(marqueeTextOf({ title: "只有标题", content: "" }), "只有标题", "无正文不补冒号");

    //#endregion

    //#region 三、配置校验
    group("三、定时配置校验：once 必须带时间点，daily 必须是 HH:MM");

    const onceNoTime = await http(baseUrl, "POST", "admin/announcements", {
      token,
      zoneId: ADMIN_ZONE,
      body: { title: "缺时间点", content: "x", playMode: "once" },
    });
    checkEqual(onceNoTime.status, 400, "once 缺 playAt 被拒（400）");

    const dailyBad = await http(baseUrl, "POST", "admin/announcements", {
      token,
      zoneId: ADMIN_ZONE,
      body: { title: "非法时刻", content: "x", playMode: "daily", playDailyTime: "25:00" },
    });
    checkEqual(dailyBad.status, 400, "daily 时刻非法（25:00）被拒（400）");

    const dailyGood = await api(baseUrl, "POST", "admin/announcements", {
      token,
      zoneId: ADMIN_ZONE,
      body: { title: "每日公告", content: "每天早上滚一遍", playMode: "daily", playDailyTime: "09:30" },
    });
    checkEqual(dailyGood.data && dailyGood.data.playMode, "daily", "合法 daily 配置创建成功");

    //#endregion

    //#region 四、单次定时：到点写一条，之后幂等
    group("四、once 到点写入一次，重复 tick 不再写（dedupe 唯一索引）");

    const onceMade = await api(baseUrl, "POST", "admin/announcements", {
      token,
      zoneId: ADMIN_ZONE,
      body: { title: "单次定时", content: "一分钟前就该滚了", playMode: "once", playAt: Date.now() - 60_000 },
    });
    checkEqual(onceMade.data && onceMade.data.playMode, "once", "单次定时公告创建成功");
    const onceId = onceMade.data && onceMade.data.id;
    check(!!onceId, "拿到单次定时公告 id", onceId);

    const onceRows = await waitFor(() => countByDedupePrefix(dbPath, `once:${onceId}:`));
    check(onceRows >= 1, "等待窗口内调度器把过点的 once 写成指令（该 dedupe 前缀恰好一行）",
      `rows=${onceRows}`);
    await sleep(WAIT_MS);
    const onceAgain = countByDedupePrefix(dbPath, `once:${onceId}:`);
    checkEqual(onceAgain, 1, "再等一轮：行数不变（once 幂等，重复 tick 不反复滚）");

    //#endregion

    //#region 五、每日定时：当天已过的时刻写一条，之后幂等
    group("五、daily（00:00，当天必已过）同样到点写一次、之后幂等");

    const dailyDue = await api(baseUrl, "POST", "admin/announcements", {
      token,
      zoneId: ADMIN_ZONE,
      body: { title: "每日必播", content: "零点已过当天必滚", playMode: "daily", playDailyTime: "00:00" },
    });
    checkEqual(dailyDue.data && dailyDue.data.playMode, "daily", "每日 00:00 公告创建成功（当天必已过）");
    const dailyId = dailyDue.data && dailyDue.data.id;
    check(!!dailyId, "拿到每日定时公告 id", dailyId);

    const dailyRows = await waitFor(() => countByDedupePrefix(dbPath, `daily:${dailyId}:`));
    check(dailyRows >= 1, "等待窗口内调度器把已到时刻的 daily 写成指令（该 dedupe 前缀恰好一行）",
      `rows=${dailyRows}`);
    await sleep(WAIT_MS);
    const dailyAgain = countByDedupePrefix(dbPath, `daily:${dailyId}:`);
    checkEqual(dailyAgain, 1, "再等一轮：行数不变（daily 幂等，同一天不重复）");

    //#endregion

    //#region 六、文档契约
    group("六、文档契约：播放接口与返回形状进 openapi");

    const doc = await (await fetch(`${baseUrl}/api-docs-json`)).json();
    check(!!(doc.paths && doc.paths["/api/admin/announcements/{id}/play"]), "openapi 里有播放接口");
    const playResult = (doc.components && doc.components.schemas && doc.components.schemas.AnnouncementPlayResultDto) || {};
    check(!!(playResult.properties && playResult.properties.seq), "返回形状是 { seq }");
    const annSchema = (doc.components && doc.components.schemas && doc.components.schemas.AnnouncementDto) || {};
    for (const key of ["playMode", "playAt", "playDailyTime"]) {
      check(!!(annSchema.properties && annSchema.properties[key]), `AnnouncementDto 带 ${key}（管理端配置定时用）`);
    }

    //#endregion
  } finally {
    if (server.child.exitCode === null && server.child.signalCode === null) {
      server.child.kill("SIGTERM");
      await sleep(200);
      if (server.child.exitCode === null && server.child.signalCode === null) server.child.kill("SIGKILL");
    }
    try {
      require("node:fs").rmSync(dbPath, { force: true });
    } catch {
      /* 临时文件的清理失败不影响结论 */
    }
  }

  console.log(`\n${failed === 0 ? "✅" : "❌"} 公告跑马灯播放链路：#1955 —— ${passed} 条通过 / ${failed} 条失败`);
  if (failed > 0) {
    console.log("\n失败项：");
    failures.forEach((item) => console.log(`  - ${item}`));
    process.exitCode = 1;
  }
})();
