/**
 * 修 MailBody 组件 @property 字段名与 prefab 序列化的失配（#2202 回归）
 *
 * MailBody.ts 早在 #1681 就把 `claimAll` / `announcement`（TabItem 节点直引）改成了
 * `claimAllNode` / `announcementNode`（Node 直引 + getter 转 ToneButton），但
 * `MailDialog.prefab` 里序列化字段名一直是老名 —— Cocos 反序列化时新字段拿不到值，
 * `isComplete()` 恒 false，运行时退回代码手拼；手拼节点没有内嵌 DialogFrame，
 * `bindNestedShell()` 再抛「本体 prefab 未内嵌 DialogFrame」。编辑器预览必现。
 *
 * 本脚本只改组件对象里的字段名（值 = 节点 __id__ 不动），幂等。
 */
const fs = require("fs");
const path = require("path");

const FILE = path.resolve(__dirname, "../assets/ui/prefabs/dialogs/MailDialog.prefab");
// MailBody 组件序列化类型（压缩 uuid，见 .meta）
const MAILBODY_TYPE = "b442eeD8PBMCqhgPf4eqpy6";
// 老字段名 -> 代码 @property 现名
const RENAMES = {
  claimAll: "claimAllNode",
  announcement: "announcementNode",
};

function main() {
  const json = JSON.parse(fs.readFileSync(FILE, "utf8"));
  let changed = 0;
  for (const obj of json) {
    if (!obj || obj.__type__ !== MAILBODY_TYPE) continue;
    for (const [from, to] of Object.entries(RENAMES)) {
      if (Object.prototype.hasOwnProperty.call(obj, from)) {
        if (Object.prototype.hasOwnProperty.call(obj, to)) {
          throw new Error(`字段 ${to} 已存在，拒绝覆盖（prefab 可能被手工改过）`);
        }
        // 保持键顺序：在原位置替换
        const keys = Object.keys(obj);
        const rebuilt = {};
        for (const key of keys) rebuilt[key === from ? to : key] = obj[key];
        for (const key of keys) delete obj[key];
        Object.assign(obj, rebuilt);
        changed++;
      }
    }
  }
  fs.writeFileSync(FILE, JSON.stringify(json, null, 2) + "\n");
  console.log(`MailDialog.prefab: 重命名 ${changed} 个字段（${changed === 0 ? "已是最新/幂等" : "已修复"}）`);
}

main();
