import { apiFetch } from "@/lib/csrf";
import { getApiBaseUrl } from "@/lib/session";

export type MyTask = {
  id: string;
  categoryLabel: string;
  title: string;
  recordTitle: string;
  dueDate: string | null;
  isOverdue: boolean;
  overdueDays: number | null;
  remainingDays: number | null;
  href: string;
};

export type MyTasks = {
  summary: { pending: number; overdue: number; dueIn7Days: number; updatedAt: string };
  items: MyTask[];
};

export async function loadMyTasks(): Promise<MyTasks> {
  let response: Response;
  try {
    response = await apiFetch(`${getApiBaseUrl()}/my-tasks`, { credentials: "include", cache: "no-store" });
  } catch {
    throw new Error("Không kết nối được tới máy chủ. Kiểm tra kết nối và thử lại.");
  }
  if (!response.ok) throw new Error("Không tải được danh sách việc.");
  return (await response.json()) as MyTasks;
}
