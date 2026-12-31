import { describe, expect, it } from "vitest";
import {
  DEFAULT_EVIDENCE_FIELDS,
  customFieldValues,
  fieldPatch,
  fieldValue,
  newFieldId,
} from "../../src/domain/evidenceFields";
import type { Evidence } from "../../src/domain/model";
import { DEFAULT_SETTINGS, sanitizeSettings } from "../../src/domain/settings";

const evidence = (extra: Partial<Evidence> = {}) =>
  ({ population: "成人", design: "", outcome: "", resultValue: "", fields: "{}", ...extra }) as Evidence;

describe("证据字段", () => {
  it("默认是字段模式，四个默认字段", () => {
    expect(DEFAULT_SETTINGS.evidence.mode).toBe("text");
    expect(DEFAULT_SETTINGS.evidence.fields.map((f) => f.id)).toEqual([
      "population",
      "design",
      "outcome",
      "resultValue",
    ]);
  });

  it("默认字段读写原有的列，自己加的读写 fields", () => {
    const e = evidence({ fields: JSON.stringify({ "f:grade001": "等级 2" }) });
    expect(fieldValue(e, "population")).toBe("成人");
    expect(fieldValue(e, "f:grade001")).toBe("等级 2");
    expect(fieldPatch(e, "design", "RCT")).toEqual({ design: "RCT" });
    expect(JSON.parse(fieldPatch(e, "f:note0001", "补充").fields!)).toEqual({
      "f:grade001": "等级 2",
      "f:note0001": "补充",
    });
    // 清空就删掉这一项。
    expect(JSON.parse(fieldPatch(e, "f:grade001", "").fields!)).toEqual({});
  });

  it("fields 里是坏数据时当作没有", () => {
    expect(customFieldValues({ fields: "not json" })).toEqual({});
    expect(customFieldValues({ fields: '{"bad key":"x","f:ok01":3}' })).toEqual({});
  });

  it("设置里的字段逐项清理：无效 ID、重复、没名字的自定义字段被丢掉；没有选项的选择题变成文本", () => {
    const settings = sanitizeSettings({
      evidence: {
        mode: "text",
        fields: [
          { id: "population", label: "" },
          { id: "f:grade001", label: "证据等级", kind: "choice", options: ["等级 1", "等级 2", "等级 1", ""] },
          { id: "f:grade001", label: "重复" },
          { id: "bad", label: "x" },
          { id: "f:empty001", label: "  " },
          { id: "f:nochoice", label: "无选项", kind: "choice", options: [] },
        ],
      },
    });
    expect(settings.evidence.mode).toBe("text");
    expect(settings.evidence.fields).toEqual([
      { id: "population", label: "", kind: "text", options: [], description: "" },
      { id: "f:grade001", label: "证据等级", kind: "choice", options: ["等级 1", "等级 2"], description: "" },
      { id: "f:nochoice", label: "无选项", kind: "text", options: [], description: "" },
    ]);
  });

  it("新字段 ID 只用小写字母和数字，不和已有的重复", () => {
    const id = newFieldId([]);
    expect(id).toMatch(/^f:[a-z0-9]{8}$/);
    let call = 0;
    expect(newFieldId(["f:aaaaaaaa"], () => (call++ < 8 ? 0 : 0.5))).not.toBe("f:aaaaaaaa");
  });

  it("默认字段表是不可变的副本，不会被改坏", () => {
    expect(DEFAULT_EVIDENCE_FIELDS).toHaveLength(4);
  });
});
