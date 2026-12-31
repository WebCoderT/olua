import { useCallback, useEffect, useState } from "react";
import { announcementTemplatesApi } from "../api";
import type { AnnouncementTemplate } from "../api";
import { toastSuccess } from "../store/toast";
import { Badge, Button, Card, Input, Select, Spinner, tableClass, tdClass, thClass, theadClass } from "./ui";

/**
 * 公告模块的「物品获取播报模板」区
 *
 * 与上方手动 / 定时公告完全分开：上面管「运营自己发一条公告」，
 * 这里管「玩家拿到勾选了『获取时播报』的物品时，系统按哪条途径模板播报」。
 * 八类途径恒全返回（服务端没配过的给默认模板），标签与途径 key 全部来自服务端，
 * 前端不写死任何途径文案。保存要 `announcement:write`。
 */
export function GainBroadcastTemplates({ canWrite }: { canWrite: boolean }) {
  const [rows, setRows] = useState<AnnouncementTemplate[]>([]);
  const [drafts, setDrafts] = useState<Record<string, { content: string; enabled: boolean }>>({});
  const [loading, setLoading] = useState(true);
  const [busyPath, setBusyPath] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const list = await announcementTemplatesApi.list();
      setRows(list);
      const next: Record<string, { content: string; enabled: boolean }> = {};
      for (const row of list) next[row.path] = { content: row.content, enabled: row.enabled };
      setDrafts(next);
    } catch {
      /* 错误已由请求层统一提示 */
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const save = async (row: AnnouncementTemplate) => {
    const draft = drafts[row.path];
    if (!draft || !canWrite) return;
    setBusyPath(row.path);
    try {
      const saved = await announcementTemplatesApi.update(row.path, {
        content: draft.content.trim(),
        enabled: draft.enabled,
      });
      setRows((prev) => prev.map((item) => (item.path === saved.path ? saved : item)));
      setDrafts((prev) => ({ ...prev, [saved.path]: { content: saved.content, enabled: saved.enabled } }));
      toastSuccess(`「${saved.label}」播报模板已保存`);
    } catch {
      /* 失败保持草稿，请求层已统一提示 */
    } finally {
      setBusyPath(null);
    }
  };

  return (
    <Card
      title="物品获取播报模板"
      actions={loading ? <Spinner /> : null}
      description={
        <>
          在装备 / 药品 / 物品等配置页勾上「获取时播报」后，任何人通过对应途径获得该物品时，
          服务端按下面的模板全服跑马灯播报一遍，并在左下角聊天框补一条「系统」消息。
          可用占位符：<code className="text-ink-4">{"{role}"}</code>（角色名）、
          <code className="text-ink-4">{"{way}"}</code>（途径中文名）、
          <code className="text-ink-4">{"{item}"}</code>（物品名）、
          <code className="text-ink-4">{"{count}"}</code>（数量）、
          <code className="text-ink-4">{"{monster}"}</code>（怪物名，仅怪物掉落途径有值）。
          与上方手动 / 定时公告互不影响；停用某一途径只影响该类物品播报。
        </>
      }
    >
      <div className="overflow-x-auto">
        <table className={tableClass}>
          <thead className={theadClass}>
            <tr>
              <th className={thClass}>获取途径</th>
              <th className={thClass}>模板正文</th>
              <th className={thClass}>启用</th>
              <th className={`${thClass} text-right`}>操作</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => {
              const draft = drafts[row.path] ?? { content: row.content, enabled: row.enabled };
              const dirty = draft.content.trim() !== row.content || draft.enabled !== row.enabled;
              return (
                <tr key={row.path} className="transition hover:bg-surface-4/30">
                  <td className={tdClass}>
                    <span className="block font-medium text-ink-1">{row.label}</span>
                    <span className="mt-0.5 block font-mono text-xs text-ink-5">{row.path}</span>
                  </td>
                  <td className={tdClass}>
                    <Input
                      className="min-w-[320px]"
                      maxLength={500}
                      disabled={!canWrite}
                      value={draft.content}
                      onChange={(event) =>
                        setDrafts((prev) => ({
                          ...prev,
                          [row.path]: { ...draft, content: event.target.value },
                        }))
                      }
                    />
                  </td>
                  <td className={tdClass}>
                    <Select
                      disabled={!canWrite}
                      value={draft.enabled ? "true" : "false"}
                      onChange={(event) =>
                        setDrafts((prev) => ({
                          ...prev,
                          [row.path]: { ...draft, enabled: event.target.value === "true" },
                        }))
                      }
                    >
                      <option value="true">启用</option>
                      <option value="false">停用</option>
                    </Select>
                  </td>
                  <td className={`${tdClass} text-right`}>
                    <div className="flex justify-end gap-2">
                      <Badge tone={row.enabled ? "jade" : "muted"}>{row.enabled ? "已启用" : "已停用"}</Badge>
                      <Button
                        size="xs"
                        variant="primary"
                        disabled={!canWrite || !dirty}
                        loading={busyPath === row.path}
                        onClick={() => void save(row)}
                      >
                        保存
                      </Button>
                    </div>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </Card>
  );
}
