/**
 * 聊天指令（聊天框里发送以 `#` 开头的特定文本，服务端拦截后执行对应动作）
 *
 * ## 为什么是一份静态常量，而不是配置表
 *
 * 每条指令的**行为**都写在服务端代码里（拿参数 → 调对应业务服务）；这里只是把「有哪些
 * 指令、怎么触发、参数是什么、注意什么」收成一份显式清单，供两处读同一份：
 * - 实时进程的 `ChatService` 做文本匹配（`matchChatCommand`）；
 * - 管理端「指令配置」浏览页通过 `GET /admin/chat-commands` 展示（只读，改不了行为）。
 *
 * 匹配规则：正文**去掉首尾空白后**以某条指令的 `prefix` 开头即命中，`prefix` 之后剩下的
 * 部分就是参数原文（再交给各指令自己解析）。没命中任何指令的文本照常走聊天广播。
 * 命中指令的消息**不会**作为聊天内容广播 —— 它是指令，不是发言。
 */
export const CHAT_COMMAND_KEYS = {
  /** 测试进入指定 id 的副本（测试模式：不扣每日次数） */
  TEST_DUNGEON: "test_dungeon",
} as const;
export type ChatCommandKey = (typeof CHAT_COMMAND_KEYS)[keyof typeof CHAT_COMMAND_KEYS];

/** 指令的一个参数（管理端浏览页的参数列） */
export interface ChatCommandParamDef {
  name: string;
  description: string;
  example?: string;
}

/** 一条聊天指令的定义 */
export interface ChatCommandDef {
  /** 服务端内部标识（分发执行动作按它 switch） */
  key: ChatCommandKey;
  /** 中文名（管理端列表用） */
  label: string;
  /** 触发前缀（聊天正文去掉首尾空白后以它开头即命中） */
  prefix: string;
  /** 用法写法（给玩家看的占位形式） */
  usage: string;
  /** 示例（可直接复制到聊天框发送） */
  example: string;
  /** 这条指令做什么 */
  description: string;
  /** 参数说明（没有参数为空数组） */
  params: ChatCommandParamDef[];
  /** 是否是测试模式指令（例如测试进本不扣每日次数） */
  testMode: boolean;
  /** 补充说明（逐条） */
  notes: string[];
}

/** 全部聊天指令（当前只有一条：#test_dungeon:<副本id>） */
export const CHAT_COMMANDS: readonly ChatCommandDef[] = [
  {
    key: CHAT_COMMAND_KEYS.TEST_DUNGEON,
    label: "测试进入副本",
    prefix: "#test_dungeon:",
    usage: "#test_dungeon:<副本id>",
    example: "#test_dungeon:0b0f5f0e-4b1a-4a3b-9b0d-3f1a2b3c4d5e",
    description:
      "测试进入指定 id 的副本定义：走正常副本流程（等级门槛 / 单人组队 / 复用未收场场次 / 通关判定与发奖），" +
      "只是为测试模式，不计入每日次数。",
    params: [
      {
        name: "副本id",
        description: "目标副本的行 id（UUID，管理端「副本配置」列表里的 id）",
        example: "0b0f5f0e-4b1a-4a3b-9b0d-3f1a2b3c4d5e",
      },
    ],
    testMode: true,
    notes: [
      "测试模式：不检查每日次数、也不扣次数（每日次数上限用完或为 0 都不影响）",
      "其余与正常进本一致：等级门槛、单人 / 组队要求、复用未收场的场次、通关要求与通关奖励",
      "命中的消息会被当作指令消费，不会作为聊天内容广播给其他玩家",
      "任意聊天频道输入都会生效（频道只影响普通聊天的收件人，不影响指令匹配）",
    ],
  },
];

/** 一次指令匹配结果：命中的指令 + 前缀之后的参数原文（可能为空串，由执行方校验） */
export interface ChatCommandMatch {
  command: ChatCommandDef;
  arg: string;
}

/**
 * 文本是否命中某条聊天指令（没命中返回 null，照常当普通聊天处理）
 *
 * 只认登记在 `CHAT_COMMANDS` 里的前缀：`#test_dungeon:` 命中，`#test_dungeon` 不命中
 * （缺冒号与参数不是合法写法，按普通聊天发出去）。
 */
export function matchChatCommand(text: string): ChatCommandMatch | null {
  const trimmed = text.trim();
  if (!trimmed.startsWith("#")) return null;
  for (const command of CHAT_COMMANDS) {
    if (trimmed.startsWith(command.prefix)) {
      return { command, arg: trimmed.slice(command.prefix.length).trim() };
    }
  }
  return null;
}
