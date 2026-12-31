import { expect, it } from "vitest";
import {
  exportPluginSettings,
  importPluginSettings,
} from "../../src/domain/pluginSettingsFile";
import { sanitizeSettings } from "../../src/domain/settings";
import { features, setFeature } from "../../src/domain/features";
const manifest = {
  id: "sample-kit",
  name: "示例插件",
  version: "1",
  author: "",
  description: "",
  nodeTypes: [],
  relations: [],
};
it("插件导出往返保留内置开关、配置和外部清单，不携带节点关系数据", () => {
  const source = setFeature(
    sanitizeSettings({
      plugins: [manifest],
      rootAutoCreate: false,
      canvas: { showHierarchyEdges: true },
    }),
    "paper",
    false,
  );
  const file = JSON.parse(JSON.stringify(exportPluginSettings(source)));
  expect(file.nodeTypes).toBeUndefined();
  expect(file.relations).toBeUndefined();
  expect(file.evidence).toBeUndefined();
  const local = sanitizeSettings({
    nodeTypes: { labels: { Question: "保留问题" } },
    relations: { labels: { supports: "保留关系" } },
    canvas: { edgeWidth: 5 },
  });
  const result = importPluginSettings(local, file);
  expect(features(result).paper).toBe(false);
  expect(features(result).evidence).toBe(false);
  expect(result.plugins[0]?.id).toBe("sample-kit");
  expect(result.rootAutoCreate).toBe(false);
  expect(result.canvas).toEqual(local.canvas);
  expect(result.nodeTypes).toEqual(local.nodeTypes);
  expect(result.relations).toEqual(local.relations);
  expect(result.canvas.edgeWidth).toBe(5);
});
it("非法开关或后续插件冲突不会部分修改当前设置", () => {
  const local = sanitizeSettings({});
  const snapshot = JSON.stringify(local);
  const file = exportPluginSettings(sanitizeSettings({ plugins: [manifest] }));
  expect(() =>
    importPluginSettings(local, { ...file, enabled: { paper: "bad" } }),
  ).toThrow();
  expect(() =>
    importPluginSettings(local, {
      ...file,
      plugins: [manifest, { ...manifest, id: "paper" }],
    }),
  ).toThrow();
  expect(JSON.stringify(local)).toBe(snapshot);
});
it("插件蓝点选项兼容旧配置，可关闭并往返保存", () => {
  expect(sanitizeSettings({}).dev.showModifiedMarks).toBe(true);
  const settings = sanitizeSettings({ dev: { showModifiedMarks: false } });
  expect(
    sanitizeSettings(JSON.parse(JSON.stringify(settings))).dev.showModifiedMarks,
  ).toBe(false);
});
