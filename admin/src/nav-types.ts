/** 侧栏导航树节点类型（Layout 与可选素材功能包共用） */
export type NavLeaf = { to: string; label: string; end?: boolean; permission: string | null };
export type NavBranch = { label: string; children: NavNode[] };
export type NavNode = NavLeaf | NavBranch;
