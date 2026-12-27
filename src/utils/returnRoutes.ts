import type {
  HomepagePingDisplayLine,
  PingTask,
  PublicForwardRouteNode,
  PublicForwardRouteSnapshot,
  PublicForwardRouteTaskLine,
  PublicReturnRoute,
  PublicReturnRouteMap,
  PublicReturnRouteTaskLine,
} from "@/types/komari";

export type ReturnRouteTone =
  | "cn2"
  | "cug-vip"
  | "cug-opt"
  | "cmin2"
  | "plain"
  | "asymmetric";

export interface MergedRouteLine {
  display: string;
  forwardLine: string;
  returnLine: string;
  asymmetric: boolean;
  tone: ReturnRouteTone;
  detail: string;
}

export interface ReturnRouteSummaryBadge {
  key: string;
  prefix: string | null;
  line: string;
  tone: ReturnRouteTone;
  asymmetric?: boolean;
  title: string;
}

export interface ReturnRouteBlockedBadge {
  label: string;
  title: string;
  highConfidence: boolean;
}

function asReturnRouteItems(value: unknown): Array<Record<string, unknown>> {
  if (Array.isArray(value)) {
    return value.filter(
      (item): item is Record<string, unknown> => Boolean(item) && typeof item === "object",
    );
  }
  if (!value || typeof value !== "object") return [];
  const record = value as Record<string, unknown>;
  for (const key of ["data", "routes", "result"]) {
    if (Array.isArray(record[key])) return asReturnRouteItems(record[key]);
  }
  return [];
}

function uniqueNonEmptyStrings(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  const out: string[] = [];
  const seen = new Set<string>();
  for (const item of value) {
    const line = String(item ?? "").trim();
    if (!line || seen.has(line)) continue;
    seen.add(line);
    out.push(line);
  }
  return out;
}

function parseTaskLines(value: unknown): PublicReturnRouteTaskLine[] {
  if (!Array.isArray(value)) return [];
  const out: PublicReturnRouteTaskLine[] = [];
  const seen = new Set<number>();
  for (const item of value) {
    if (!item || typeof item !== "object") continue;
    const record = item as Record<string, unknown>;
    const rawId = record.ping_task_id ?? record.pingTaskId;
    const pingTaskId =
      typeof rawId === "number" ? rawId : Number.parseInt(String(rawId ?? ""), 10);
    const line = String(record.line ?? "").trim();
    if (!Number.isInteger(pingTaskId) || pingTaskId <= 0 || !line || seen.has(pingTaskId)) {
      continue;
    }
    seen.add(pingTaskId);
    out.push({ pingTaskId, line });
  }
  return out;
}

function parseForwardTaskLines(value: unknown): PublicForwardRouteTaskLine[] {
  if (!Array.isArray(value)) return [];
  const out: PublicForwardRouteTaskLine[] = [];
  const seen = new Set<string>();
  for (const item of value) {
    if (!item || typeof item !== "object") continue;
    const record = item as Record<string, unknown>;
    const rawId = record.ping_task_id ?? record.pingTaskId;
    const pingTaskId =
      typeof rawId === "number" ? rawId : Number.parseInt(String(rawId ?? ""), 10);
    const line = String(record.line ?? "").trim();
    const carrier = String(record.carrier ?? "").trim().toLowerCase();
    const rawIpVer = record.ip_version ?? record.ipVersion;
    const ipVersion =
      typeof rawIpVer === "number" ? rawIpVer : Number.parseInt(String(rawIpVer ?? "4"), 10);
    if (!line) continue;
    const dedupeKey =
      Number.isInteger(pingTaskId) && pingTaskId > 0
        ? `id:${pingTaskId}`
        : `carrier:${carrier}:${ipVersion === 6 ? 6 : 4}`;
    if (seen.has(dedupeKey)) continue;
    seen.add(dedupeKey);
    out.push({
      pingTaskId: Number.isInteger(pingTaskId) && pingTaskId > 0 ? pingTaskId : 0,
      carrier,
      ipVersion: ipVersion === 6 ? 6 : 4,
      line,
      probeCity: typeof record.probe_city === "string"
        ? record.probe_city
        : typeof record.probeCity === "string"
          ? record.probeCity
          : undefined,
      updatedAt: typeof record.updated_at === "string"
        ? record.updated_at
        : typeof record.updatedAt === "string"
          ? record.updatedAt
          : undefined,
      source: typeof record.source === "string" ? record.source : undefined,
    });
  }
  return out;
}

