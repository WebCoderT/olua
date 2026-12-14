/**
 * 修复 TabsAnchor 迁移（55e1fb3b）引入的重复子节点死循环。
 *
 * 迁移脚本 migrate-tabbar-to-tabsanchor.cjs 把旧 TabBar stub 的引用整体替换成新锚点后，
 * 根节点的 _children 里同一锚点出现两次（b.group 新增一次 + stub 改 id 一次）。
 * Cocos 实例化时遍历节点树遇到重复子节点会陷死循环——打开弹窗卡死、编辑器单独打开
 * prefab 也卡死（#2146）。本脚本对所有 prefab 的每个 cc.Node._children 去重（保留首次出现）。
 *
 * 幂等：没有重复的节点不会被改写（字节不变）。
 */
const fs = require("fs");
const path = require("path");

const PREFABS = path.join(__dirname, "..", "assets", "ui", "prefabs");

function walk(dir, acc) {
  for (const f of fs.readdirSync(dir)) {
    const p = path.join(dir, f);
    if (fs.statSync(p).isDirectory()) walk(p, acc);
    else if (f.endsWith(".prefab")) acc.push(p);
  }
}

let fixedFiles = 0;
let fixedNodes = 0;
const files = [];
walk(PREFABS, files);

for (const file of files) {
  const before = fs.readFileSync(file, "utf8");
  const objs = JSON.parse(before);
  let changed = 0;

  for (const o of objs) {
    if (!o || o.__type__ !== "cc.Node" || !Array.isArray(o._children)) continue;
    const seen = new Set();
    const cleaned = o._children.filter((r) => {
      const id = r && r.__id__;
      if (id === undefined || seen.has(id)) {
        if (id !== undefined) changed += 1;
        return false;
      }
      seen.add(id);
      return true;
    });
    if (changed) o._children = cleaned;
  }

  if (changed) {
    fs.writeFileSync(file, JSON.stringify(objs, null, 2) + "\n");
    fixedFiles += 1;
    fixedNodes += changed;
    console.log(`fixed ${path.basename(file)}: removed ${changed} duplicate child ref(s)`);
  }
}

console.log(`done: ${fixedFiles} prefab(s), ${fixedNodes} duplicate child ref(s) removed (of ${files.length} prefabs)`);
