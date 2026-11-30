import { Body, Controller, Get, Param, Patch, Post } from "@nestjs/common";
import { ApiParam } from "@nestjs/swagger";
import { ApiDataResponse } from "../../common/decorators/api-data-response.decorator";
import { ApiAdminDoc } from "../../common/decorators/api-doc.decorator";
import { ApiAudience } from "../../common/decorators/audience.decorator";
import { AuditTarget } from "../../common/decorators/audit-target.decorator";
import { Permission } from "../../common/constants/permission";
import { GameConfigService } from "./game-config.service";
import {
  CreateEquipmentSlotDto,
  EquipmentMetaDto,
  EquipmentSlotDto,
  EQUIPMENT_SLOT_KEYS,
  UpdateEquipmentMetaDto,
  UpdateEquipmentSlotDto,
} from "./dto/equipment.dto";

/**
 * 管理端 · 装备槽位与规则（#603 第九域）
 *
 * 这两样以前写在客户端 `configs/equipments` / `configs/growth` 里：
 * - **槽位表**（13 行）：角色弹窗的槽位名与底图、背包「一键整理」的部位序；
 * - **规则**（单行）：前后缀倍率 / 文案 / 回收价曲线。
 *
 * 现在客户端两者都是空运行时表，进游戏由 `GET /game-config` 快照整表重建，
 * 改这里就是改全服（回收价曲线同时影响「背包一键回收」与服务端卖装备结算）。
 *
 * **槽位没有删除**（key 集是客户端的部位枚举，删掉等于让那一栏永远空着），
 * 但**可以新建**（#1604：启动不再补行，空库靠这一条逐行建起来，key 只许取枚举值）。
 * 规则恒为单行（id = 1，没有行时读作 0 档）。写操作带 `@AuditTarget("equipment")`。
 */
@ApiAudience("admin")
@Controller("admin")
export class AdminEquipmentRulesController {
  constructor(private readonly gameConfigService: GameConfigService) {}

  @Get("equipment-slots")
  @ApiAdminDoc({
    operationId: "adminEquipmentSlot.list",
    summary: "装备槽位表",
    description:
      "**只读清单 + 可改文案/底图/位置分组/排序**，没有删除（新增部位属于代码改动，但行本身归运营）。\n\n" +
      "`order` 同时是角色弹窗的槽位排列顺序与背包「一键整理」的部位序 —— " +
      "客户端 `equipmentSlotOrder` 就是它。\n\n" +
      "key 取值：" + EQUIPMENT_SLOT_KEYS.join(" / ") + "。\n\n" +
      "#1604 起服务端启动不补行：空表就是没配，用 `POST /admin/equipment-slots` 逐行建。",
    permissions: [Permission.GAME_CONFIG_READ],
  })
  @ApiDataResponse(EquipmentSlotDto, { isArray: true, description: "槽位清单（按 order 升序）" })
  listSlots(): EquipmentSlotDto[] {
    return this.gameConfigService.listEquipmentSlots();
  }

  @Get("equipment-slot-keys")
  @ApiAdminDoc({
    operationId: "adminEquipmentSlot.keys",
    summary: "部位枚举清单（建槽位时可选的 key）",
    description:
      "客户端 `EQUIPMENT_TYPE` 的封闭集合（" + EQUIPMENT_SLOT_KEYS.join(" / ") + "）。\n\n" +
      "#1604 起启动不补行：空表时 `GET /admin/equipment-slots` 是空数组，管理端用这一份填「新增部位」的下拉。",
    permissions: [Permission.GAME_CONFIG_READ],
  })
  @ApiDataResponse(String, { isArray: true, description: "部位 key 清单（枚举书写序）" })
  listSlotKeys(): string[] {
    return [...EQUIPMENT_SLOT_KEYS];
  }

  @Post("equipment-slots")
  @AuditTarget("equipment")
  @ApiAdminDoc({
    operationId: "adminEquipmentSlot.create",
    summary: "新建装备槽位",
    description:
      "空表起步时用（#1604：启动不再补行）。`key` 必须是部位枚举值且还没建过 —— " +
      "同一个部位重复建 → 400（去编辑那一行）。\n\n" +
      "`label` / `imageSrc` 可以留空（留空 = 还没填，之后在编辑弹窗补）；" +
      "`position` 必填（left / right / bottom / custom）；`order` 不传 = 该 key 在枚举里的下标。",
    permissions: [Permission.GAME_CONFIG_WRITE],
  })
  @ApiDataResponse(EquipmentSlotDto, { description: "新建的槽位" })
  createSlot(@Body() dto: CreateEquipmentSlotDto): EquipmentSlotDto {
    return this.gameConfigService.createEquipmentSlot(dto);
  }

