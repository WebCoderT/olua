/**
 * 墨龙诀・初章 Windows 一键包 · Electron 主进程
 *
 * 只做壳与启动器：拉起随包捆绑的 node.exe 执行 scripts/local-all-in-one.cjs，
 * 由后者按拆进程约束启动 server / server-realtime 双进程 + 两个同源反代网关，
 * 并在 127.0.0.1:3210 暴露本机启停控制接口。
 * 启动器通过轮询该接口获取真实健康状态，并通过可视化开关控制服务端启停。
 * 游戏与管理端页用系统默认浏览器打开（已验证 Cocos Web Desktop 链路），
 * 不在 Electron 内嵌 WebView 里跑，避免渲染层差异。
 */
"use strict";

const { app, BrowserWindow, Tray, Menu, shell, clipboard, ipcMain, nativeImage } = require("electron");
const path = require("path");
const fs = require("fs");
const http = require("http");
const { spawn } = require("child_process");

const ICON = path.join(__dirname, "assets", "icon.ico");
/** 唯一发布配置（随 app.asar 打包，由根目录 release.json 同步生成） */
const RELEASE = (() => {
  try {
    return JSON.parse(fs.readFileSync(path.join(__dirname, "release.generated.json"), "utf8"));
  } catch {
    return { name: "墨龙诀・初章", slug: "molongjue", version: "1.0.0" };
  }
})();
const CONTROL_PORT = Number(process.env.OLUA_CONTROL_PORT || 3210);
const POLL_INTERVAL = 1500;
let win = null;
let tray = null;
let child = null;
let quitting = false;
let pollTimer = null;
let startAt = 0;
let status = {
  state: "starting",
  message: "正在启动服务端…",
  running: false,
  fullPack: true,
  components: null,
  meta: null,
};

function packRoot() {
  return app.isPackaged ? path.join(process.resourcesPath, "pack") : path.join(__dirname, "..");
}

function dataRoot() {
  if (process.env.OLUA_DATA_ROOT) return process.env.OLUA_DATA_ROOT;
  const local = process.env.LOCALAPPDATA || app.getPath("localAppData") || app.getPath("appData");
  return path.join(local, "olua", "local-pack");
}

function nodeBin() {
  if (app.isPackaged) return path.join(packRoot(), "node.exe");
  return process.env.OLUA_NODE_BIN || "node";
}

function applyStatus(data) {
  status = { ...status, ...data };
  if (win && !win.isDestroyed()) win.webContents.send("status", status);
  updateTray();
}

function sendStatus(patch) {
  applyStatus(patch);
}

function controlRequest(method, pathname, timeoutMs = 60000) {
  return new Promise((resolve) => {
    const req = http.request(
      { hostname: "127.0.0.1", port: CONTROL_PORT, path: pathname, method, timeout: timeoutMs },
      (res) => {
        let text = "";
        res.on("data", (chunk) => { text += chunk; });
        res.on("end", () => {
          try {
            resolve({ status: res.statusCode, data: JSON.parse(text) });
          } catch {
            resolve(null);
          }
        });
      },
    );
    req.on("error", () => resolve(null));
    req.on("timeout", () => { req.destroy(); resolve(null); });
    req.end();
  });
}

function statusFromControl(data) {
  if (!data || typeof data !== "object") return null;
  return {
    state: data.state || "stopped",
    message: data.message || "",
    running: Boolean(data.running),
    fullPack: data.fullPack !== false,
    components: data.components || null,
    meta: data.meta || status.meta,
    controlPort: data.controlPort || CONTROL_PORT,
  };
}

async function pollStatus() {
  if (quitting || !child || child.exitCode !== null) return status;
  const res = await controlRequest("GET", "/__control/status", 2500);
  const patch = res && res.status === 200 ? statusFromControl(res.data) : null;
  if (patch) {
    applyStatus(patch);
  } else if (status.state === "starting" && Date.now() - startAt > 45000) {
    applyStatus({ state: "error", message: "控制服务未就绪，详见数据目录 logs", running: false });
  }
  return status;
}

function startPolling() {
  if (pollTimer) clearInterval(pollTimer);
  pollTimer = setInterval(() => { void pollStatus(); }, POLL_INTERVAL);
  void pollStatus();
}

function stopPolling() {
  if (pollTimer) clearInterval(pollTimer);
  pollTimer = null;
}

function toggleServer(enabled) {
  return controlRequest("POST", enabled ? "/__control/start" : "/__control/stop", 90000)
    .then((res) => {
      if (res && res.status === 200 && res.data) {
        applyStatus(statusFromControl(res.data));
      } else {
        void pollStatus();
      }
      return status;
    });
}

function createWindow() {
  win = new BrowserWindow({
    width: 560,
    height: 560,
    minWidth: 480,
    minHeight: 500,
    title: "墨龙诀・初章 一键启动",
    icon: ICON,
    show: false,
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, "preload.cjs"),
      contextIsolation: true,
      nodeIntegration: false,
    },
  });
  win.loadFile(path.join(__dirname, "launcher.html"));
  win.once("ready-to-show", () => win.show());
  win.on("close", (event) => {
    if (!quitting && process.platform === "win32") {
      event.preventDefault();
      win.hide();
    }
  });
}

