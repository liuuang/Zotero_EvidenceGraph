import { describe, expect, it } from "vitest";
import { dimFilter, dimFor, edgeDistance, focusDistances } from "../../src/domain/focusDim";
import {
  DEFAULT_SETTINGS,
  NODE_COLOR_STYLES,
  isHexColor,
  parseSettings,
  parseSettingsStrict,
  sanitizeSettings,
} from "../../src/domain/settings";
import { clientsInBody } from "../../src/mcp/protocol";
import { clampPanel, panelStyleVars, parsePanelSizes } from "../../src/ui/panelSizes";

const chain = [
  { source: "a", target: "b" },
  { source: "b", target: "c" },
  { source: "d", target: "c" },
];

describe("默认排版选项", () => {
  it("设置与菜单的五种排版都可保存并读取", () => {
    for (const defaultDirection of ["linear", "visible", "auto", "vertical", "horizontal"]) {
      const settings = sanitizeSettings({ canvas: { defaultDirection } });
      expect(settings.canvas.defaultDirection).toBe(defaultDirection);
      const result = parseSettingsStrict(JSON.stringify(settings));
      expect(result.ok && result.settings.canvas.defaultDirection).toBe(defaultDirection);
    }
  });
});

describe("连线响应设置", () => {
  it("默认和旧配置使用延迟过渡，无效值回到默认值", () => {
    expect(DEFAULT_SETTINGS.canvas.edgeResponse).toBe("delayed");
    expect(parseSettings(null).canvas.edgeResponse).toBe("delayed");
    expect(parseSettings('{"canvas":{"edgeStyle":"straight"}}').canvas.edgeResponse).toBe("delayed");
    expect(parseSettings('{"canvas":{"edgeResponse":"unknown"}}').canvas.edgeResponse).toBe("delayed");
  });

  it("两种方案都可导出和重新读取，严格导入报告无效字段", () => {
    for (const edgeResponse of ["delayed", "immediate"] as const) {
      const settings = sanitizeSettings({ canvas: { edgeResponse } });
      const text = JSON.stringify(settings);
      expect(parseSettings(text).canvas.edgeResponse).toBe(edgeResponse);
      expect(parseSettingsStrict(text)).toEqual({ ok: true, settings });
    }
    expect(parseSettingsStrict('{"canvas":{"edgeResponse":false}}')).toEqual({
      ok: false,
      syntaxError: false,
      paths: ["canvas.edgeResponse"],
    });
  });
});

describe("聚焦距离", () => {
  it("逐层计算，不分连线方向", () => {
    expect(Object.fromEntries(focusDistances(chain, ["b"]))).toEqual({ b: 0, a: 1, c: 1, d: 2 });
  });

  it("多个选中节点取最近的距离", () => {
    const distances = focusDistances(chain, ["a", "d"]);
    expect(distances.get("b")).toBe(1);
    expect(distances.get("c")).toBe(1);
  });

  it("有环时也能结束", () => {
    const loop = [
      { source: "a", target: "b" },
      { source: "b", target: "a" },
    ];
    expect(focusDistances(loop, ["a"]).get("b")).toBe(1);
  });

  it("不相连的节点没有距离", () => {
    expect(focusDistances(chain, ["a"]).has("z")).toBe(false);
  });

  it("连线按两端中更远的一端算", () => {
    const distances = new Map([
      ["a", 0],
      ["b", 1],
    ]);
    expect(edgeDistance(distances, "a", "b")).toBe(1);
    expect(edgeDistance(distances, "a", "z")).toBeUndefined();
  });
});

