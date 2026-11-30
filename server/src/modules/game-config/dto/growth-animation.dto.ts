import { ApiProperty } from "@nestjs/swagger";

/**
 * 战魂 / 称号的动画资源清单（#1643）
 *
 * 与传送点的 `TeleportAnimationsDto` 同一形状（`dir` + `keys`）、同一口径（现扫现读），
 * 只是扫的目录不同：称号扫 `resources/title`、战魂扫 `resources/soul`，
 * key 形如 `title/13009` / `soul/13001` —— 与 `titles.animation` / `souls.animation` 存的值同形。
 *
 * 判据是「`<名>.plist` 且有同名 `.png`」的图集对：只有一半的不进清单（客户端 `loadLoopFrames`
 * 拿不到帧，选进去等于选了个不播的值）。
 */
export class GrowthAnimationsDto {
  @ApiProperty({ description: "实际扫描的资源目录（排查挂载问题时看它）" })
  dir: string;

  @ApiProperty({
    description: "可选动画清单：图集路径（相对 resources、去扩展名，如 `title/13009`），已按路径排序",
    type: [String],
  })
  keys: string[];
}
