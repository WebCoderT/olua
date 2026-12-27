import { useCallback, useEffect, useState } from "react";
import { chatCommandsApi, PERMISSION } from "../api";
import type { ChatCommandList } from "../api";
import { PageHeader } from "../components/PageHeader";
import {
  Badge,
  Button,
  Card,
  EmptyState,
  Notice,
  Spinner,
  tableClass,
  tdClass,
  thClass,
  theadClass,
} from "../components/ui";
import { hasPermission } from "../store/session";

/**
 * 指令配置（聊天指令浏览）
 *
 * 玩家在左下角聊天框发送文字时，服务端会先拿文本去匹配**聊天指令**（`#` 开头的前缀）：
 * 命中就当作指令执行对应动作（不广播、不按聊天频道分流），没命中才照常走聊天。
 *
 * 这一页是**只读浏览**：指令的行为写在服务端代码里，这里只是把当前可用的指令清单、
 * 触发格式、参数与注意事项列出来（服务端 `GET /admin/chat-commands`，与匹配侧共用同一份
 * 常量 `common/constants/chat-commands.ts`），方便运营 / 测试知道有哪些指令、怎么发，
 * 不必翻代码。
 *
 * 当前只有一条测试指令：`#test_dungeon:<副本id>` —— 测试进入指定 id 的副本，走正常副本流程，
 * 只是测试模式不计每日次数。
 *
 * ```
 * __UI_CAPTURE__（截图清单 —— 截图工具按 id 逐状态出图，供人眼审；纪律：显示效果不写断言）
 *   loading      初始加载：读取中
 *   empty        空数据：EmptyState 文案完整
 *   filled       有数据：指令表格、模式徽章齐全
 * ```
 */
export function ChatCommandsPage() {
  const canRead = hasPermission(PERMISSION.GAME_CONFIG_READ);
  const [data, setData] = useState<ChatCommandList | null>(null);
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      setData(await chatCommandsApi.list());
    } catch {
      /* 错误已由请求层统一提示 */
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!canRead) return;
    void load();
  }, [canRead, load]);

  if (!canRead) {
    return (
      <EmptyState
        title="没有访问权限"
        description="当前管理员角色无法查看指令配置，请联系超级管理员。"
      />
    );
  }

  if (loading && data === null) {
    return (
      <div className="flex items-center gap-2 text-sm text-ink-4">
        <Spinner /> 正在读取指令配置…
      </div>
    );
  }

  const list = data?.list ?? [];

  return (
    <div className="flex flex-col gap-5">
      <PageHeader
        title="指令配置"
        description={
          <>
            聊天框里发送以 <code>#</code> 开头的特定文本时，服务端先匹配是不是聊天指令：
            命中即执行对应动作（不会作为聊天内容广播），没命中才照常走聊天。这里只读浏览当前可用的指令清单。
          </>
        }
        actions={
          <Button variant="outline" loading={loading} onClick={() => void load()}>
            刷新
          </Button>
        }
      />

      <Notice tone="muted">
        当前只有一条测试指令：在左下角聊天框发送 <code>#test_dungeon:&lt;副本id&gt;</code>，可测试进入对应
        id 的副本 —— 走正常副本流程（等级门槛、单人 / 组队、复用场次、通关判定与奖励），只是测试模式不计每日次数。
        指令文本不会出现在聊天记录里，也不会广播给别人。
      </Notice>

      <Card
        title="指令清单"
        description={`${data?.total ?? 0} 条 · 行为在服务端代码里，本页只读`}
        actions={loading ? <Spinner /> : null}
      >
        {list.length === 0 ? (
          <EmptyState title="还没有聊天指令" description="服务端清单为空：先确认服务端已启动并带上了指令配置。" />
        ) : (
          <div className="overflow-x-auto">
            <table className={tableClass}>
              <thead className={theadClass}>
                <tr>
                  <th className={thClass}>指令</th>
                  <th className={thClass}>触发格式</th>
                  <th className={thClass}>说明</th>
                  <th className={thClass}>参数</th>
                  <th className={thClass}>示例</th>
                  <th className={thClass}>模式</th>
                </tr>
              </thead>
              <tbody>
                {list.map((command) => (
                  <tr key={command.key} className={tdClass}>
                    <td className={tdClass}>
                      <div className="text-ink-2">{command.label}</div>
                      <div className="font-mono text-[11px] text-ink-5">{command.key}</div>
                    </td>
                    <td className={tdClass}>
                      <code className="font-mono text-ink-3">{command.usage}</code>
                      <div className="mt-1 font-mono text-[11px] text-ink-5">前缀 {command.prefix}</div>
                    </td>
                    <td className={`${tdClass} max-w-md`}>
                      <p className="text-ink-3">{command.description}</p>
                      {command.notes.length > 0 ? (
                        <ul className="mt-1 list-disc space-y-0.5 pl-4 text-[11.5px] text-ink-5">
                          {command.notes.map((note, index) => (
                            <li key={index}>{note}</li>
                          ))}
                        </ul>
                      ) : null}
                    </td>
                    <td className={tdClass}>
                      {command.params.length === 0 ? (
                        <span className="text-ink-5">无参数</span>
                      ) : (
                        <ul className="space-y-1">
                          {command.params.map((param) => (
                            <li key={param.name}>
                              <span className="font-mono text-ink-3">{param.name}</span>
                              <span className="text-ink-5">：{param.description}</span>
                              {param.example ? (
                                <span className="text-ink-6">（如 {param.example}）</span>
                              ) : null}
                            </li>
                          ))}
                        </ul>
                      )}
                    </td>
                    <td className={tdClass}>
                      <code className="font-mono text-[11.5px] text-ink-3">{command.example}</code>
                    </td>
                    <td className={tdClass}>
                      <Badge tone={command.testMode ? "warn" : "jade"}>
                        {command.testMode ? "测试模式" : "正式模式"}
                      </Badge>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
    </div>
  );
}
