import { useCallback, useEffect, useState } from "react";
import {
  formatTime,
  OCCUPATION_LABELS,
  skillBooksApi,
  skillIcon,
  skillLevelReq,
  skillOccupation,
  skillOwner,
  skillText,
  PERMISSION,
} from "../api";
import type { CreateSkillBook, SkillBook, SkillBookPage, UpdateSkillBook } from "../api";
import { FilterBar } from "../components/FilterBar";
import { GameIcon } from "../components/GameImage";
import { anyPickerOpen } from "../components/pickerStack";
import { EntityPickButton } from "../components/entity/EntityPickButton";
import { entityOptions } from "../components/entity/catalog";
import { IconField } from "../components/ImagePicker";
import { Modal } from "../components/Modal";
import { Pagination } from "../components/Pagination";
import { PageHeader } from "../components/PageHeader";
import { Badge, Button, Card, EmptyState, Field, Input, Select, tableClass, tdClass, thClass, theadClass } from "../components/ui";
import { readOnlyHint } from "../components/form-bits";
import { GainBroadcastBadge, GainBroadcastField } from "../components/GainBroadcastField";
import { hasPermission } from "../store/session";
import { toastSuccess } from "../store/toast";

/** 弹窗表单：数字字段用字符串承载，空串不当 0 提交 */
type BookForm = {
  id: string;
  label: string;
  description: string;
  icon: string;
  skillId: string;
  /** 使用职业限制：1/2/3 指定职业，4 全职业 */
  occupation: string;
  maxStack: string;
  sellPrice: string;
  bindOnDrop: boolean;
  broadcastOnGain: boolean;
};

const emptyForm = (): BookForm => ({
  id: "",
  label: "",
  description: "",
  icon: "",
  skillId: "",
  occupation: "4",
  maxStack: "999",
  sellPrice: "0",
  bindOnDrop: false,
  broadcastOnGain: false,
});

function fromBook(row: SkillBook): BookForm {
  return {
    id: row.id,
    label: row.label,
    description: row.description,
    icon: row.icon,
    skillId: row.skillId,
    occupation: row.occupation,
    maxStack: String(row.maxStack),
    sellPrice: String(row.sellPrice),
    bindOnDrop: row.bindOnDrop,
    broadcastOnGain: row.broadcastOnGain,
  };
}

/**
 * 书的职业限制 vs 技能的适用职业，一眼看出会不会出现「书能用、技能却不是这个职业的」死配置。
 * 只做展示与提醒，真正能否使用仍是服务端按书的 occupation 裁决。
 */
function skillMatchBadge(book: string, skillId: string) {
  if (!skillId || !skillOwner(skillId)) return <Badge tone="ember">技能不存在</Badge>;
  const job = skillOccupation(skillId);
  const jobName = (OCCUPATION_LABELS[job] ?? job) || "未知";
  if (book === "4" && job === "4") return <Badge tone="jade">全职业通用</Badge>;
  if (book === "4") return <Badge tone="gold">技能限{jobName}</Badge>;
  if (job === "4") return <Badge tone="jade">通用技能</Badge>;
  if (book === job) return <Badge tone="jade">职业一致</Badge>;
  return <Badge tone="ember">冲突 · 技能限{jobName}</Badge>;
}

