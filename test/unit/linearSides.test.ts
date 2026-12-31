import { describe, expect, it } from "vitest";
import { linearLayout } from "../../src/domain/layout";

const n = (id: string, type: string) => ({ id, type }) as never;
const l = (source: string, target: string, relation = "supports") => ({ source, target, relation });
const place = (nodes: never[], links: ReturnType<typeof l>[]) => {
  const at = new Map(linearLayout(nodes, links).map(p => [p.nodeId, p]));
  return (id: string) => at.get(id)!;
};

describe("线性排版的辅助节点不跨过主线", () => {
  it("证据只支持理由时，和理由放在主线同一侧", () => {
    const at = place(
      [n("h", "Idea"), n("c", "Idea"), n("w", "Warrant"), n("e", "EvidenceRecord"), n("p", "Paper")],
      [l("h", "c"), l("w", "c"), l("e", "w"), l("e", "p", "cites")],
    );
    const main = at("c").y;
    expect(Math.sign(at("e").y - main)).toBe(Math.sign(at("w").y - main));
    expect(Math.sign(at("p").y - main)).toBe(Math.sign(at("w").y - main));
    // 来源从左边接入理由，线不用绕到理由背后。
    expect(at("e").x).toBeLessThan(at("w").x);
  });

  it("证据同时连主张和理由时也跟理由同侧", () => {
    const at = place(
      [n("c", "Idea"), n("w", "Warrant"), n("e", "EvidenceRecord")],
      [l("w", "c"), l("e", "w"), l("e", "c")],
    );
    expect(Math.sign(at("e").y - at("c").y)).toBe(Math.sign(at("w").y - at("c").y));
  });

  it("多条证据支持同一理由时不重叠", () => {
    const at = place(
      [n("c", "Idea"), n("w", "Warrant"), n("e1", "EvidenceRecord"), n("e2", "EvidenceRecord"), n("e3", "EvidenceRecord")],
      [l("w", "c"), l("e1", "w"), l("e2", "w"), l("e3", "w")],
    );
    const ids = ["c", "w", "e1", "e2", "e3"];
    for (const a of ids) for (const b of ids) {
      if (a >= b) continue;
      expect(Math.abs(at(a).x - at(b).x) >= 190 || Math.abs(at(a).y - at(b).y) >= 90, `${a} ${b}`).toBe(true);
    }
  });

  it("只连主张的证据仍在主线下方", () => {
    const at = place([n("c", "Idea"), n("e", "EvidenceRecord")], [l("e", "c")]);
    expect(at("e").y).toBeGreaterThan(at("c").y);
  });
});
