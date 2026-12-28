import { FilterBar } from "../components/FilterBar";
import { Fragment, useCallback, useEffect, useState } from "react";
import { dungeonsApi, formatTime, npcsApi, PERMISSION } from "../api";
import type { CreateNpc, Dungeon, DungeonPage, Npc, PageResult } from "../api";
import { EntityCard } from "../components/EntityCard";
import { FrameAnimation } from "../components/FrameAnimation";
import { IconField } from "../components/ImagePicker";
import { anyPickerOpen } from "../components/pickerStack";
import { Modal } from "../components/Modal";
import { NPC_FEATURE_GROUPS, NPC_FEATURE_META, NpcFeaturePickField } from "../components/NpcFeaturePicker";
import { POINT_COLLIDER, SpriteAlignWorkbench } from "../components/SpriteAlignWorkbench";
import { Pagination } from "../components/Pagination";
import { Button, Card, EmptyState, Field, Input, Select, Spinner, tableClass, tdClass, TextArea, thClass, theadClass } from "../components/ui";
import { hasPermission } from "../store/session";
import { toastSuccess } from "../store/toast";
import { PageHeader } from "../components/PageHeader";
import { readOnlyHint } from "../components/form-bits";

/**
 * NPC 配置管理（#258，#1379 起支持手动新建 / 删除）
 *
 * id 由运营手填（保留 0002 / 1001 / 9002 的分段习惯）；删除前服务端查地图点位与任务引用，
 * 有引用会 409 提示先删引用。#603 第七域起**客户端不再存 NPC 的任何显示数据**：名称、素材目录、
 * 缩放、偏移都在这张表里，改完下次进游戏由 `GET /game-config` 快照整表重建客户端 `npcs`。
 * 只有点击行为（弹哪个窗）还在客户端 `configs/npcClicks`（那是 UI 组件，不能进库）。
 * 对话文案 seed 为空串（客户端暂无对话数据形态），在这里运营可维护。写操作要 `gameConfig:write`。
 */

/**
 * 点击功能的 META / 分组 / 类型已抽到 `components/NpcFeaturePicker.tsx`：
 * 对照表（本页的只读弹窗）与选择弹窗共用同一份数据，改一处两边都跟着变。
 * key 全集由服务端 `NPC_FEATURES` 经 `gen:api` 生成成联合类型 —— 服务端加一个功能、
 * 这里 `tsc` 直接报缺，不用靠人工对照。
 */

/** 新建表单初值（label 必填，其余给合法缺省；id 由服务端生成） */
const EMPTY_CREATE: CreateNpc = {
  label: "",
  dialog: "",
  src: "",
  scaleX: 1,
  scaleY: 1,
  posX: 0,
  posY: 0,
  feature: "",
  dungeonId: "",
};
/** openDungeon 的关联副本选择器（只有选了「打开副本」才出现） */
function NpcDungeonField({
  value,
  dungeons,
  onChange,
}: {
  value: string;
  dungeons: Dungeon[];
  onChange: (dungeonId: string) => void;
}) {
  return (
    <Field label="关联副本" hint="必填：玩家点 NPC 对话框底部的「打开副本」按钮将进入这个副本">
      <Select value={value} onChange={(event) => onChange(event.target.value)}>
        <option value="">{dungeons.length ? "请选择副本" : "暂无副本，请先到「副本配置」新建"}</option>
        {dungeons.map((dungeon) => (
          <option key={dungeon.id} value={dungeon.id}>
            {dungeon.label}（{dungeon.id}）
          </option>
        ))}
      </Select>
    </Field>
  );
}

