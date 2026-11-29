import { useCallback, useEffect, useState } from "react";
import { formatTime, PERMISSION, soulAnimation, soulsApi } from "../api";
import type { PageResult, Soul } from "../api";
import { EntityCard } from "../components/EntityCard";
import { GameConfigDialog } from "../components/GameConfigDialog";
import { FrameAnimation } from "../components/FrameAnimation";
import type { GameConfigFormValue } from "../components/GameConfigDialog";
import { GameGrowthListDialog } from "../components/GameGrowthListDialog";
import { Pagination } from "../components/Pagination";
import { Button, Card, EmptyState, Input, Spinner, Field } from "../components/ui";
import { hasPermission } from "../store/session";
import { toastSuccess } from "../store/toast";
import { FeatureNpcBindingCard } from "../components/FeatureNpcBindingCard";
import { PageHeader } from "../components/PageHeader";

/** 属性摘要（列表列太窄，只报几个关键数；完整数值在编辑弹窗里） */
function attributeSummary(item: Soul): string {
  const a = item.attributes;
  return `生命 ${a.maxHp} · 魔攻 ${a.magicAttack.min}~${a.magicAttack.max} · 魔防 ${a.magicDefense.min}~${a.magicDefense.max}`;
}

/**
 * 战魂配置管理
 *
 * 与称号页同构：等级（阶）序列固定（1..37，客户端配置 seed 落库），只有编辑、
 * 没有新建 / 删除；写操作要 `gameConfig:write`。战魂没有获得渠道概念
 * （获取走玩法），所以比称号页少一列与一个下拉。
 *
 * 成长列表（升级链：拖动排序 + 行内改消耗）以弹窗形式打开（#239），不在页面上常驻；
 * 升级消耗只在成长列表里显示和修改（#234 口径）。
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
  const [dialogOpen, setDialogOpen] = useState(false);
  const [growthOpen, setGrowthOpen] = useState(false);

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

  const submitDialog = async (value: GameConfigFormValue): Promise<boolean> => {
    if (!editing) return false;
    try {
      await soulsApi.update(String(editing.level), {
        label: value.label,
        description: value.description,
        animation: value.animation,
        animationFrameRate: value.animationFrameRate,
        // 弹窗没有价格输入：原样带回当前值，价格唯一修改口在成长列表（#234）
        bindGold: editing.bindGold,
        attributes: value.attributes,
      });
      toastSuccess(`战魂「${value.label}」已更新`);
      setDialogOpen(false);
      setEditing(null);
      await load();
      return true;
    } catch {
      return false;
    }
  };

  return (
    <div className="flex flex-col gap-4">
      <PageHeader
        title="战魂配置"
        description={<>阶数序列固定（1..37），只可编辑、不可新增 / 删除；属性加成随阶递增。
            升级消耗在「战魂成长列表」弹窗里显示和修改。</>}
        actions={<>
          <Button variant="outline" onClick={() => setGrowthOpen(true)}>
            战魂成长列表
          </Button>
        </>}
      />

      <FeatureNpcBindingCard feature="soul" />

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
              preview={<FrameAnimation atlas={soulAnimation(item.level)} alt={item.label} size={64} />}
              title={item.label}
              subtitle={`阶 ${item.level}`}
              details={[
                { node: item.description || <span className="text-ink-6">（描述未配置）</span>, title: item.description },
                { node: attributeSummary(item) },
              ]}
              footer={formatTime(item.updatedAt)}
              actions={
                <Button
                  variant="outline"
                  className="px-2.5 py-1 text-xs"
                  disabled={!canWrite}
                  onClick={() => {
                    setEditing(item);
                    setDialogOpen(true);
                  }}
                >
                  编辑
                </Button>
              }
            />
          ))}
        </div>

        {!loading && data && data.list.length === 0 ? <EmptyState title="没有匹配的战魂" description="换个关键字试试" /> : null}

        <Pagination page={page} size={size} total={data?.total ?? 0} onChange={setPage} onSizeChange={handleSizeChange} />
      </Card>

      <GameConfigDialog
        kind="soul"
        open={dialogOpen}
        initial={editing}
        onCancel={() => {
          setDialogOpen(false);
          setEditing(null);
        }}
        onSubmit={submitDialog}
      />

      <GameGrowthListDialog kind="soul" open={growthOpen} canWrite={canWrite} onClose={() => setGrowthOpen(false)} />
    </div>
  );
}
