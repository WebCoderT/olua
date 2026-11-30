/**
 * 原生包 wss 根证书模板（本文件在 tools/ 下，不参与 Cocos 构建）。
 *
 * 用法：
 *   cp client/tools/native-ca.example.ts client/assets/configs/native-ca.ts
 *   把下面 PEM 换成实际根证书（如签发 admin.yimw.cn 证书链的 ISRG Root X1）。
 *
 * 目标文件 client/assets/configs/native-ca.ts 按约定不入库（本机专属），
 * 打安装包时 make-installer.cjs 会检查它，缺失或没有 PEM 内容会告警。
 * RealtimeClient.ts 不静态 import 它，所以新克隆没有这个文件也能编译；
 * 有它时 Cocos 会把脚本打进 bundle，靠下面的副作用把 PEM 交给建连逻辑。
 */
export const NATIVE_CA_PEM = `-----BEGIN CERTIFICATE-----
<在这里粘贴 PEM 根证书>
-----END CERTIFICATE-----
`;

(globalThis as { __OLUA_NATIVE_CA_PEM__?: string }).__OLUA_NATIVE_CA_PEM__ = NATIVE_CA_PEM;
