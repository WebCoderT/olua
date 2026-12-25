import { useCallback, useEffect, useMemo, useState } from "react";
import { ACQUIRE_CHANNEL_LABELS, formatTime, PERMISSION, refreshGameData, titlesApi } from "../api";
import type { PageResult, Title, TitleQuery } from "../api";
import { EntityCard } from "../components/EntityCard";
import { AttributeStats } from "../components/AttributeStats";
import { GameConfigDialog } from "../components/GameConfigDialog";
import { ItemCostSummary, useItemOptions } from "../components/ItemCostEditor";
import { ConfirmDialog } from "../components/ConfirmDialog";
import { FrameAnimation } from "../components/FrameAnimation";
import type { GameConfigFormValue } from "../components/GameConfigDialog";
import { GameGrowthListDialog } from "../components/GameGrowthListDialog";
import { Pagination } from "../components/Pagination";
import { Badge, Button, Card, EmptyState, Input, Select, Spinner, Field } from "../components/ui";
import { hasPermission } from "../store/session";
import { toastSuccess } from "../store/toast";
import { PageHeader } from "../components/PageHeader";

/** 渠道徽章配色：可升级的绿、赠送的蓝、暂不放出的灰 */
const CHANNEL_TONE: Record<string, "jade" | "gold" | "warn" | "muted"> = {
  upgrade: "jade",
  grant: "gold",
  /** 贵族等级赠送（#1974）：与贵族档真关联同源，琥珀色与「系统赠送」区分 */
  noble: "warn",
  unavailable: "muted",
};

/**
 * 称号配置管理（养成配置第一页）
 *
 * #1727 起**没有等级号**了：行 id 由服务端分配（`max(id)+1`），运营只写「叫什么、长什么样、
 * 给什么属性」。档位的先后完全由成长列表的 `upgrade_order` 决定，页面不再展示任何编号。
 * 可新建 / 编辑 / 删除。写操作要 `gameConfig:write`，只读观察员能看不能改；
 * 越权会被服务端拦成 403 / 30006。
 *
 * **获得渠道与升级链的做法不变**：渠道仍是三个枚举，只有 `upgrade` 的行进成长列表；
 * 新建时选 upgrade 自动追加到列表尾，之后顺序只能拖成长列表。
 *
 * 成长列表（升级链：拖动排序 + 行内改价）以弹窗形式打开（#239），不在页面上常驻。
 *
 * **卡片里八项属性全摆出来**（#1733）：原来的三项摘要省掉的恰好是对比重心（魔攻魔防、道攻道防、
 * 回血），要对比就得逐个点开编辑弹窗 —— 而弹窗是整份替换的编辑态，一次只能看一个。
 */
