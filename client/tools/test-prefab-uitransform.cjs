#!/usr/bin/env node
/**
 * prefab / 场景里「渲染组件必须有 UITransform」的守点（#1729）
 *
 * 为什么值得钉：Cocos 3.8.7 的 `Sprite._applySpriteSize` 是这么写的 ——
 *
 *   const uiProps = self.node._uiProps;
 *   if (SizeMode.RAW === self._sizeMode) {
 *       uiProps.uiTransformComp!.setContentSize(spriteFrame.originalSize);
 *   }
 *
 * `uiTransformComp` 只由 `UITransform.__preload` 填（`onDestroy` 清空），节点上没有这个组件
 * 它就是 null。于是**RAW / TRIMMED 的精灵只要被写一次 `spriteFrame`，就是一条空指针**：
 *
 *   `Sprite._applySpriteSize` → `Cannot read properties of null (reading 'setContentSize')`
 *
 * 帧动画每帧都写 `spriteFrame`，所以这种缺陷的表现是「控制台每帧刷一条、节点还在就一直刷」。
 * #1729 就是这一例：`MonsterSelectIndicator.prefab` 的光圈节点 `monster_select_effect` 只挂了
 * `cc.Sprite`（`_sizeMode: 2` = RAW）、没有 `cc.UITransform`，于是
 * 「点怪物 → 光圈建好并开始循环播放 → 每帧报错；怪物死亡 → 光圈销毁 → 报错消失」。
 *
 * 编辑器里手动拖出来的节点不会缺 UITransform（引擎会补齐），**缺的都是脚本生成的 prefab** ——
 * 生成器少写一个 `ui()/group()` 就漏一个。所以这里对着成品文件全量扫，不针对某一个 prefab。
 *
 * 用法：node client/tools/test-prefab-uitransform.cjs
 */
const fs = require("node:fs");
const path = require("node:path");

const PROJECT_ROOT = path.resolve(__dirname, "..");
const rel = (p) => path.relative(PROJECT_ROOT, p).replace(/\\/g, "/");

let failures = 0;
const check = (name, ok, detail) => {
  if (ok) return;
  failures += 1;
  console.log(`  [!!] ${name}${detail ? "：" + detail : ""}`);
};

/** 需要 UITransform 的渲染组件（引擎里这些的 `node._uiProps` 语义都以 UITransform 为前提） */
const RENDERERS = new Set(["cc.Sprite", "cc.Label", "cc.RichText", "cc.Graphics", "cc.Mask"]);

/** 递归收集 assets 下的 prefab 与场景（这两类都是「序列化的节点树」） */
function listAssets(dir, out = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) listAssets(full, out);
    else if (entry.name.endsWith(".prefab") || entry.name.endsWith(".scene")) out.push(full);
  }
  return out;
}

/** 取一个节点上挂的组件类型名（引用坏的跳过，那属于接线守点的事） */
function componentTypes(objs, node) {
  const types = [];
  for (const ref of node._components ?? []) {
    const comp = objs[ref && ref.__id__];
    if (comp && typeof comp.__type__ === "string") types.push(comp.__type__);
  }
  return types;
}

function main() {
  //#region 一、成品：全量扫 prefab 与场景
  const missing = [];
  const files = listAssets(path.join(PROJECT_ROOT, "assets"));
  for (const file of files) {
    let objs;
    try {
      objs = JSON.parse(fs.readFileSync(file, "utf8"));
    } catch (error) {
      missing.push(`${rel(file)}（解析失败：${error.message}）`);
      continue;
    }
    if (!Array.isArray(objs)) continue;
    for (const obj of objs) {
      if (!obj || obj.__type__ !== "cc.Node") continue;
      const types = componentTypes(objs, obj);
      if (!RENDERERS.has(...types.filter((t) => RENDERERS.has(t)))) continue;
      if (types.includes("cc.UITransform")) continue;
      missing.push(`${rel(file)} › ${obj._name}（只有 ${types.filter((t) => RENDERERS.has(t)).join("/")}）`);
    }
  }
  check(
    `带渲染组件的节点都有 UITransform（扫 ${files.length} 个 prefab / 场景）`,
    missing.length === 0,
    missing.join("；"),
  );
  //#endregion

  //#region 二、光圈那一件：节点的组件契约与组件里的引用都对得上
  const indicatorPath = path.join(PROJECT_ROOT, "assets/ui/prefabs/hud/MonsterSelectIndicator.prefab");
  check("MonsterSelectIndicator.prefab 存在", fs.existsSync(indicatorPath));
  if (fs.existsSync(indicatorPath)) {
    const objs = JSON.parse(fs.readFileSync(indicatorPath, "utf8"));
    /** 按节点名取节点下标 */
    const nodeIndexByName = (name) => objs.findIndex((o) => o && o.__type__ === "cc.Node" && o._name === name);

    const effectId = nodeIndexByName("monster_select_effect");
    check("光圈节点 monster_select_effect 仍在（节点名就是动画名，代码按它播放）", effectId >= 0);
    if (effectId >= 0) {
      const types = componentTypes(objs, objs[effectId]);
      check("光圈节点带 UITransform（RAW 精灵缺它就是每帧 setContentSize 空指针）", types.includes("cc.UITransform"));
      check("光圈节点带 Sprite（帧由 playLoopWithFrames 装到这一层）", types.includes("cc.Sprite"));
    }

    // 组件里的 effect 引用必须指向同一个节点：改结构时最容易出现「补了 UITransform 却补在孤节点上」
    const view = objs.find((o) => o && typeof o.__type__ === "string" && !/^cc\./.test(o.__type__));
    check("MonsterSelectIndicatorView 脚本组件仍在根节点上", !!view);
    if (view) {
      const ref = view.effect && view.effect.__id__;
      check(
        "组件 effect 指向的正是 monster_select_effect 节点（不是别的节点、也不是空引用）",
        typeof ref === "number" && ref === effectId,
        `effect -> ${ref}，期望 ${effectId}`,
      );
    }
  }
  //#endregion

  //#region 三、源头：生成器不许再造「没 UITransform 的精灵节点」
  const genPath = path.join(PROJECT_ROOT, "tools/gen-hud-battle-prefabs.cjs");
  const gen = fs.readFileSync(genPath, "utf8");
  const buildFn = (() => {
    const start = gen.indexOf("function buildMonsterSelectIndicator(");
    if (start < 0) return "";
    return gen.slice(start, gen.indexOf("\n}", start) + 2);
  })();
  check("生成器里仍有 buildMonsterSelectIndicator（prefab 是脚本生成的，源头不修就会被覆盖回去）", !!buildFn);
  check(
    "光圈节点用带 UITransform 的构造（b.group），不再是裸 b.node + Sprite",
    /b\.group\(\s*"monster_select_effect"/.test(buildFn) && !/b\.node\(\s*"monster_select_effect"/.test(buildFn),
  );
  //#endregion

  if (failures > 0) {
    console.log(`prefab UITransform 守点 —— ${failures} 项未过`);
    process.exit(1);
  }
  console.log("prefab UITransform 守点通过");
}

main();