export function NpcsPage() {
  const canWrite = hasPermission(PERMISSION.GAME_CONFIG_WRITE);
  const [draftKeyword, setDraftKeyword] = useState("");
  const [keyword, setKeyword] = useState("");
  const [page, setPage] = useState(1);
  const [size, setSize] = useState(20);
  const [data, setData] = useState<PageResult<Npc> | null>(null);
  const [loading, setLoading] = useState(true);
  const [editing, setEditing] = useState<Npc | null>(null);
  const [form, setForm] = useState<Npc | null>(null);
  const [creating, setCreating] = useState(false);
  const [draft, setDraft] = useState<CreateNpc>({ ...EMPTY_CREATE });
  const [deleting, setDeleting] = useState<Npc | null>(null);
  /** 点击功能对照表弹窗（#1507：运营查「这个值点开什么」用，纯只读） */
  const [featureHelp, setFeatureHelp] = useState(false);
  /** openDungeon 要关联的副本定义清单（一次拉 ≤100 条，与列表 size 上限同口径） */
  const [dungeons, setDungeons] = useState<Dungeon[]>([]);

  useEffect(() => {
    void dungeonsApi
      .list({ size: 100 })
      .then((page: DungeonPage) => setDungeons(page.list))
      .catch(() => setDungeons([]));
  }, []);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      setData(await npcsApi.list({ page, size, keyword: keyword || undefined }));
    } catch {
      /* 错误已由请求层统一提示 */
    } finally {
      setLoading(false);
    }
  }, [page, size, keyword]);

  useEffect(() => {
    void load();
  }, [load]);

  const submitSearch = () => {
    setPage(1);
    setKeyword(draftKeyword.trim());
  };

  const resetSearch = () => {
    setDraftKeyword("");
    setPage(1);
    setKeyword("");
  };

  /** 每页条数变化：回第一页再拉（条数变了页码语义也变了） */
  const handleSizeChange = (next: number) => {
    setSize(next);
    setPage(1);
  };

  const openEdit = (item: Npc) => {
    setEditing(item);
    setForm({ ...item });
  };

  const closeEdit = () => {
    setEditing(null);
    setForm(null);
  };

  /** 编辑弹窗提交（部分更新：只发弹窗里有的字段） */
  const submitEdit = async () => {
    if (!editing || !form) return;
    try {
      await npcsApi.update(editing.id, {
        label: form.label,
        dialog: form.dialog,
        src: form.src,
        scaleX: form.scaleX,
        scaleY: form.scaleY,
        posX: form.posX,
        posY: form.posY,
        // #1454：点击功能不互斥，同一功能可挂多个 NPC
        feature: form.feature,
        dungeonId: form.feature === "openDungeon" ? form.dungeonId : "",
      });
      toastSuccess(`NPC「${form.label}」已更新`);
      closeEdit();
      await load();
    } catch {
      /* 失败保持弹窗打开，请求层已统一提示 */
    }
  };

  /** 新建：trim 后提交，成功后关弹窗并刷新 */
  const submitCreate = async () => {
    try {
      const created = await npcsApi.create({
        ...draft,
        label: draft.label.trim(),
        dungeonId: draft.feature === "openDungeon" ? (draft.dungeonId ?? "") : "",
      });
      toastSuccess(`NPC「${created.id} · ${created.label}」已新建，去「地图管理」把它放到图上`);
      setCreating(false);
      setDraft({ ...EMPTY_CREATE });
      await load();
    } catch {
      /* 保持弹窗打开 */
    }
  };

  /** 删除：服务端有引用会 409（中文提示先删引用），那时保持确认弹窗打开 */
  const submitDelete = async () => {
    if (!deleting) return;
    try {
      await npcsApi.delete(deleting.id);
      toastSuccess(`NPC「${deleting.id} · ${deleting.label}」已删除`);
      setDeleting(null);
      await load();
    } catch {
      /* 保持弹窗打开 */
    }
  };

  return (
    <div className="flex flex-col gap-4">
      <PageHeader
        title="NPC 配置"
        description={<>id 由服务端生成 UUID，可新建 / 编辑 / 删除（删除前会查地图点位与任务引用）。客户端不再存 NPC 的任何显示数据 ——
            名称 / 素材 / 缩放 / 偏移都在这里改，下次进游戏生效（点击行为仍在客户端按 id 接线）。</>}
        actions={
          <>
            <Button variant="outline" onClick={() => setFeatureHelp(true)}>
              点击功能对照表
            </Button>
            <Button disabled={!canWrite} onClick={() => { setDraft({ ...EMPTY_CREATE }); setCreating(true); }}>
              新建 NPC
            </Button>
          </>
        }
      />

      <FilterBar onSearch={submitSearch} onReset={resetSearch}>
          <Field width="w-56" label="id / 名称">
              <Input
                value={draftKeyword}
                placeholder="支持模糊匹配"
                onChange={(event) => setDraftKeyword(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === "Enter") submitSearch();
                }}
              />
            </Field>
      </FilterBar>

      <Card
        title="NPC 列表"
        actions={loading ? <Spinner /> : null}
        description={readOnlyHint(canWrite, "修改养成配置")}
      >
        {/* 卡片网格（#1444）：NPC 是带立绘的实体，表格行里预览太小 —— 每张卡左侧大预览、右侧信息 */}
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
          {data?.list.map((item) => (
            <EntityCard
              key={item.id}
              preview={
                item.src ? (
                  <FrameAnimation atlas={item.src} alt={item.label} size={64} />
                ) : (
                  <div className="flex h-16 w-16 shrink-0 items-center justify-center rounded-lg border border-dashed border-line text-[11px] text-ink-6">
                    无素材
                  </div>
                )
              }
              title={item.label}
              subtitle={item.id}
              details={[
                {
                  node: item.src || "未配置，不显示",
                  className: "font-mono text-[11px] text-ink-5",
                  title: item.src,
                },
                {
                  node: (
                    <>
                      ×{item.scaleX} / ×{item.scaleY} · ({item.posX}, {item.posY})
                    </>
                  ),
                  className: "legend-num whitespace-nowrap",
                },
                {
                  node: item.dialog || <span className="text-ink-6">（对话未配置）</span>,
                  title: item.dialog,
                },
              ]}
              footer={formatTime(item.updatedAt)}
              actions={
                <>
                  <Button size="xs" variant="outline" disabled={!canWrite} onClick={() => openEdit(item)}>
                    编辑
                  </Button>
                  <Button size="xs" variant="danger" disabled={!canWrite} onClick={() => setDeleting(item)}>
                    删除
                  </Button>
                </>
              }
            />
          ))}
        </div>

        {!loading && data && data.list.length === 0 ? <EmptyState title="没有匹配的 NPC" description="换个筛选条件试试" /> : null}

        <Pagination page={page} size={size} total={data?.total ?? 0} onChange={setPage} onSizeChange={handleSizeChange} />
      </Card>

      {form ? (
        <Modal
          open
          title={<>编辑 NPC · {editing?.id}</>}
          hint="部分更新：只提交下方字段；对话文案传空串 = 清空。"
          size="md"
          /* Esc 先到编辑弹窗：图片选择器开着时不能让弹窗一起关（改了一半的内容会丢） */
          onClose={() => {
            if (!anyPickerOpen()) closeEdit();
          }}
          footer={<>
            <Button variant="outline" onClick={closeEdit}>
              取消
            </Button>
            <Button disabled={!form.label.trim()} onClick={() => void submitEdit()}>
              保存修改
            </Button>
          </>}
        >
          <Field label="名称">
            <Input value={form.label} onChange={(event) => setForm({ ...form, label: event.target.value })} />
          </Field>
          <IconField
            label="素材目录"
            hint="resources 下的相对路径（图集动画，如 npc/2125）；空串 = 该 NPC 不显示"
            mode="atlas"
            rootDir="npc"
            placeholder="npc/2125"
            value={form.src}
            onChange={(path) => setForm({ ...form, src: path })}
          />
          <Field label="对齐工作台" hint="拖画布调偏移、改数字调缩放；画布上看到的相对关系 = 游戏里摆出来的">
            <SpriteAlignWorkbench
              src={form.src}
              label={form.label}
              value={{ scaleX: form.scaleX, scaleY: form.scaleY, posX: form.posX, posY: form.posY }}
              onChange={(next) => setForm({ ...form, ...next })}
              collider={POINT_COLLIDER}
              hint="蓝虚线 = 客户端节点容器（100×170，底边 = 脚下）；灰虚线 = 名字条 / 精灵区；橙色十字 = 地图点位 = NPC 脚下（碰撞与交互的圆心）；红框 = NPC 障碍碰撞盒（100×60 占立绘最下面，玩家站不进这块）。在画布上拖拽 = 调横向 / 纵向偏移；缩放改数字。对齐时让精灵的「脚」落进红框即可。画布上看到的相对关系 = 游戏里摆出来的。"
            />
          </Field>
          <div className="grid grid-cols-2 gap-3">
            <Field label="横向偏移" hint="像素，0 = 不偏移（±4000）">
              <Input
                type="number"
                step="1"
                value={form.posX}
                onChange={(event) => setForm({ ...form, posX: Number(event.target.value) })}
              />
            </Field>
            <Field label="纵向偏移" hint="像素，0 = 不偏移（±4000）">
              <Input
                type="number"
                step="1"
                value={form.posY}
                onChange={(event) => setForm({ ...form, posY: Number(event.target.value) })}
              />
            </Field>
          </div>
          <Field
            label="点击功能"
            hint="玩家点它时执行的动作；不配 = 打开默认对话。同一功能可以挂在多个 NPC 上（不互斥）"
          >
            <NpcFeaturePickField value={form.feature} onChange={(feature) => setForm({ ...form, feature })} />
          </Field>
          {form.feature === "openDungeon" ? (
            <NpcDungeonField
              value={form.dungeonId}
              dungeons={dungeons}
              onChange={(dungeonId) => setForm({ ...form, dungeonId })}
            />
          ) : null}
          <Field label="对话文案" hint="客户端暂无对话数据形态，先在这里维护（≤2000 字）">
            <TextArea className="min-h-[96px]" maxLength={2000} value={form.dialog} onChange={(event) => setForm({ ...form, dialog: event.target.value })} />
          </Field>
        </Modal>
      ) : null}

      {creating ? (
        <Modal
          open
          title="新建 NPC"
          hint="id 由服务端生成（UUID）；建完在地图管理里放到图上。"
          size="md"
          /* Esc 先到新建弹窗：功能选择器 / 图片选择器开着时不能让弹窗一起关 */
          onClose={() => {
            if (!anyPickerOpen()) setCreating(false);
          }}
          footer={
            <>
              <Button variant="outline" onClick={() => setCreating(false)}>取消</Button>
              <Button
 disabled={!draft.label.trim()}
 onClick={() => void submitCreate()}
              >
                新建
              </Button>
            </>
          }
        >
          <div className="grid grid-cols-2 gap-3">
            <Field label="名称">
              <Input value={draft.label} placeholder="如 称号使者" onChange={(event) => setDraft({ ...draft, label: event.target.value })} />
            </Field>
          </div>
          <IconField
            label="素材目录"
            hint="resources 下的相对路径（图集动画，如 npc/2125）；可留空，建完再补"
            mode="atlas"
            rootDir="npc"
            placeholder="npc/2125"
            value={draft.src ?? ""}
            onChange={(path) => setDraft({ ...draft, src: path })}
          />
          <div className="grid grid-cols-2 gap-3">
            <Field label="横向缩放" hint="0.1~10，缺省 1">
              <Input type="number" step="0.1" min={0.1} max={10} value={draft.scaleX}
                onChange={(event) => setDraft({ ...draft, scaleX: Number(event.target.value) })} />
            </Field>
            <Field label="纵向缩放" hint="0.1~10，缺省 1">
              <Input type="number" step="0.1" min={0.1} max={10} value={draft.scaleY}
                onChange={(event) => setDraft({ ...draft, scaleY: Number(event.target.value) })} />
            </Field>
          </div>
          <Field label="点击功能" hint="缺省「无」= 打开默认对话；同一功能可挂在多个 NPC 上">
            <NpcFeaturePickField value={draft.feature ?? ""} onChange={(feature) => setDraft({ ...draft, feature })} />
          </Field>
          {draft.feature === "openDungeon" ? (
            <NpcDungeonField
              value={draft.dungeonId ?? ""}
              dungeons={dungeons}
              onChange={(dungeonId) => setDraft({ ...draft, dungeonId })}
            />
          ) : null}
          <Field label="对话文案" hint="可留空（≤2000 字）">
            <TextArea className="min-h-[80px]" maxLength={2000} value={draft.dialog} onChange={(event) => setDraft({ ...draft, dialog: event.target.value })} />
          </Field>
        </Modal>
      ) : null}

      {featureHelp ? (
        <Modal
          open
          title="NPC 点击功能对照表"
          hint="「库里的值」是存进 npcs.feature 的英文键，改中文名不会动它；「玩家点开后」是客户端弹窗标题，界面和行为对不上时先按这张表查。"
          size="lg"
          onClose={() => setFeatureHelp(false)}
        >
          <div className="overflow-x-auto">
            <table className={tableClass}>
              <thead className={`${theadClass} sticky top-0 z-10 bg-surface-2`}>
                <tr>
                  <th className={thClass}>库里的值</th>
                  <th className={thClass}>点击功能</th>
                  <th className={thClass}>玩家点开后</th>
                  <th className={thClass}>说明</th>
                </tr>
              </thead>
              <tbody>
                {NPC_FEATURE_GROUPS.map((group) => (
                  <Fragment key={group}>
                    {/* 分组标题行：只影响阅读顺序，不是数据（顺序见 NPC_FEATURE_GROUPS） */}
                    <tr>
                      <td
                        colSpan={4}
                        className="border-b border-gold/10 bg-surface-2/60 px-3 pb-1 pt-3 font-mono text-[10.5px] tracking-[.14em] text-gold"
                      >
                        {group}
                      </td>
                    </tr>
                    {Object.entries(NPC_FEATURE_META)
                      .filter(([, meta]) => meta.group === group)
                      .map(([value, meta]) => (
                        <tr key={value || "none"}>
                          <td className={`${tdClass} font-mono text-[11px] text-gold`}>
                            {value || <span className="text-ink-6">（空串）</span>}
                          </td>
                          <td className={`${tdClass} text-ink-1`}>{meta.label}</td>
                          <td className={tdClass}>{meta.screen}</td>
                          <td className={`${tdClass} whitespace-normal text-ink-4`}>{meta.note}</td>
                        </tr>
                      ))}
                  </Fragment>
                ))}
              </tbody>
            </table>
          </div>
        </Modal>
      ) : null}

      {deleting ? (
        <Modal
          open
          title="删除 NPC"
          hint="有地图点位或任务引用时会被服务端拒绝（提示先去对应页删引用），不会连带删除。"
          size="sm"
          onClose={() => setDeleting(null)}
          footer={
            <>
              <Button variant="outline" onClick={() => setDeleting(null)}>取消</Button>
              <Button variant="danger" onClick={() => void submitDelete()}>确认删除</Button>
            </>
          }
        >
          <p className="text-sm text-ink-2">
            确认删除 NPC「{deleting.id} · {deleting.label}」？此操作不可撤销。
          </p>
        </Modal>
      ) : null}
    </div>
  );
}
