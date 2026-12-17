import { _decorator, Component, instantiate, Node, Prefab } from "cc";

const { ccclass, property } = _decorator;

/**
 * 角色静态子件模板宿主（#2171）
 *
 * ## 为什么需要它
 *
 * `RoleDisplay`（extends Node）内部过去用 `createRoleName` / `createHead` / `createRoleClothNode`
 * / `createRoleWeaponNode` 逐控件拼出名字条、头顶栏、衣服/武器节点 —— 几何/字号/颜色写在 ts
 * 里，违反 #2142 第一硬规则。现在这些**纯静态子件**烘进 `ui/prefabs/role/BasicRoleParts.prefab`，
 * 本组件持有模板引用，运行时 `instantiate` + 填数据。
 *
 * ## 模板 vs 数据
 *
 * prefab 里只有几何/字号/颜色/尺寸模式（含编辑器样板文字，打开能看到效果）；名字、血量、
 * 军衔、外观素材都由后端/存档数据运行时填。血条、战魂、称号动画保持现状（运行时绘制/数据驱动）。
 *
 * ## 注入
 *
 * 由 Game 场景 `@property(Prefab)` 静态注入（同 NPC/传送点 prefab），不 resources.load，
 * 缺注入时 fail-fast（不退回代码拼）。
 */
@ccclass("RoleParts")
export default class RoleParts extends Component {
  /** 名字条模板（role_name，Label） */
  @property({ type: Node })
  public nameTpl: Node | null = null;
  /** 头顶栏模板（role_head，FlexCol + role_rank / role_hp_text + 血条占位槽） */
  @property({ type: Node })
  public headTpl: Node | null = null;
  /** 衣服节点模板（cloth，Sprite RAW） */
  @property({ type: Node })
  public clothTpl: Node | null = null;
  /** 武器节点模板（weapon，Sprite RAW） */
  @property({ type: Node })
  public weaponTpl: Node | null = null;

  /** 实例化一个模板节点（缺注入 / 缺模板 fail-fast） */
  private spawn(tpl: Node | null, kind: string, name: string): Node {
    if (!tpl) throw new Error(`[role-parts] ${kind} 模板未注入：请确认 Game 场景的 basicRolePartsPrefab 已绑定`);
    const node = instantiate(tpl) as Node;
    node.name = name;
    // 模板是隐藏的克隆源（active=false），实例化副本要显式点亮，否则挂上去的子件全不可见
    node.active = true;
    return node;
  }

  /** 名字条（调用方填 string） */
  public createName(name = "role_name"): Node {
    return this.spawn(this.nameTpl, "名字条", name);
  }

  /** 头顶栏（调用方填 rank / hp_text，并把血条插到 hp_bar_slot 位置） */
  public createHead(name = "role_head"): Node {
    return this.spawn(this.headTpl, "头顶栏", name);
  }

  /** 衣服图层 */
  public createCloth(): Node {
    return this.spawn(this.clothTpl, "衣服", "cloth");
  }

  /** 武器图层 */
  public createWeapon(): Node {
    return this.spawn(this.weaponTpl, "武器", "weapon");
  }
}

/**
 * 单例持有：Game 场景注入 prefab，RoleDisplay / RoleAppearance 从这里取模板
 *
 * 注入的是 Prefab（不是已挂场景的实例）：这里 instantiate 一次作为**模板源**（不挂场景、
 * 只用于读子件模板并克隆），避免在游戏场景里多出一份可见的模板节点。
 */
let parts: RoleParts | null = null;
export function setRolePartsPrefab(prefab: Prefab | null): void {
  if (!prefab) { parts = null; return; }
  const holder = instantiate(prefab) as Node;
  const found = holder.getComponent(RoleParts);
  if (!found) throw new Error("[role-parts] BasicRoleParts.prefab 根上缺 RoleParts 组件");
  parts = found;
}
export function roleParts(): RoleParts {
  if (!parts) throw new Error("[role-parts] 未注入：请确认 Game 场景的 basicRolePartsPrefab 已绑定");
  return parts;
}