describe("渐隐强度", () => {
  const strength = DEFAULT_SETTINGS.focus;

  it("焦点本身完全不变", () => {
    expect(dimFor(0, strength).opacity).toBe(1);
    expect(dimFilter(dimFor(0, strength))).toBeUndefined();
  });

  it("启用去色时，透明度和饱和度随距离严格递减", () => {
    const strength = { ...DEFAULT_SETTINGS.focus, minSaturation: 0 };
    for (let distance = 1; distance <= strength.fadeDistance; distance++) {
      expect(dimFor(distance, strength).opacity).toBeLessThan(dimFor(distance - 1, strength).opacity);
      expect(dimFor(distance, strength).saturate).toBeLessThan(
        dimFor(distance - 1, strength).saturate,
      );
    }
  });

  it("默认 2 级起为 5% 透明度，保留颜色和亮度", () => {
    for (const style of [dimFor(2, strength), dimFor(99, strength), dimFor(undefined, strength)]) {
      expect(style.opacity).toBe(0.05);
      expect(style.saturate).toBe(1);
      expect(style.brightness).toBe(1);
    }
  });

  it("调整距离和程度", () => {
    const near = { fadeDistance: 1, minOpacity: 0.5, minSaturation: 0.5, minBrightness: 0.8 };
    expect(dimFor(1, near)).toEqual({ opacity: 0.5, saturate: 0.5, brightness: 0.8 });
    expect(dimFor(5, near)).toEqual(dimFor(1, near));

    const far = { ...near, fadeDistance: 10 };
    expect(dimFor(5, far).opacity).toBe(0.75);
  });

  it("程度设为不变时不加滤镜", () => {
    const none = { fadeDistance: 3, minOpacity: 1, minSaturation: 1, minBrightness: 1 };
    expect(dimFor(undefined, none).opacity).toBe(1);
    expect(dimFilter(dimFor(undefined, none))).toBeUndefined();
  });
});

describe("设置校验", () => {
  it("没有保存过或内容损坏时用默认值", () => {
    for (const text of [null, "", "{broken", "[]", "3", "null"]) {
      expect(parseSettings(text)).toEqual(DEFAULT_SETTINGS);
    }
  });

  it("只保存了一部分时，其余用默认值", () => {
    const settings = parseSettings('{"focus":{"fadeDistance":2},"canvas":{"minimap":false}}');
    expect(settings.focus.fadeDistance).toBe(2);
    expect(settings.focus.minOpacity).toBe(DEFAULT_SETTINGS.focus.minOpacity);
    expect(settings.canvas.minimap).toBe(false);
    expect(settings.colors).toEqual(DEFAULT_SETTINGS.colors);
  });

  it("超范围的数字收回范围内，距离取整", () => {
    const settings = sanitizeSettings({
      focus: { fadeDistance: 99.4, minOpacity: -3, minBrightness: 0 },
      canvas: { edgeWidth: 100, segmentWidth: 2.6, nodeColorWidth: 0 },
    });
    expect(settings.focus.fadeDistance).toBe(10);
    expect(settings.focus.minOpacity).toBe(0);
    expect(settings.focus.minBrightness).toBe(0.2);
    expect(settings.canvas.edgeWidth).toBe(6);
    expect(settings.canvas.segmentWidth).toBe(3);
    expect(settings.canvas.nodeColorWidth).toBe(1);
  });

  it("类型不对的值用默认值", () => {
    const settings = sanitizeSettings({
      focus: { enabled: "yes", fadeDistance: "3" },
      canvas: { edgeStyle: "wavy", defaultDirection: 1 },
    });
    expect(settings.focus).toEqual(DEFAULT_SETTINGS.focus);
    expect(settings.canvas.edgeStyle).toBe("bezier");
    expect(settings.canvas.defaultDirection).toBe("linear");
  });

  it("节点颜色样式支持环绕、四向色条和无", () => {
    expect(DEFAULT_SETTINGS.canvas.nodeColorStyle).toBe("wrap");
    expect(DEFAULT_SETTINGS.canvas.nodeColorWidth).toBe(2);
    expect(NODE_COLOR_STYLES).toEqual([
      "wrap",
      "bar",
      "top",
      "right",
      "bottom",
      "none",
    ]);
    for (const style of NODE_COLOR_STYLES) {
      expect(
        sanitizeSettings({ canvas: { nodeColorStyle: style } }).canvas.nodeColorStyle,
      ).toBe(style);
    }
    expect(
      sanitizeSettings({ canvas: { nodeColorStyle: "colorful" } }).canvas.nodeColorStyle,
    ).toBe(DEFAULT_SETTINGS.canvas.nodeColorStyle);
  });

  it("颜色只接受固定格式，不能把别的内容带进样式", () => {
    const settings = sanitizeSettings({
      colors: {
        relations: { supports: "red; background: url(x)", contains: "#ABCDEF" },
        nodeTypes: { Question: "var(--x)", other: "#000000" },
      },
    });
    expect(settings.colors.relations.supports).toBe(DEFAULT_SETTINGS.colors.relations.supports);
    expect(settings.colors.relations.contains).toBe("#abcdef");
    expect(settings.colors.nodeTypes.Question).toBe(DEFAULT_SETTINGS.colors.nodeTypes.Question);
    expect(settings.colors.nodeTypes).not.toHaveProperty("other");
    expect(isHexColor("#12345")).toBe(false);
  });

  it("设置转成字符串再读回不变", () => {
    expect(parseSettings(JSON.stringify(DEFAULT_SETTINGS))).toEqual(DEFAULT_SETTINGS);
  });
});