export function normalizePublicReturnRoutes(input: unknown): PublicReturnRouteMap {
  const out: PublicReturnRouteMap = {};
  for (const item of asReturnRouteItems(input)) {
    const client = String(item.client ?? "").trim();
    if (!client) continue;
    const lines = uniqueNonEmptyStrings(item.lines);
    const tasks = parseTaskLines(item.tasks);
    const suspectedBlocked = Boolean(item.suspected_blocked ?? item.suspectedBlocked);
    const highConfidence =
      suspectedBlocked && Boolean(item.high_confidence ?? item.highConfidence);
    if (lines.length === 0 && tasks.length === 0 && !suspectedBlocked) continue;
    const route: PublicReturnRoute = {
      client,
      lines,
      tasks,
      suspectedBlocked,
      highConfidence,
    };
    out[client] = route;
    out[client.toLowerCase()] = route;
  }
  return out;
}

export function normalizePublicForwardRoutes(input: unknown): PublicForwardRouteSnapshot {
  const empty: PublicForwardRouteSnapshot = { nodes: {} };
  if (!input || typeof input !== "object") return empty;
  const record = input as Record<string, unknown>;
  const updatedAt =
    typeof record.updated_at === "string"
      ? record.updated_at
      : typeof record.updatedAt === "string"
        ? record.updatedAt
        : undefined;
  const rawNodes = record.nodes;
  if (!rawNodes || typeof rawNodes !== "object" || Array.isArray(rawNodes)) {
    return { updatedAt, nodes: {} };
  }

  const nodes: Record<string, PublicForwardRouteNode> = {};
  for (const [rawClient, rawEntry] of Object.entries(rawNodes as Record<string, unknown>)) {
    const client = rawClient.trim();
    if (!client || !rawEntry || typeof rawEntry !== "object") continue;
    const entry = rawEntry as Record<string, unknown>;
    const tasks = parseForwardTaskLines(entry.tasks);
    if (tasks.length === 0) continue;
    const nodeUpdatedAt =
      typeof entry.updated_at === "string"
        ? entry.updated_at
        : typeof entry.updatedAt === "string"
          ? entry.updatedAt
          : updatedAt;
    const normalized: PublicForwardRouteNode = {
      client,
      updatedAt: nodeUpdatedAt,
      tasks,
    };
    nodes[client] = normalized;
    nodes[client.toLowerCase()] = normalized;
  }
  return { updatedAt, nodes };
}

export function getReturnRouteForNode(
  map: PublicReturnRouteMap | undefined,
  uuid?: string,
): PublicReturnRoute | undefined {
  if (!map || !uuid) return undefined;
  const trimmed = uuid.trim();
  if (!trimmed) return undefined;
  return map[trimmed] ?? map[trimmed.toLowerCase()];
}

export function getForwardRouteForNode(
  snapshot: PublicForwardRouteSnapshot | undefined,
  uuid?: string,
): PublicForwardRouteNode | undefined {
  if (!snapshot || !uuid) return undefined;
  const trimmed = uuid.trim();
  if (!trimmed) return undefined;
  return snapshot.nodes[trimmed] ?? snapshot.nodes[trimmed.toLowerCase()];
}

export function getReturnLineForPingTask(
  route: PublicReturnRoute | undefined | null,
  taskId?: number | null,
): string {
  if (!route || !taskId || taskId <= 0) return "";
  return route.tasks.find((item) => item.pingTaskId === taskId)?.line ?? "";
}

export function inferCarrierKey(taskName: string): "telecom" | "unicom" | "mobile" | null {
  const normalized = taskName.trim();
  if (!normalized) return null;
  if (/电信|telecom|\bct\b|chinanet/i.test(normalized)) return "telecom";
  if (/联通|unicom|\bcu\b/i.test(normalized)) return "unicom";
  if (/移动|mobile|\bcm\b/i.test(normalized)) return "mobile";
  return null;
}

