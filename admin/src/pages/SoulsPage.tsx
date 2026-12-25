import { useCallback, useEffect, useMemo, useState } from "react";
import { formatTime, PERMISSION, refreshGameData, soulsApi } from "../api";
import type { PageResult, Soul } from "../api";
import { EntityCard } from "../components/EntityCard";
import { GameConfigDialog } from "../components/GameConfigDialog";
import { ItemCostSummary, useItemOptions } from "../components/ItemCostEditor";
import { ConfirmDialog } from "../components/ConfirmDialog";
import { FrameAnimation } from "../components/FrameAnimation";
import type { GameConfigFormValue } from "../components/GameConfigDialog";
import { Pagination } from "../components/Pagination";
import { Button, Card, EmptyState, Input, Spinner, Field } from "../components/ui";
import { hasPermission } from "../store/session";
import { toastSuccess } from "../store/toast";
import { PageHeader } from "../components/PageHeader";

/** 属性摘要（列表列太窄，只报几个关键数；完整数值在编辑弹窗里） */
function attributeSummary(item: Soul): string {
  const a = item.attributes;
  return `生命 ${a.maxHp} · 魔攻 ${a.magicAttack.min}~${a.magicAttack.max} · 魔防 ${a.magicDefense.min}~${a.magicDefense.max}`;
}

/**
 * 战魂配置管理
 *
 * 与军衔页同口径：**没有成长列表**，列表按阶数升序，升级链就是阶数顺序。
 * 可新建 / 编辑 / 删除（#1643 起阶数由运营手填，不再是固定序列），写操作要 `gameConfig:write`。
 * 战魂没有获得渠道概念（逐阶购买，渠道语义就是升级本身），所以比称号页少一列与一个下拉。
 *
 * 升级消耗（绑定元宝 + 所需物品道具）在编辑弹窗里直接配置，卡片在「编辑」左侧显示摘要（#2379）。
 */
