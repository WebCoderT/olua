/**
 * 守点：prefab 节点树不允许重复子节点（#2146）。
 *
 * 迁移脚本把旧 TabBar stub 的 _children 引用整体替换成新锚点后，根节点的 _children 里
 * 同一锚点出现两次，Cocos 实例化遍历节点树陷死循环——打开弹窗 / 编辑器单独打开 prefab
 * 都卡死。本守点扫描全部 prefab 的每个 cc.Node._children，禁止同一 __id__ 出现两次。
 */
const fs = require("fs");
const path = require("path");

const PREFABS = path.join(__dirname, "..", "assets", "ui", "prefabs");
let failures = 0;
function check(cond, msg) {
  if (!cond) { console.error("[!!] " + msg); failures += 1; }
}

function walk(dir, acc) {
  for (const f of fs.readdirSync(dir)) {
    const p = path.join(dir, f);
    if (fs.statSync(p).isDirectory()) walk(p, acc);
    else if (f.endsWith(".prefab")) acc.push(p);
  }
}

const files = [];
walk(PREFABS, files);
check(files.length > 0, "没有找到任何 prefab（守点失效）");

let scannedNodes = 0;
for (const file of files) {
  let objs;
  try { objs = JSON.parse(fs.readFileSync(file, "utf8")); }
  catch (e) { check(false, `${path.basename(file)} JSON 解析失败: ${e.message}`); continue; }
  objs.forEach((n) => {
    if (!n || n.__type__ !== "cc.Node" || !Array.isArray(n._children)) return;
    scannedNodes += 1;
    const seen = new Map();
    (n._children).forEach((c) => {
      const id = c && c.__id__;
      if (id !== undefined) {
        check(!seen.has(id), `${path.basename(file)}: 节点 ${n._name} 的 _children 重复引用 id=${id}`);
        seen.set(id, true);
      }
    });
  });
}

check(scannedNodes > 100, `扫描节点数异常偏少 (${scannedNodes})，守点可能失效`);

if (failures) {
  console.error(`prefab 重复子节点守点失败：${failures} 处`);
  process.exit(1);
}
console.log(`prefab 无重复子节点守点通过：${files.length} 个 prefab / ${scannedNodes} 个节点，0 处重复`);