export function getForwardLineForPingTask(
  forwardNode: PublicForwardRouteNode | undefined | null,
  taskId?: number | null,
  taskName?: string,
  ipVersion: 4 | 6 = 4,
): string {
  if (!forwardNode) return "";
  if (taskId && taskId > 0) {
    const byId = forwardNode.tasks.find((item) => item.pingTaskId === taskId);
    if (byId?.line) return byId.line;
  }
  const carrier = taskName ? inferCarrierKey(taskName) : null;
  if (!carrier) return "";
  return (
    forwardNode.tasks.find(
      (item) => item.carrier === carrier && item.ipVersion === ipVersion,
    )?.line ?? ""
  );
}

export function getReturnRouteTone(line: string): ReturnRouteTone {
  const normalized = line.trim().toUpperCase();
  if (!normalized) return "plain";
  if (normalized.includes("->")) return "asymmetric";
  if (normalized.includes("CN2")) return "cn2";
  if (normalized === "CMIN2") return "cmin2";
  if (
    normalized === "CUG VIP" ||
    normalized === "9929" ||
    normalized === "10099"
  ) {
    return "cug-vip";
  }
  if (normalized.startsWith("CUG")) return "cug-opt";
  return "plain";
}

function normalizeRouteCompareKey(line: string): string {
  return line.trim().toUpperCase().replace(/\s+/g, " ");
}

/**
 * 判断去程与回程是否属于同一条骨干线路：
 * - 完全一致直接视为同线；
 * - 联通 9929 与 CUG VIP（AS10099+AS9929）均走 CUII 9929 骨干（去程海外 10099 跳常隐藏 ICMP），
 *   视为同级不误标虚线异线，具体去/回程仍在悬停提示中完整展示。
 */
export function areRouteLinesEquivalent(forwardLine: string, returnLine: string): boolean {
  const f = normalizeRouteCompareKey(forwardLine);
  const r = normalizeRouteCompareKey(returnLine);
  if (!f || !r) return true;
  if (f === r) return true;
  if (
    (f === "9929" && r === "CUG VIP") ||
    (f === "CUG VIP" && r === "9929")
  ) {
    return true;
  }
  return false;
}

export function mergeForwardAndReturnRoute(
  forwardLine?: string | null,
  returnLine?: string | null,
): MergedRouteLine {
  const forward = (forwardLine ?? "").trim();
  const ret = (returnLine ?? "").trim();

  if (!forward && !ret) {
    return {
      display: "",
      forwardLine: "",
      returnLine: "",
      asymmetric: false,
      tone: "plain",
      detail: "",
    };
  }
  if (!forward) {
    return {
      display: ret,
      forwardLine: "",
      returnLine: ret,
      asymmetric: false,
      tone: getReturnRouteTone(ret),
      detail: `回程 ${ret}`,
    };
  }
  if (!ret) {
    return {
      display: forward,
      forwardLine: forward,
      returnLine: "",
      asymmetric: false,
      tone: getReturnRouteTone(forward),
      detail: `去程 ${forward}`,
    };
  }
  if (areRouteLinesEquivalent(forward, ret)) {
    const exactSame = normalizeRouteCompareKey(forward) === normalizeRouteCompareKey(ret);
    return {
      display: ret,
      forwardLine: forward,
      returnLine: ret,
      asymmetric: false,
      tone: getReturnRouteTone(ret),
      detail: exactSame ? `去/回程 ${ret}` : `去程 ${forward} · 回程 ${ret}`,
    };
  }
  const display = `${forward}->${ret}`;
  return {
    display,
    forwardLine: forward,
    returnLine: ret,
    asymmetric: true,
    tone: "asymmetric",
    detail: `去程 ${forward} → 回程 ${ret}`,
  };
}

export function inferCarrierShortLabel(taskName: string): string | null {
  const key = inferCarrierKey(taskName);
  if (key === "telecom") return "电";
  if (key === "unicom") return "联";
  if (key === "mobile") return "移";
  return null;
}