export function TitlesPage() {
  const canWrite = hasPermission(PERMISSION.GAME_CONFIG_WRITE);
  const [draft, setDraft] = useState({ keyword: "", channel: "" });
  const [query, setQuery] = useState({ keyword: "", channel: "" });
  const [page, setPage] = useState(1);
  const [size, setSize] = useState(10);
  const [data, setData] = useState<PageResult<Title> | null>(null);
  const [loading, setLoading] = useState(true);
  const [editing, setEditing] = useState<Title | null>(null);
  const [dialogMode, setDialogMode] = useState<"create" | "edit">("edit");
  const [dialogOpen, setDialogOpen] = useState(false);
  const [growthOpen, setGrowthOpen] = useState(false);
  const [deleting, setDeleting] = useState<Title | null>(null);
  const [deleteLoading, setDeleteLoading] = useState(false);
  /** 物品可视化候选：只取后台「物品配置」(items 表) 里真实存在的行（卡片摘要用名称 / 图标） */
  const itemOptions = useItemOptions();
  const itemById = useMemo(() => new Map(itemOptions.map((option) => [option.id, option])), [itemOptions]);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      setData(
        await titlesApi.list({
          page,
          size,
          keyword: query.keyword || undefined,
          acquireChannel: (query.channel || undefined) as TitleQuery["acquireChannel"],
        }),
      );
    } catch {
      /* 错误已由请求层统一提示 */
    } finally {
      setLoading(false);
    }
  }, [page, size, query]);

  useEffect(() => {
    void load();
  }, [load]);

  const submitSearch = () => {
    setPage(1);
    setQuery({ keyword: draft.keyword.trim(), channel: draft.channel });
  };

  const resetSearch = () => {
    setDraft({ keyword: "", channel: "" });
    setPage(1);
    setQuery({ keyword: "", channel: "" });
  };

  /** 每页条数变化：回第一页再拉（条数变了页码语义也变了） */
  const handleSizeChange = (next: number) => {
    setSize(next);
    setPage(1);
  };

  /**
   * 弹窗提交：新建走 `POST`（不带编号，服务端分配 id），编辑走 `PATCH`（部分更新；属性整份替换）
   *
   * 新建时**不带 `bindGold`**：弹窗没有价格输入，价格从 0 起，之后在成长列表里改（#232）。
   * 渠道照旧提交：选 `upgrade` 时服务端自动追加到成长列表尾。
   */
  const submitDialog = async (value: GameConfigFormValue): Promise<boolean> => {
    try {
      if (dialogMode === "create") {
        await titlesApi.create({
          label: value.label,
          description: value.description,
          animation: value.animation,
          animationFrameRate: value.animationFrameRate,
          acquireChannel: value.acquireChannel as Title["acquireChannel"],
          bindGold: value.bindGold ?? 0,
          costs: value.costs ?? [],
          attributes: value.attributes,
          iconDisplay: value.iconDisplay,
        });
        toastSuccess(`称号「${value.label}」已新建`);
      } else {
        if (!editing) return false;
        await titlesApi.update(String(editing.id), {
          label: value.label,
          description: value.description,
          animation: value.animation,
          animationFrameRate: value.animationFrameRate,
          // 升级消耗（绑定元宝 + 所需道具）在编辑弹窗里直接配置（#2379）
          bindGold: value.bindGold ?? editing.bindGold,
          costs: value.costs ?? editing.costs,
          acquireChannel: value.acquireChannel as Title["acquireChannel"],
          attributes: value.attributes,
          iconDisplay: value.iconDisplay,
        });
        toastSuccess(`称号「${value.label}」已更新`);
      }
      setDialogOpen(false);
      setEditing(null);
      await load();
      // 角色详情页的档位阶梯读的是这份快照（新档不重拉就够不着）
      void refreshGameData();
      return true;
    } catch {
      return false;
    }
  };

  /** 删除一级：只删配置行，不碰玩家存档（服务端口径） */
  const confirmDelete = async () => {
    if (!deleting) return;
    setDeleteLoading(true);
    try {
      await titlesApi.remove(String(deleting.id));
      toastSuccess(`称号「${deleting.label}」已删除`);
      setDeleting(null);
      await load();
      // 删掉的档要从档位阶梯里消失（否则角色详情页还能选到一个不存在的档）
      void refreshGameData();
    } catch {
      /* 错误已由请求层统一提示 */
    } finally {
      setDeleteLoading(false);
    }
  };

  return (
    <div className="flex flex-col gap-4">
      <PageHeader
        title="称号配置"
        description={<>档位由运营维护：可新建 / 删除，编号由系统分配、不用填。获得渠道默认「无法获取」，由运营逐个开放（系统赠送的发放逻辑暂未实现）；
            只有「称号升级」渠道的档进成长列表，顺序在「称号成长列表」弹窗里拖拽决定；升级消耗（绑定元宝）+ 所需物品道具在编辑弹窗里配置，卡片在「编辑」左侧显示摘要。</>}
        actions={<>
          <Button variant="outline" onClick={() => setGrowthOpen(true)}>
            称号成长列表
          </Button>
          <Button
            disabled={!canWrite}
            onClick={() => {
              setEditing(null);
              setDialogMode("create");
              setDialogOpen(true);
            }}
          >
            新建称号
          </Button>
        </>}
      />

      <Card>
        <div className="flex flex-wrap items-end gap-2">
          <Field width="w-56" label="名称 / 描述">
              <Input
                value={draft.keyword}
                placeholder="支持模糊匹配"
                onChange={(event) => setDraft({ ...draft, keyword: event.target.value })}
                onKeyDown={(event) => {
                  if (event.key === "Enter") submitSearch();
                }}
              />
            </Field>
          <Field width="w-36" label="获得渠道">
              <Select value={draft.channel} onChange={(event) => setDraft({ ...draft, channel: event.target.value })}>
                <option value="">全部</option>
                {Object.entries(ACQUIRE_CHANNEL_LABELS).map(([value, text]) => (
                  <option key={value} value={value}>
                    {text}
                  </option>
                ))}
              </Select>
            </Field>
          <Button onClick={submitSearch}>查询</Button>
          <Button variant="outline" onClick={resetSearch}>
            重置
          </Button>
        </div>
      </Card>

      <Card
        title="称号列表"
        actions={loading ? <Spinner /> : null}
        description={canWrite ? undefined : "当前角色没有「修改养成配置」权限，列表只读。"}
      >
        {/* 卡片网格（#1444）：称号带立绘动画，表格行里预览太小 */}
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
          {data?.list.map((item) => (
            <EntityCard
              key={item.id}
              preview={<FrameAnimation atlas={item.animation} alt={item.label} size={64} />}
              title={item.label}
              badge={
                <Badge tone={CHANNEL_TONE[item.acquireChannel] ?? "muted"}>
                  {ACQUIRE_CHANNEL_LABELS[item.acquireChannel] ?? item.acquireChannel}
                </Badge>
              }
              details={[
                { node: item.description || <span className="text-ink-6">（描述未配置）</span>, title: item.description },
              ]}
              body={<AttributeStats attributes={item.attributes} className="gap-y-0.5" />}
              footer={formatTime(item.updatedAt)}
              actions={
                <>
                  <ItemCostSummary bindGold={item.bindGold} costs={item.costs ?? []} itemById={itemById} title="升级消耗" />
                  <Button
                    variant="outline"
                    className="px-2.5 py-1 text-xs"
                    disabled={!canWrite}
                    onClick={() => {
                      setEditing(item);
                      setDialogMode("edit");
                      setDialogOpen(true);
                    }}
                  >
                    编辑
                  </Button>
                  <Button
                    variant="danger"
                    className="px-2.5 py-1 text-xs"
                    disabled={!canWrite}
                    onClick={() => setDeleting(item)}
                  >
                    删除
                  </Button>
                </>
              }
            />
          ))}
        </div>

        {!loading && data && data.list.length === 0 ? <EmptyState title="没有匹配的称号" description="换个筛选条件试试" /> : null}

        <Pagination page={page} size={size} total={data?.total ?? 0} onChange={setPage} onSizeChange={handleSizeChange} />
      </Card>

      <GameConfigDialog
        kind="title"
        mode={dialogMode}
        open={dialogOpen}
        initial={editing}
        onCancel={() => {
          setDialogOpen(false);
          setEditing(null);
        }}
        onSubmit={submitDialog}
      />

      <GameGrowthListDialog open={growthOpen} canWrite={canWrite} onClose={() => setGrowthOpen(false)} />

      <ConfirmDialog
        open={deleting !== null}
        title={deleting ? `删除称号「${deleting.label}」？` : "删除称号？"}
        description={
          deleting
            ? `会删掉「${deleting.label}」这一行配置；若是「称号升级」渠道，成长列表也会少一档。` +
              "已经升到这一级的玩家会停在空档：属性按查不到跳过（没有这份加成），续升会被拒 —— " +
              "先到角色详情页把档位改到相邻级，再删。"
            : undefined
        }
        confirmText="确认删除"
        loading={deleteLoading}
        onConfirm={() => void confirmDelete()}
        onCancel={() => {
          if (!deleteLoading) setDeleting(null);
        }}
      />
    </div>
  );
}