/** 技能书配置（#2164）：一行 = 一本书，使用后学会对应技能；数据全由运营添加 */
export function SkillBooksPage() {
  const canWrite = hasPermission(PERMISSION.GAME_CONFIG_WRITE);
  const [draftKeyword, setDraftKeyword] = useState("");
  const [keyword, setKeyword] = useState("");
  const [draftOccupation, setDraftOccupation] = useState("");
  const [occupation, setOccupation] = useState("");
  const [page, setPage] = useState(1);
  const [size, setSize] = useState(50);
  const [data, setData] = useState<SkillBookPage | null>(null);
  const [loading, setLoading] = useState(true);
  const [editing, setEditing] = useState<SkillBook | null>(null);
  const [creating, setCreating] = useState(false);
  const [form, setForm] = useState<BookForm>(emptyForm());
  const [saving, setSaving] = useState(false);
  const [removingId, setRemovingId] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      setData(await skillBooksApi.list({
        page,
        size,
        keyword: keyword || undefined,
        occupation: (occupation || undefined) as "1" | "2" | "3" | "4" | undefined,
      }));
    } catch {
      /* 错误已由请求层统一提示 */
    } finally {
      setLoading(false);
    }
  }, [page, size, keyword, occupation]);

  useEffect(() => {
    void load();
  }, [load]);

  const submitSearch = () => {
    setPage(1);
    setKeyword(draftKeyword.trim());
    setOccupation(draftOccupation);
  };

  const resetSearch = () => {
    setDraftKeyword("");
    setKeyword("");
    setDraftOccupation("");
    setOccupation("");
    setPage(1);
  };

  const openCreate = () => {
    setForm(emptyForm());
    setCreating(true);
  };

  const openEdit = (row: SkillBook) => {
    setForm(fromBook(row));
    setEditing(row);
  };

  const submit = async (): Promise<boolean> => {
    const maxStack = Number(form.maxStack);
    const sellPrice = Number(form.sellPrice);
    if (!form.label.trim() || !form.skillId.trim()) return false;
    if (!Number.isInteger(maxStack) || maxStack < 1 || !Number.isInteger(sellPrice) || sellPrice < 0) return false;
    setSaving(true);
    try {
      if (creating) {
        const body: CreateSkillBook = {
          label: form.label.trim(),
          description: form.description,
          icon: form.icon,
          skillId: form.skillId,
          occupation: form.occupation,
          maxStack,
          sellPrice,
          bindOnDrop: form.bindOnDrop,
          broadcastOnGain: form.broadcastOnGain,
        };
        await skillBooksApi.create(body);
        toastSuccess(`技能书「${body.label}」已创建`);
      } else if (editing) {
        const body: UpdateSkillBook = {
          label: form.label.trim(),
          description: form.description,
          icon: form.icon,
          skillId: form.skillId,
          occupation: form.occupation,
          maxStack,
          sellPrice,
          bindOnDrop: form.bindOnDrop,
          broadcastOnGain: form.broadcastOnGain,
        };
        await skillBooksApi.update(editing.id, body);
        toastSuccess(`技能书「${body.label}」已更新`);
      }
      setCreating(false);
      setEditing(null);
      await load();
      return true;
    } catch {
      return false;
    } finally {
      setSaving(false);
    }
  };

  const remove = async (row: SkillBook) => {
    if (!window.confirm(`确定删除技能书「${row.label}」（${row.id}）？背包里已有的这本书会变成认不出的道具，已经学会的技能不会退回。`)) return;
    setRemovingId(row.id);
    try {
      await skillBooksApi.delete(row.id);
      toastSuccess(`技能书「${row.label}」已删除`);
      await load();
    } catch {
      /* 错误已由请求层统一提示 */
    } finally {
      setRemovingId(null);
    }
  };

  const formSkillJob = skillOccupation(form.skillId);
  const dialogOpen = creating || editing !== null;

  return (
    <div className="flex flex-col gap-4">
      <PageHeader
        title="技能书配置"
        description={<>一行 = 一本书：物品 id → 使用后教会哪个技能，并可限定使用职业（4 = 全职业）。新角色只会自动基础攻击，其他技能必须先学会才能升级。
          数据全由运营在这里添加；改完下次使用立即按新配置生效，已经学会的技能不会退回。</>}
      />

      <FilterBar loading={loading} onSearch={submitSearch} onReset={resetSearch}>
        <Field width="w-56" label="id / 名称 / 技能">
          <Input
            value={draftKeyword}
            placeholder="模糊匹配"
            onChange={(event) => setDraftKeyword(event.target.value)}
            onKeyDown={(event) => { if (event.key === "Enter") submitSearch(); }}
          />
        </Field>
        <Field width="w-36" label="使用职业">
          <Select value={draftOccupation} onChange={(event) => setDraftOccupation(event.target.value)}>
            <option value="">全部</option>
            {Object.entries(OCCUPATION_LABELS).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
          </Select>
        </Field>
      </FilterBar>

      <Card
        title="技能书列表"
        actions={<Button size="xs" disabled={!canWrite} onClick={openCreate}>新增技能书</Button>}
        description={readOnlyHint(canWrite, "修改养成配置")}
      >
        <div className="overflow-x-auto">
          <table className={tableClass}>
            <thead className={theadClass}>
              <tr>
                <th className={thClass}>图</th>
                <th className={thClass}>id</th>
                <th className={thClass}>名称</th>
                <th className={thClass}>描述</th>
                <th className={thClass}>教会技能</th>
                <th className={thClass}>使用职业</th>
                <th className={thClass}>职业匹配</th>
                <th className={thClass}>堆叠</th>
                <th className={thClass}>回收价</th>
                <th className={thClass}>绑定</th>
                  <th className={thClass}>获取播报</th>
                <th className={thClass}>图标资源</th>
                <th className={thClass}>更新时间</th>
                <th className={`${thClass} text-right`}>操作</th>
              </tr>
            </thead>
            <tbody>
              {data?.list.map((row) => (
                <tr key={row.id} className="transition hover:bg-surface-4/30">
                  <td className={tdClass}><GameIcon path={row.icon} alt={row.label} /></td>
                  <td className={`${tdClass} font-mono text-xs text-ink-3`}>{row.id}</td>
                  <td className={`${tdClass} font-medium text-ink-1`}>{row.label}</td>
                  <td className={`${tdClass} max-w-[14rem] truncate text-xs text-ink-4`} title={row.description || undefined}>
                    {row.description || <span className="text-ink-6">（无）</span>}
                  </td>
                  <td className={tdClass}>
                    <div className="flex items-center gap-2">
                      <GameIcon path={skillIcon(row.skillId)} alt={skillText(row.skillId)} size={28} />
                      <div className="min-w-0">
                        <div className="whitespace-nowrap text-ink-1">{skillText(row.skillId)}</div>
                        <div className="whitespace-nowrap font-mono text-xs text-ink-4">
                          {row.skillId}
                          {skillLevelReq(row.skillId) > 0 ? ` · ${skillLevelReq(row.skillId)} 级` : ""}
                        </div>
                      </div>
                    </div>
                  </td>
                  <td className={tdClass}>
                    <Badge tone={row.occupation === "4" ? "jade" : "gold"}>
                      {OCCUPATION_LABELS[row.occupation] ?? row.occupation}
                    </Badge>
                  </td>
                  <td className={tdClass}>{skillMatchBadge(row.occupation, row.skillId)}</td>
                  <td className={`${tdClass} legend-num text-xs text-ink-4`}>{row.maxStack}</td>
                  <td className={`${tdClass} legend-num text-xs text-ink-4`}>{row.sellPrice}</td>
                  <td className={tdClass}>{row.bindOnDrop ? <Badge tone="warn">绑定</Badge> : <Badge tone="muted">不绑定</Badge>}</td>
                  <td className={tdClass}><GainBroadcastBadge value={row.broadcastOnGain === true} /></td>
                  <td className={`${tdClass} max-w-[10rem] truncate font-mono text-xs text-ink-4`} title={row.icon || undefined}>
                    {row.icon || <span className="text-ink-6">（无）</span>}
                  </td>
                  <td className={`${tdClass} text-xs text-ink-4`}>{formatTime(row.updatedAt)}</td>
                  <td className={`${tdClass} text-right`}>
                    <div className="flex justify-end gap-2">
                      <Button size="xs" variant="outline" disabled={!canWrite} onClick={() => openEdit(row)}>编辑</Button>
                      <Button size="xs" className="text-ember-hi"
 variant="ghost"
 
 disabled={!canWrite || removingId === row.id}
 loading={removingId === row.id}
 onClick={() => void remove(row)}
                      >删除</Button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {!loading && data && data.list.length === 0 ? <EmptyState title="还没有技能书" description="点右上角新增；数据由运营自己添加" /> : null}
        <Pagination page={page} size={size} total={data?.total ?? 0} onChange={setPage} onSizeChange={(next) => { setSize(next); setPage(1); }} />
      </Card>

      <Modal
        open={dialogOpen}
        title={creating ? "新增技能书" : `编辑技能书 · ${editing?.id ?? ""}`}
        hint="id 由服务端分配（UUID）；教会哪个技能与使用职业由服务端使用接口权威判。若技能本身限职业，请让书的限制与之一致。"
        size="lg"
        onClose={() => {
          if (anyPickerOpen()) return;
          setCreating(false);
          setEditing(null);
        }}
        footer={<>
          <Button disabled={saving} variant="outline" onClick={() => { setCreating(false); setEditing(null); }}>取消</Button>
          <Button loading={saving} disabled={saving || !form.label.trim() || !form.skillId.trim()} onClick={() => void submit()}>保存</Button>
        </>}
      >
        <div className="flex flex-wrap gap-3">
          {creating ? null : (
            <Field label="物品 id" width="w-48">
              <Input value={form.id} disabled />
            </Field>
          )}
          <Field label="名称" width="w-48">
            <Input value={form.label} onChange={(event) => setForm({ ...form, label: event.target.value })} />
          </Field>
          <Field label="教会技能" width="w-56">
            <EntityPickButton value={form.skillId} options={entityOptions("skill")} onChange={(skillId) => setForm({ ...form, skillId })} />
          </Field>
          <Field label="使用职业" width="w-40">
            <div className="flex flex-col gap-1">
              <Select value={form.occupation} onChange={(event) => setForm({ ...form, occupation: event.target.value })}>
                {Object.entries(OCCUPATION_LABELS).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
              </Select>
              <span className="text-xs text-ink-4">
                技能适用：{form.skillId ? (OCCUPATION_LABELS[formSkillJob] ?? (formSkillJob || "未知技能")) : "—"}
              </span>
            </div>
          </Field>
          <Field label="图标" width="w-56">
            <IconField label="图标文件" mode="image" rootDir="item" value={form.icon} onChange={(icon) => setForm({ ...form, icon })} />
          </Field>
          <Field label="堆叠上限" width="w-24">
            <Input type="number" min={1} value={form.maxStack} onChange={(event) => setForm({ ...form, maxStack: event.target.value })} />
          </Field>
          <Field label="回收价" width="w-24">
            <Input type="number" min={0} value={form.sellPrice} onChange={(event) => setForm({ ...form, sellPrice: event.target.value })} />
          </Field>
          <Field label="掉落绑定" width="w-24">
            <Select value={form.bindOnDrop ? "1" : "0"} onChange={(event) => setForm({ ...form, bindOnDrop: event.target.value === "1" })}>
              <option value="0">否</option>
              <option value="1">是</option>
            </Select>
          </Field>
          <GainBroadcastField
            value={form.broadcastOnGain === true}
            onChange={(value) => setForm({ ...form, broadcastOnGain: value })}
          />
          <Field label="描述" width="w-full">
            <Input value={form.description} onChange={(event) => setForm({ ...form, description: event.target.value })} />
          </Field>
        </div>
      </Modal>
    </div>
  );
}