  @Patch("equipment-slots/:key")
  @AuditTarget("equipment")
  @ApiAdminDoc({
    operationId: "adminEquipmentSlot.update",
    summary: "编辑装备槽位",
    description:
      "**部分更新**：只改请求体里出现的字段。\n\n" +
      "- `label`：槽位中文名（如「衣服」）。\n" +
      "- `imageSrc`：槽位底图（resources 相对路径，空串 = 不显示底图）。\n" +
      "- `position`：在角色弹窗里的位置分组（left / right / bottom / custom）。\n" +
      "- 顺序不开放编辑（它是种子里的书写序，改了会让背包整理序漂）。\n" +
      "- key 不存在 → 404。",
    permissions: [Permission.GAME_CONFIG_WRITE],
  })
  @ApiParam({ name: "key", description: "槽位 key（EQUIPMENT_TYPE 的枚举值，如 cloth）" })
  @ApiDataResponse(EquipmentSlotDto, { description: "更新后的槽位" })
  updateSlot(@Param("key") key: string, @Body() dto: UpdateEquipmentSlotDto): EquipmentSlotDto {
    return this.gameConfigService.updateEquipmentSlot(key, dto);
  }

  @Get("equipment-meta")
  @ApiAdminDoc({
    operationId: "adminEquipmentMeta.get",
    summary: "装备规则（前后缀倍率 / 文案）",
    description:
      "单行配置。客户端 `configs/equipments` 展开 15 个变体时读它。\n\n" +
      "- `prefixRates` / `suffixRates`：属性倍率（下标 = 前后缀序号），变体总倍率是两者相乘。\n" +
      "- `prefixLabels` / `suffixLabels`：名称里显示的品质文案（必须与倍率等长）。\n" +
      "- `prefixColors` / `suffixColors`：品质文字颜色（#720，`#RRGGBB`，与文案等长；空数组 = 客户端内置色）。\n" +
      "- `prefixDropWeights` / `suffixDropWeights`：变体掉落权重（#1286，与文案等长，下标 = 档位序号；\n" +
      "  组合权重 = 前缀权重 × 后缀权重，0 = 不掉该档；服务端在掉落命中装备基础件时按它抽档）。\n\n" +
      "**回收价不在这里**（#655 下架）：每件变体的回收价是 `equipment_variants.sell_price` 一列，\n" +
      "服务端结算（`sellPriceOf`）与客户端背包都读那一列 —— 要调价就去「装备配置」页点这件装备的「N 个变体」，在弹窗里改那一行。",
    permissions: [Permission.GAME_CONFIG_READ],
  })
  @ApiDataResponse(EquipmentMetaDto, { description: "装备规则" })
  getMeta(): EquipmentMetaDto {
    return this.gameConfigService.getEquipmentMeta();
  }

  @Patch("equipment-meta")
  @AuditTarget("equipment")
  @ApiAdminDoc({
    operationId: "adminEquipmentMeta.update",
    summary: "编辑装备规则",
    description:
      "**部分更新**：只改请求体里出现的字段（数组字段是整份替换）。\n\n" +
      "- 倍率与文案**必须等长**（差一位就是某一档没有名字），不等长 → 400。\n" +
      "- 颜色（#720）：`#RRGGBB`、与文案等长，或传空数组 = 全部用客户端内置色；坏格式 → 400。\n" +
      "- 掉落权重（#1286）：0~1000、与文案等长，或传空数组 = 用出厂递减值；服务端下一刀生效。\n" +
      "- 改完立刻重装服务端结算层：**变体的名字与属性同步变**（不必重启）。\n" +
      "- 颜色改动玩家下次进游戏拉快照后生效（已在线的不刷）。",
    permissions: [Permission.GAME_CONFIG_WRITE],
  })
  @ApiDataResponse(EquipmentMetaDto, { description: "更新后的装备规则" })
  updateMeta(@Body() dto: UpdateEquipmentMetaDto): EquipmentMetaDto {
    return this.gameConfigService.updateEquipmentMeta(dto);
  }
}
