import { describe, expect, it } from "vitest";
import {
  areRouteLinesEquivalent,
  buildReturnRouteSummaryBadges,
  formatRouteTimestamp,
  getForwardLineForPingTask,
  getForwardRouteForNode,
  getReturnLineForPingTask,
  getReturnRouteBlockedBadge,
  getReturnRouteForNode,
  getReturnRouteTone,
  inferCarrierShortLabel,
  isIpv6PingTask,
  mergeForwardAndReturnRoute,
  normalizePublicForwardRoutes,
  normalizePublicReturnRoutes,
  resolveNodeIpv6PingTasks,
} from "@/utils/returnRoutes";

describe("returnRoutes utilities", () => {
  it("normalizes both raw arrays and enveloped responses and indexes case-insensitively", () => {
    const map = normalizePublicReturnRoutes({
      status: "success",
      data: [
        {
          client: "Node-UUID-1",
          lines: ["CN2 GIA", "4837", "CN2 GIA", ""],
          tasks: [
            { ping_task_id: 1, line: "CN2 GIA" },
            { ping_task_id: "2", line: "4837" },
            { ping_task_id: 0, line: "ignored" },
            { ping_task_id: 1, line: "duplicate" },
          ],
          suspected_blocked: false,
        },
        {
          client: "empty-node",
          lines: [],
          tasks: [],
        },
      ],
    });

    const route = getReturnRouteForNode(map, "node-uuid-1");
    expect(route).toEqual({
      client: "Node-UUID-1",
      lines: ["CN2 GIA", "4837"],
      tasks: [
        { pingTaskId: 1, line: "CN2 GIA" },
        { pingTaskId: 2, line: "4837" },
      ],
      suspectedBlocked: false,
      highConfidence: false,
    });
    expect(getReturnRouteForNode(map, "empty-node")).toBeUndefined();
    expect(getReturnLineForPingTask(route, 1)).toBe("CN2 GIA");
    expect(getReturnLineForPingTask(route, 2)).toBe("4837");
    expect(getReturnLineForPingTask(route, 9)).toBe("");
  });

  it("maps return route lines to semantic visual tones", () => {
    expect(getReturnRouteTone("CN2 GIA")).toBe("cn2");
    expect(getReturnRouteTone("CN2 GT")).toBe("cn2");
    expect(getReturnRouteTone("CUG VIP")).toBe("cug-vip");
    expect(getReturnRouteTone("9929")).toBe("cug-vip");
    expect(getReturnRouteTone("CUG 优化")).toBe("cug-opt");
    expect(getReturnRouteTone("CMIN2")).toBe("cmin2");
    expect(getReturnRouteTone("4837")).toBe("plain");
    expect(getReturnRouteTone("163")).toBe("plain");
    expect(getReturnRouteTone("CMI")).toBe("plain");
    expect(getReturnRouteTone("163->4837")).toBe("asymmetric");
  });

  it("merges forward and return routes: collapses equivalent lines and formats asymmetric A->B", () => {
    expect(areRouteLinesEquivalent("CN2 GIA", "CN2 GIA")).toBe(true);
    expect(areRouteLinesEquivalent("9929", "CUG VIP")).toBe(true);
    expect(areRouteLinesEquivalent("CUG VIP", "9929")).toBe(true);
    expect(areRouteLinesEquivalent("163", "4837")).toBe(false);
    expect(areRouteLinesEquivalent("CUG 优化", "4837")).toBe(false);
    expect(areRouteLinesEquivalent("163", "CN2 GIA")).toBe(false);

    expect(mergeForwardAndReturnRoute("CN2 GIA", "CN2 GIA")).toMatchObject({
      display: "CN2 GIA",
      asymmetric: false,
      tone: "cn2",
      detail: "去/回程 CN2 GIA",
    });

    expect(mergeForwardAndReturnRoute("9929", "CUG VIP")).toMatchObject({
      display: "CUG VIP",
      asymmetric: false,
      tone: "cug-vip",
      detail: "去程 9929 · 回程 CUG VIP",
    });

    expect(mergeForwardAndReturnRoute("163", "4837")).toMatchObject({
      display: "163->4837",
      asymmetric: true,
      tone: "asymmetric",
      detail: "去程 163 → 回程 4837",
    });

    expect(mergeForwardAndReturnRoute("", "CMI")).toMatchObject({
      display: "CMI",
      asymmetric: false,
      tone: "plain",
      detail: "回程 CMI",
    });
  });

  it("normalizes forward-routes.json snapshots and combines them with return routes into summary badges", () => {
    const forwardSnapshot = normalizePublicForwardRoutes({
      schema_version: 1,
      updated_at: "2026-12-26T14:15:00Z",
      nodes: {
        "Node-A": {
          updated_at: "2026-12-26T14:15:00Z",
          tasks: [
            { ping_task_id: 1, carrier: "telecom", ip_version: 4, line: "CN2 GIA" },
            { ping_task_id: 2, carrier: "unicom", ip_version: 4, line: "163" },
            { ping_task_id: 3, carrier: "mobile", ip_version: 4, line: "CMIN2" },
          ],
        },
      },
    });

    const fwdNode = getForwardRouteForNode(forwardSnapshot, "node-a");
    expect(fwdNode?.tasks).toHaveLength(3);
    expect(getForwardLineForPingTask(fwdNode, 2, "联通", 4)).toBe("163");

    const route = {
      client: "Node-A",
      lines: ["CN2 GIA", "4837", "CMIN2"],
      tasks: [
        { pingTaskId: 1, line: "CN2 GIA" },
        { pingTaskId: 2, line: "4837" },
        { pingTaskId: 3, line: "CMIN2" },
      ],
      suspectedBlocked: false,
      highConfidence: false,
    };

    const badges = buildReturnRouteSummaryBadges(
      route,
      [
        { taskId: 1, taskName: "电信" },
        { taskId: 2, taskName: "联通" },
        { taskId: 3, taskName: "移动" },
      ],
      fwdNode,
      4,
    );

    expect(badges).toEqual([
      {
        key: "task-1",
        prefix: "电",
        line: "CN2 GIA",
        tone: "cn2",
        asymmetric: false,
        title: "电信 · 去/回程 CN2 GIA",
      },
      {
        key: "task-2",
        prefix: "联",
        line: "163->4837",
        tone: "asymmetric",
        asymmetric: true,
        title: "联通 · 去程 163 → 回程 4837",
      },
      {
        key: "task-3",
        prefix: "移",
        line: "CMIN2",
        tone: "cmin2",
        asymmetric: false,
        title: "移动 · 去/回程 CMIN2",
      },
    ]);

    expect(formatRouteTimestamp("2026-12-26T14:15:00Z")).toMatch(/^\d{2}\/\d{2} \d{2}:\d{2}$/);
    expect(formatRouteTimestamp("invalid")).toBe("");
  });

  it("infers carrier prefixes from ping task names and falls back to deduplicated route lines", () => {
    expect(inferCarrierShortLabel("上海电信")).toBe("电");
    expect(inferCarrierShortLabel("电信")).toBe("电");
    expect(inferCarrierShortLabel("上海联通")).toBe("联");
    expect(inferCarrierShortLabel("上海移动")).toBe("移");
    expect(inferCarrierShortLabel("HK BGP")).toBeNull();

    const badges = buildReturnRouteSummaryBadges(
      {
        client: "u2",
        lines: ["CN2 GIA", "CUG VIP"],
        tasks: [],
        suspectedBlocked: true,
        highConfidence: true,
      },
      [],
    );

    expect(badges.map((item) => ({ prefix: item.prefix, line: item.line, tone: item.tone }))).toEqual([
      { prefix: null, line: "CN2 GIA", tone: "cn2" },
      { prefix: null, line: "CUG VIP", tone: "cug-vip" },
    ]);

    expect(
      getReturnRouteBlockedBadge({
        client: "u2",
        lines: [],
        tasks: [],
        suspectedBlocked: true,
        highConfidence: true,
      }),
    ).toMatchObject({ label: "高置信疑似被墙", highConfidence: true });
  });

  it("detects IPv6 ping tasks assigned to a node in telecom-unicom-mobile order", () => {
    expect(isIpv6PingTask({ name: "电信 V6", target: "" })).toBe(true);
    expect(isIpv6PingTask({ name: "上海联通IPv6", target: "" })).toBe(true);
    expect(isIpv6PingTask({ name: "移动V6", target: "" })).toBe(true);
    expect(isIpv6PingTask({ name: "电信", target: "sh-ct-v4.ip.zstaticcdn.com:80" })).toBe(false);
    expect(isIpv6PingTask({ name: "联通", target: "sh-cu-v6.ip.zstaticcdn.com:80" })).toBe(true);

    const tasks = [
      { id: 1, name: "电信", target: "", type: "tcp", interval: 60, loss: 0, weight: 1, clients: ["n1", "n2"] },
      { id: 2, name: "联通", target: "", type: "tcp", interval: 60, loss: 0, weight: 2, clients: ["n1", "n2"] },
      { id: 3, name: "移动", target: "", type: "tcp", interval: 60, loss: 0, weight: 3, clients: ["n1", "n2"] },
      { id: 6, name: "移动 V6", target: "", type: "tcp", interval: 60, loss: 0, weight: 6, clients: ["n1"] },
      { id: 4, name: "电信 V6", target: "", type: "tcp", interval: 60, loss: 0, weight: 4, clients: ["n1"] },
      { id: 5, name: "联通 V6", target: "", type: "tcp", interval: 60, loss: 0, weight: 5, clients: ["n1"] },
    ];

    expect(resolveNodeIpv6PingTasks("n1", tasks, [1, 2, 3]).map((t) => t.id)).toEqual([4, 5, 6]);
    expect(resolveNodeIpv6PingTasks("n2", tasks, [1, 2, 3])).toEqual([]);
  });
});