function updateTray() {
  if (!tray) return;
  const label = status.state === "ready" ? "服务已就绪" : status.state === "error" ? "启动失败" : status.running ? "正在启动…" : "服务已停止";
  tray.setToolTip(`${RELEASE.name} 一键包 · ${label}`);
  tray.setContextMenu(Menu.buildFromTemplate([
    { label: "打开游戏", click: () => shell.openExternal(status.meta?.gameUrl || "http://127.0.0.1:3100/") },
    { label: "打开管理端", click: () => shell.openExternal(status.meta?.adminUrl || "http://127.0.0.1:18081/") },
    { type: "separator" },
    {
      label: status.running ? "停止服务端" : "启动服务端",
      click: () => { void toggleServer(!status.running); },
    },
    { label: "刷新状态", click: () => { void pollStatus(); } },
    { type: "separator" },
    { label: "显示启动器", click: () => { if (win) { win.show(); win.focus(); } } },
    { label: "打开数据目录", click: () => shell.openPath(dataRoot()) },
    { type: "separator" },
    { label: "退出（同时关闭服务端）", click: () => { quitting = true; app.quit(); } },
  ]));
}

function createTray() {
  tray = new Tray(nativeImage.createFromPath(ICON));
  updateTray();
}

function startPack() {
  const root = packRoot();
  const script = path.join(root, "scripts", "local-all-in-one.cjs");
  if (!fs.existsSync(script)) {
    applyStatus({ state: "error", message: `缺少启动脚本：${script}`, running: false });
    return;
  }
  const configFile = path.join(root, "pack-config.json");
  let fullPack = true;
  try {
    fullPack = JSON.parse(fs.readFileSync(configFile, "utf8")).fullPack !== false;
  } catch { /* 老包没有该文件时按完整功能处理 */ }
  const env = {
    ...process.env,
    OLUA_CONTROL_PORT: String(CONTROL_PORT),
    OLUA_BIND_HOST: "0.0.0.0",
    OLUA_INIT_ADMIN: "1",
    OLUA_FULL_PACK: String(fullPack),
    OLUA_DATA_ROOT: dataRoot(),
    OLUA_NODE_BIN: nodeBin(),
  };
  startAt = Date.now();
  applyStatus({ state: "starting", message: "正在启动服务端…", running: false, fullPack });
  const node = nodeBin();
  child = spawn(node, ["--disable-warning=ExperimentalWarning", script], {
    cwd: root,
    env,
    stdio: ["ignore", "pipe", "pipe"],
    windowsHide: true,
  });
  let stdoutBuf = "";
  child.stdout.on("data", (buf) => {
    stdoutBuf += buf.toString("utf8");
    const lines = stdoutBuf.split(/\r?\n/);
    stdoutBuf = lines.pop() || "";
    for (const line of lines) {
      if (line.startsWith("[meta] ")) {
        try {
          const meta = JSON.parse(line.slice(7));
          const patch = {};
          if (meta.state) {
            patch.state = meta.state;
            patch.message = meta.message || "";
            patch.running = meta.state === "ready" || meta.state === "starting";
          } else {
            // 兼容老版控制脚本：只输出 URL/凭据 meta，无 state 字段
            patch.state = "ready";
            patch.message = "服务已就绪";
            patch.running = true;
          }
          for (const key of ["gameUrl", "adminUrl", "lanGameUrl", "lanAdminUrl", "credentials", "credentialsFile", "fullPack"]) {
            if (meta[key] !== undefined) patch[key] = meta[key];
          }
          patch.meta = meta;
          applyStatus(patch);
        } catch { /* 忽略坏行：定时轮询会兜底纠正状态 */ }
      }
    }
  });
  child.stderr.on("data", () => { /* 详细日志由脚本写 logs/local-all-in-one.log */ });
  child.on("exit", (code, signal) => {
    child = null;
    stopPolling();
    if (!quitting) applyStatus({ state: "error", message: `控制进程已退出（code=${code}, signal=${signal}），详见 ${path.join(dataRoot(), "logs")}`, running: false });
  });
  startPolling();
}

function stopPack() {
  if (!child || child.exitCode !== null) return Promise.resolve();
  return new Promise((resolve) => {
    const target = child;
    const timer = setTimeout(() => { try { target.kill("SIGKILL"); } catch { /* 忽略 */ } resolve(); }, 4000);
    target.once("exit", () => { clearTimeout(timer); resolve(); });
    // 通知控制进程先优雅关停服务端，再退出自身
    controlRequest("POST", "/__control/stop", 2000);
    try { target.kill("SIGTERM"); } catch { clearTimeout(timer); resolve(); }
  });
}

function setupIpc() {
  ipcMain.handle("open-url", async (_, url) => {
    if (typeof url !== "string" || !/^https?:\/\//.test(url)) return;
    await shell.openExternal(url);
  });
  ipcMain.handle("copy-text", (_, text) => {
    if (typeof text === "string") clipboard.writeText(text);
  });
  ipcMain.handle("show-data-dir", () => shell.openPath(dataRoot()));
  ipcMain.handle("get-status", async () => {
    if (status.state === "starting") await pollStatus();
    return status;
  });
  ipcMain.handle("refresh-status", async () => pollStatus());
  ipcMain.handle("set-server-enabled", async (_, enabled) => {
    applyStatus({
      state: enabled ? "starting" : "stopping",
      message: enabled ? "正在启动服务端…" : "正在停止服务端…",
    });
    return toggleServer(Boolean(enabled));
  });
}

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on("second-instance", () => {
    if (win) { win.show(); win.focus(); }
  });
  app.whenReady().then(() => {
    setupIpc();
    createWindow();
    createTray();
    startPack();
  });
  app.on("before-quit", async (event) => {
    if (quitting) return;
    quitting = true;
    event.preventDefault();
    stopPolling();
    await stopPack();
    app.exit(0);
  });
  app.on("window-all-closed", () => {
    // 留在托盘，由托盘菜单退出
  });
}