export function formatRouteTimestamp(iso?: string | null): string {
  if (!iso) return "";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${pad(date.getMonth() + 1)}/${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

export function buildReturnRouteSummaryBadges(
  route: PublicReturnRoute | undefined | null,
  pingLines: ReadonlyArray<
    Pick<
      HomepagePingDisplayLine,
      "taskId" | "taskName" | "returnLine" | "forwardLine" | "routeDisplay" | "routeAsymmetric" | "routeTooltip"
    >
  > = [],
  forwardNode?: PublicForwardRouteNode | null,
  ipVersion: 4 | 6 = 4,
): ReturnRouteSummaryBadge[] {
  if (!route && !forwardNode) return [];

  const matchedFromPing: ReturnRouteSummaryBadge[] = [];
  for (const pingLine of pingLines) {
    const returnLine =
      pingLine.returnLine?.trim() || getReturnLineForPingTask(route, pingLine.taskId);
    const forwardLine =
      pingLine.forwardLine?.trim() ||
      getForwardLineForPingTask(forwardNode, pingLine.taskId, pingLine.taskName, ipVersion);
    const merged = mergeForwardAndReturnRoute(forwardLine, returnLine);
    if (!merged.display) continue;
    const prefix = inferCarrierShortLabel(pingLine.taskName);
    matchedFromPing.push({
      key: `task-${pingLine.taskId}`,
      prefix,
      line: merged.display,
      tone: merged.tone,
      asymmetric: merged.asymmetric,
      title: `${pingLine.taskName} · ${merged.detail}`,
    });
  }

  if (matchedFromPing.length > 0) {
    return matchedFromPing;
  }

  if (!route) return [];

  return route.lines.slice(0, 3).map((line, index) => ({
    key: `line-${index}-${line}`,
    prefix: null,
    line,
    tone: getReturnRouteTone(line),
    asymmetric: false,
    title: `回程线路 · ${line}`,
  }));
}

export function getReturnRouteBlockedBadge(
  route: PublicReturnRoute | undefined | null,
): ReturnRouteBlockedBadge | null {
  if (!route?.suspectedBlocked) return null;
  return route.highConfidence
    ? {
        label: "高置信疑似被墙",
        title: "三个运营商方向同时出现路径截断与辅助探测高丢包（高置信度疑似，非最终确认）",
        highConfidence: true,
      }
    : {
        label: "疑似被墙",
        title: "至少两个运营商方向同时出现路径截断与辅助探测高丢包（疑似状态，非最终确认）",
        highConfidence: false,
      };
}

export function isIpv6PingTask(task: Pick<PingTask, "name" | "target">): boolean {
  const name = (task.name ?? "").trim();
  if (/(?:^|[\s_\-/(])(?:ip)?v6(?:$|[\s_\-/)])|v6$/i.test(name)) {
    return true;
  }
  const target = (task.target ?? "").trim();
  if (/\[[^\]]*:[^\]]*\]/.test(target)) return true;
  if (/(?:^|[-_.])v6(?:[-_.]|$)/i.test(target)) return true;
  return false;
}

function carrierSortOrder(taskName: string): number {
  const label = inferCarrierShortLabel(taskName);
  if (label === "电") return 0;
  if (label === "联") return 1;
  if (label === "移") return 2;
  return 3;
}

export function resolveNodeIpv6PingTasks(
  clientUuid: string,
  allTasks: ReadonlyArray<PingTask>,
  v4TaskIds: ReadonlyArray<number>,
): PingTask[] {
  const uuid = clientUuid.trim();
  if (!uuid || allTasks.length === 0) return [];
  const excluded = new Set(v4TaskIds);

  return allTasks
    .filter(
      (task) =>
        !excluded.has(task.id) &&
        Array.isArray(task.clients) &&
        task.clients.includes(uuid) &&
        isIpv6PingTask(task),
    )
    .sort((left, right) => {
      const carrierDiff = carrierSortOrder(left.name) - carrierSortOrder(right.name);
      if (carrierDiff !== 0) return carrierDiff;
      if (left.weight !== right.weight) return left.weight - right.weight;
      return left.id - right.id;
    })
    .slice(0, 3);
}
