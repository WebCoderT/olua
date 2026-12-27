import { ApiProperty } from "@nestjs/swagger";
import type { ChatCommandDef, ChatCommandParamDef } from "../../../common/constants/chat-commands";

/** 聊天指令的一个参数（管理端「指令配置」浏览页的参数列） */
export class ChatCommandParamDto {
  @ApiProperty({ description: "参数名（如「副本id」）" })
  name: string;

  @ApiProperty({ description: "参数说明" })
  description: string;

  @ApiProperty({ description: "示例（没有则不传）", required: false })
  example?: string;

  static from(def: ChatCommandParamDef): ChatCommandParamDto {
    const dto = new ChatCommandParamDto();
    dto.name = def.name;
    dto.description = def.description;
    if (def.example !== undefined) dto.example = def.example;
    return dto;
  }
}

/**
 * 一条聊天指令的配置（只读浏览）
 *
 * 指令的**行为**在服务端代码里（每条指令一个分支），这张表只是把触发方式、参数与注意事项
 * 列给运营看；没有可改字段。
 */
export class ChatCommandDto {
  @ApiProperty({ description: "指令内部标识（服务端按它分发动作，如 test_dungeon）" })
  key: string;

  @ApiProperty({ description: "指令名称（中文）" })
  label: string;

  @ApiProperty({ description: "触发前缀（聊天正文去掉首尾空白后以它开头即命中）" })
  prefix: string;

  @ApiProperty({ description: "用法（占位形式）" })
  usage: string;

  @ApiProperty({ description: "示例（可直接发在聊天框里）" })
  example: string;

  @ApiProperty({ description: "这条指令做什么" })
  description: string;

  @ApiProperty({ description: "参数清单（无参数为空数组）", type: [ChatCommandParamDto] })
  params: ChatCommandParamDto[];

  @ApiProperty({ description: "是否是测试模式指令（如测试进本不扣每日次数）" })
  testMode: boolean;

  @ApiProperty({ description: "补充说明（逐条）", type: [String] })
  notes: string[];

  static from(def: ChatCommandDef): ChatCommandDto {
    const dto = new ChatCommandDto();
    dto.key = def.key;
    dto.label = def.label;
    dto.prefix = def.prefix;
    dto.usage = def.usage;
    dto.example = def.example;
    dto.description = def.description;
    dto.params = def.params.map((param) => ChatCommandParamDto.from(param));
    dto.testMode = def.testMode;
    dto.notes = [...def.notes];
    return dto;
  }
}

/** 聊天指令配置清单（量小不分页、只读） */
export class ChatCommandListDto {
  @ApiProperty({ description: "全部聊天指令", type: [ChatCommandDto] })
  list: ChatCommandDto[];

  @ApiProperty({ description: "条数" })
  total: number;
}
