import { formatLocalDateKey, LONG_TERM_EXPIRE_DAYS, resolveExpireTimestamp } from "@/utils/format";

export interface TrafficResetDisplay {
  label: string;
  title: string;
  day: number;
  date: string;
  source?: "custom" | "backend" | "expiry";
}

export interface BackendTrafficResetInput {
  day?: number | null;
  time?: string | null;
  timezone?: string | null;
  at?: string | null;
}

function isResetDay(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value) && value >= 1 && value <= 31;
}

function cleanText(value: string | null | undefined): string {
  return typeof value === "string" ? value.trim() : "";
}

function calendarOrdinal(date: Date): number {
  return Date.UTC(date.getFullYear(), date.getMonth(), date.getDate());
}

function resolveNextMonthlyDate(today: Date, day: number): Date {
  const year = today.getFullYear();
  const month = today.getMonth();
  const monthlyDate = (monthIndex: number) =>
    new Date(year, monthIndex, Math.min(day, new Date(year, monthIndex + 1, 0).getDate()));
  let next = monthlyDate(month);
  // 当天整天显示“今日重置”，次日再滚动至下一月。
  if (next.getDate() < today.getDate()) next = monthlyDate(month + 1);
  return next;
}

function formatBackendScheduleDetail(
  day: number,
  backendReset: BackendTrafficResetInput | undefined,
  includeClock: boolean,
): string {
  const time = includeClock ? cleanText(backendReset?.time) : "";
  const timezone = includeClock ? cleanText(backendReset?.timezone) : "";
  if (time && timezone) return `每月${day}日 ${time} (${timezone}) 重置`;
  if (time) return `每月${day}日 ${time} 重置`;
  return `每月${day}日重置`;
}

export function normalizeTrafficResetDays(value: unknown): Record<string, number> {
  if (!value || typeof value !== "object" || Array.isArray(value)) return {};
  // 固定键序并去除键名首尾空白，避免同一份配置因编辑顺序或空白差异被误判为未保存。
  const normalized = new Map<string, number>();
  for (const [uuid, day] of Object.entries(value)) {
    const trimmed = uuid.trim();
    if (trimmed !== "" && isResetDay(day)) {
      normalized.set(trimmed, day);
    }
  }
  return Object.fromEntries(
    Array.from(normalized.entries()).sort(([left], [right]) => left.localeCompare(right)),
  );
}

/** 优先级：主题自定义 > 后端节点重置配置 > 到期日。日期计算使用浏览器本地日历日，不改变流量计数。 */
export function getTrafficResetDisplay(
  expiredAt: string | number | null | undefined,
  now: number,
  customDay?: number,
  backendReset?: BackendTrafficResetInput,
): TrafficResetDisplay | null {
  if (!Number.isFinite(now)) return null;
  const today = new Date(now);
  const custom = isResetDay(customDay);

  if (custom) {
    const next = resolveNextMonthlyDate(today, customDay);
    const days = (calendarOrdinal(next) - calendarOrdinal(today)) / 86_400_000;
    const dateLabel = formatLocalDateKey(next);
    return {
      day: customDay,
      date: dateLabel,
      source: "custom",
      label: days === 0 ? "今日重置" : `${days}天后重置`,
      title: `流量重置日：${dateLabel} · 自定义，每月${customDay}日重置（不足该日取月末）`,
    };
  }

  const backendDay = isResetDay(backendReset?.day) ? backendReset.day : null;
  const rawBackendAt = resolveExpireTimestamp(backendReset?.at);
  const backendAt =
    rawBackendAt != null && (rawBackendAt - now) / 86_400_000 <= LONG_TERM_EXPIRE_DAYS
      ? rawBackendAt
      : null;

  if (backendDay != null || backendAt != null) {
    const backendAtDate = backendAt != null ? new Date(backendAt) : null;
    const useBackendAt =
      backendAtDate != null && calendarOrdinal(backendAtDate) >= calendarOrdinal(today);
    const day = backendDay ?? backendAtDate!.getDate();
    const next = useBackendAt ? backendAtDate : resolveNextMonthlyDate(today, day);
    const days = (calendarOrdinal(next) - calendarOrdinal(today)) / 86_400_000;
    const dateLabel = formatLocalDateKey(next);
    const detail = formatBackendScheduleDetail(day, backendReset, backendDay != null);
    return {
      day,
      date: dateLabel,
      source: "backend",
      label: days === 0 ? "今日重置" : `${days}天后重置`,
      title: `流量重置日：${dateLabel} · 自动读取节点配置，${detail}（不足该日取月末）`,
    };
  }

  const timestamp = resolveExpireTimestamp(expiredAt);
  if (timestamp == null || (timestamp - now) / 86_400_000 > LONG_TERM_EXPIRE_DAYS) return null;
  const day = new Date(timestamp).getDate();
  const next = resolveNextMonthlyDate(today, day);
  // 用日历日计算，避免夏令时切换造成 23/25 小时的一天被取整错算。
  const days = (calendarOrdinal(next) - calendarOrdinal(today)) / 86_400_000;
  const dateLabel = formatLocalDateKey(next);
  return {
    day,
    date: dateLabel,
    source: "expiry",
    label: days === 0 ? "今日重置" : `${days}天后重置`,
    title: `流量重置日：${dateLabel} · 默认按到期日，每月${day}日重置（不足该日取月末）`,
  };
}
