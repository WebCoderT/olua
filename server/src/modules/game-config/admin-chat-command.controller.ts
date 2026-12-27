import { Controller, Get } from "@nestjs/common";
import { ApiDataResponse } from "../../common/decorators/api-data-response.decorator";
import { ApiAdminDoc } from "../../common/decorators/api-doc.decorator";
import { ApiAudience } from "../../common/decorators/audience.decorator";
import { Permission } from "../../common/constants/permission";
import { CHAT_COMMANDS } from "../../common/constants/chat-commands";
import { ChatCommandDto, ChatCommandListDto } from "./dto/chat-command.dto";

/**
 * 管理端 · 聊天指令配置（只读浏览）
 *
 * 聊天框里发送以 `#` 开头的文本，实时进程的 `ChatService` 先拿 `CHAT_COMMANDS` 匹配：
 * 命中就**不广播**，改由服务端执行对应动作（当前只有一条 `#test_dungeon:<副本id>`：
 * 测试进入指定副本，测试模式不扣每日次数）。
 *
 * 指令的行为写在服务端代码里，所以这里只有读口、没有写口 —— 页面列出指令清单、触发格式、
 * 参数与注意事项，避免运营 / 测试靠翻代码才知道有哪些指令。清单与执行侧共用同一份常量
 * （`common/constants/chat-commands.ts`），不会出现「页面有、实际不认」的漂移。
 */
@ApiAudience("admin")
@Controller("admin/chat-commands")
export class AdminChatCommandController {
  @Get()
  @ApiAdminDoc({
    operationId: "adminChatCommand.list",
    summary: "聊天指令配置列表（只读）",
    description:
      "清单与服务端匹配用同一份常量（`common/constants/chat-commands.ts`），量小不分页。\n\n" +
      "- `prefix`：触发前缀 —— 聊天正文去掉首尾空白后以它开头即命中；\n" +
      "- `usage` / `example`：用法与可直接发送的示例；\n" +
      "- `params`：参数名 / 说明 / 示例；\n" +
      "- `testMode`：是否是测试模式指令（例如测试进本不扣每日次数）；\n" +
      "- `notes`：补充说明（不广播、生效频道等）。\n\n" +
      "命中指令的消息不会作为聊天内容广播；没命中的文本照常走聊天。",
    permissions: [Permission.GAME_CONFIG_READ],
  })
  @ApiDataResponse(ChatCommandListDto, { description: "指令清单（list/total）" })
  list(): ChatCommandListDto {
    const list = CHAT_COMMANDS.map((command) => ChatCommandDto.from(command));
    return { list, total: list.length };
  }
}
