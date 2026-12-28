import { toastError, toastSuccess } from "./toast";

/** 复制到剪贴板的统一入口（非 HTTPS / 老浏览器下 navigator.clipboard 可能没有 → 提示手动复制） */
export async function copyText(text: string, successMessage = "已复制到剪贴板"): Promise<void> {
  try {
    await navigator.clipboard.writeText(text);
    toastSuccess(successMessage);
  } catch {
    toastError("复制失败，请手动选中复制");
  }
}