describe("自由设置（严格校验）", () => {
  it("完整的默认设置可以通过", () => {
    expect(parseSettingsStrict(JSON.stringify(DEFAULT_SETTINGS))).toEqual({
      ok: true,
      settings: DEFAULT_SETTINGS,
    });
  });

  it("缺少的项用默认值，不算错误", () => {
    const result = parseSettingsStrict('{"focus":{"fadeDistance":7}}');
    expect(result.ok && result.settings.focus.fadeDistance).toBe(7);
  });

  it("不是 JSON 时报语法错误", () => {
    expect(parseSettingsStrict("{oops")).toEqual({ ok: false, syntaxError: true });
  });

  it("逐项报出写错、超范围和不认识的键", () => {
    const result = parseSettingsStrict(
      JSON.stringify({
        focus: { fadeDistance: 99 },
        canvas: { edgeStyle: "wavy" },
        colors: { relations: { supports: "red" } },
        extra: 1,
      }),
    );
    expect(result).toEqual({
      ok: false,
      syntaxError: false,
      paths: ["focus.fadeDistance", "canvas.edgeStyle", "colors.relations.supports", "extra"],
    });
  });

  it("根不是对象时报错", () => {
    expect(parseSettingsStrict("[]").ok).toBe(false);
    expect(parseSettingsStrict("3").ok).toBe(false);
  });

  it("大写的颜色不算错误", () => {
    expect(parseSettingsStrict('{"colors":{"relations":{"supports":"#ABCDEF"}}}').ok).toBe(true);
  });
});

describe("握手里的客户端名字", () => {
  const initialize = (clientInfo: unknown) => ({
    jsonrpc: "2.0",
    id: 1,
    method: "initialize",
    params: { clientInfo },
  });

  it("读出名字和版本", () => {
    expect(clientsInBody(initialize({ name: "Claude Code", version: "2.0" }))).toEqual([
      { name: "Claude Code", version: "2.0" },
    ]);
  });

  it("批量请求里也能找到", () => {
    expect(
      clientsInBody([{ method: "ping", id: 2 }, initialize({ name: "a" })]),
    ).toEqual([{ name: "a", version: "" }]);
  });

  it("其他请求和格式不对的内容不算", () => {
    for (const body of [
      null,
      3,
      "x",
      { method: "tools/list", params: { clientInfo: { name: "x" } } },
      initialize(null),
      initialize({ name: 3 }),
      initialize({ name: "   " }),
    ]) {
      expect(clientsInBody(body)).toEqual([]);
    }
  });

  it("名字是客户端自己写的，要限制长度", () => {
    const [client] = clientsInBody(initialize({ name: "x".repeat(500), version: "y".repeat(500) }));
    expect(client!.name).toHaveLength(80);
    expect(client!.version).toHaveLength(80);
  });
});

describe("面板尺寸", () => {
  it("限制在合理范围内", () => {
    expect(clampPanel("left", 10)).toBe(0);
    expect(clampPanel("left", 100)).toBe(140);
    expect(clampPanel("right", 0)).toBe(0);
    expect(clampPanel("left", 5000)).toBe(700);
    expect(clampPanel("toolbar", 100.4)).toBe(100);
  });

  it("损坏或陌生的存储内容不影响启动", () => {
    expect(parsePanelSizes(null)).toEqual({});
    expect(parsePanelSizes("{broken")).toEqual({});
    expect(parsePanelSizes("[1,2]")).toEqual({});
    expect(parsePanelSizes('{"left":"wide","right":null,"other":5}')).toEqual({});
  });

  it("读回时也会限制范围", () => {
    expect(parsePanelSizes('{"left":99999,"right":300}')).toEqual({ left: 700, right: 300 });
  });

  it("宽度用百分比封顶，没设置的面板不写变量", () => {
    expect(panelStyleVars({ left: 300 })).toEqual({ "--rg-left": "min(300px, 40%)" });
    expect(panelStyleVars({})).toEqual({});
  });
});
