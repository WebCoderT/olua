/**
 * 给 GuideOverlay.prefab 补一枚烘死的「完成」按钮（2026-12-16 静态文案收口）
 *
 * 引导气泡的「下一步 / 完成」是两种固定状态，不该由 TS 调 ToneButton.setText 覆盖。
 * 这里复制 prefab 里既有的 `guide_next` 实例，改名为 `guide_finish`、文案改成「完成」、
 * 默认 active=false；运行时只切两枚按钮的 active。幂等，--check 只校验不落盘。
 */
const fs = require("fs");
const path = require("path");

const ROOT = path.resolve(__dirname, "..");
const FILE = path.join(ROOT, "assets/ui/features/guide/GuideOverlay.prefab");
const clone = (x) => JSON.parse(JSON.stringify(x));

function main() {
  const checkOnly = process.argv.includes("--check");
  const objs = JSON.parse(fs.readFileSync(FILE, "utf8"));
  const root = objs.find((o) => o && o.__type__ === "cc.PrefabInfo" && o.nestedPrefabInstanceRoots);
  if (!root) throw new Error("GuideOverlay.prefab: 找不到根 PrefabInfo");

  const finishNode = objs.find((o) => o && o.__type__ === "cc.Node" && o._name === "guide_finish");
  if (finishNode) {
    console.log(`${checkOnly ? "OK  " : "KEEP"} GuideOverlay.prefab: guide_finish 已在位`);
    return;
  }
  if (checkOnly) {
    console.error("FAIL GuideOverlay.prefab: 缺 guide_finish 静态按钮");
    process.exitCode = 1;
    return;
  }

  const nextNodeIndex = objs.findIndex((o) => o && o.__type__ === "cc.Node" && o._name === "guide_next");
  if (nextNodeIndex < 0) throw new Error("GuideOverlay.prefab: 找不到 guide_next 实例");
  const nextNode = objs[nextNodeIndex];
  const nextInfo = objs[nextNode._prefab.__id__];
  const nextInstance = objs[nextInfo.instance.__id__];

  const instanceIndex = objs.push(clone(nextInstance)) - 1;
  const instance = objs[instanceIndex];
  instance.propertyOverrides = instance.propertyOverrides.map((ref) => {
    const ov = clone(objs[ref.__id__]);
    const key = JSON.stringify(ov.propertyPath);
    if (key === JSON.stringify(["_name"])) ov.value = "guide_finish";
    if (key === JSON.stringify(["text"]) || key === JSON.stringify(["_string"])) ov.value = "完成";
    return { __id__: objs.push(ov) - 1 };
  });
  const templateOverride = clone(objs[nextInstance.propertyOverrides[0].__id__]);
  templateOverride.propertyPath = ["_active"];
  templateOverride.value = false;
  instance.propertyOverrides.push({ __id__: objs.push(templateOverride) - 1 });

  const infoIndex = objs.push({
    ...clone(nextInfo),
    root: { __id__: -1 },
    instance: { __id__: instanceIndex },
  }) - 1;
  const nodeIndex = objs.push({
    ...clone(nextNode),
    _name: "guide_finish",
    _parent: nextNode._parent,
    _prefab: { __id__: infoIndex },
  }) - 1;
  objs[infoIndex].root = { __id__: nodeIndex };

  objs[nextNode._parent.__id__]._children.push({ __id__: nodeIndex });
  root.nestedPrefabInstanceRoots.push({ __id__: nodeIndex });

  fs.writeFileSync(FILE, `${JSON.stringify(objs, null, 2)}\n`);
  console.log("BAKE GuideOverlay.prefab: guide_finish（默认隐藏）");
}

main();