export function SoulsPage() {
  const canWrite = hasPermission(PERMISSION.GAME_CONFIG_WRITE);
  const [keyword, setKeyword] = useState("");
  const [query, setQuery] = useState("");
  const [page, setPage] = useState(1);
  const [size, setSize] = useState(10);
  const [data, setData] = useState<PageResult<Soul> | null>(null);
  const [loading, setLoading] = useState(true);
  const [editing, setEditing] = useState<Soul | null>(null);
  const [dialogMode, setDialogMode] = useState<"create" | "edit">("edit");
  const [dialogOpen, setDialogOpen] = useState(false);
  const [deleting, setDeleting] = useState<Soul | null>(null);
  const [deleteLoading, setDeleteLoading] = useState(false);
  /** 物品可视化候选：只取后台「物品配置」(items 表) 里真实存在的行（卡片摘要用名称 / 图标） */
  const itemOptions = useItemOptions();
  const itemById = useMemo(() => new Map(itemOptions.map((option) => [option.id, option])), [itemOptions]);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      setData(await soulsApi.list({ page, size, keyword: query || undefined }));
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
    setQuery(keyword.trim());
  };

  /** 每页条数变化：回第一页再拉（条数变了页码语义也变了） */
  const handleSizeChange = (next: number) => {
    setSize(next);
    setPage(1);
  };

  /**
   * 弹窗提交：新建走 `POST`（阶数手填），编辑走 `PATCH`（部分更新）
   *
   * 升级消耗（绑定元宝 + 所需物品道具）都在编辑弹窗里直接配置（#2379），随表单整份提交。
   */
  const submitDialog = async (value: GameConfigFormValue): Promise<boolean> => {
    try {
      if (dialogMode === "create") {
        await soulsApi.create({
          level: value.level,
          label: value.label,
          description: value.description,
          animation: value.animation,
          animationFrameRate: value.animationFrameRate,
          bindGold: value.bindGold ?? 0,
          costs: value.costs ?? [],
          attributes: value.attributes,
        });
        toastSuccess(`战魂 ${value.level} 阶「${value.label}」已新建`);
      } else {
        if (!editing) return false;
        await soulsApi.update(String(editing.level), {
          label: value.label,
          description: value.description,
          animation: value.animation,
          animationFrameRate: value.animationFrameRate,
          // 升级消耗（绑定元宝 + 所需道具）在编辑弹窗里直接配置（#2379）
          bindGold: value.bindGold ?? editing.bindGold,
          costs: value.costs ?? editing.costs,
          attributes: value.attributes,
        });
        toastSuccess(`战魂「${value.label}」已更新`);
      }
      setDialogOpen(false);
      setEditing(null);
      await load();
      // 角色详情页的档位阶梯读的是这份快照（等级号是手填的，新阶不重拉就够不着）
      void refreshGameData();
      return true;
    } catch {
      return false;
    }
  };

  /** 删除一阶：只删配置行，不碰玩家存档（服务端口径） */
  const confirmDelete = async () => {
    if (!deleting) return;
    setDeleteLoading(true);
    try {
      await soulsApi.remove(String(deleting.level));
      toastSuccess(`战魂「${deleting.label}」已删除`);
      setDeleting(null);
      await load();
      // 删掉的阶要从档位阶梯里消失（否则角色详情页还能选到一个不存在的阶）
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
        title="战魂配置"
        description={<>阶数由运营维护：可新建 / 删除，列表按阶升序（与军衔同口径，无成长列表）。属性加成随阶递增；
            升级消耗（绑定元宝）+ 所需物品道具在编辑弹窗里配置，卡片在「编辑」左侧显示摘要。</>}
        actions={
          <Button
            disabled={!canWrite}
            onClick={() => {
              setEditing(null);
              setDialogMode("create");
              setDialogOpen(true);
            }}
          >
            新建战魂
          </Button>
        }
      />

      <Card>
        <div className="flex flex-wrap items-end gap-2">
          <Field width="w-56" label="名称 / 描述">
              <Input
                value={keyword}
                placeholder="支持模糊匹配"
                onChange={(event) => setKeyword(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === "Enter") submitSearch();
                }}
              />
            </Field>
          <Button onClick={submitSearch}>查询</Button>
          <Button
            variant="outline"
            onClick={() => {
              setKeyword("");
              setPage(1);
              setQuery("");
            }}
          >
            重置
          </Button>
        </div>
      </Card>

      <Card
        title="战魂列表"
        actions={loading ? <Spinner /> : null}
        description={canWrite ? undefined : "当前角色没有「修改养成配置」权限，列表只读。"}
      >
        {/* 卡片网格（#1444）：战魂带立绘动画，表格行里预览太小 */}
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
          {data?.list.map((item) => (
            <EntityCard
              key={item.level}
              preview={<FrameAnimation atlas={item.animation} alt={item.label} size={64} />}
              title={item.label}
              subtitle={`阶 ${item.level}`}
              details={[
                { node: item.description || <span className="text-ink-6">（描述未配置）</span>, title: item.description },
                { node: attributeSummary(item) },
              ]}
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

        {!loading && data && data.list.length === 0 ? <EmptyState title="没有匹配的战魂" description="换个关键字试试" /> : null}

        <Pagination page={page} size={size} total={data?.total ?? 0} onChange={setPage} onSizeChange={handleSizeChange} />
      </Card>

      <GameConfigDialog
        kind="soul"
        mode={dialogMode}
        open={dialogOpen}
        initial={editing}
        onCancel={() => {
          setDialogOpen(false);
          setEditing(null);
        }}
        onSubmit={submitDialog}
      />

      <ConfirmDialog
        open={deleting !== null}
        title={deleting ? `删除战魂「${deleting.label}」？` : "删除战魂？"}
        description={
          deleting
            ? `会删掉 ${deleting.level} 阶这一行配置，升级链随之少一阶。已经升到这一阶的玩家会停在空档：` +
              "属性按查不到跳过（没有这份加成），续升会被拒 —— 先到角色详情页把档位改到相邻阶，再删。"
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
