export const DENSE_NODE_WIDTH = 190;
export const DENSE_NODE_HEIGHT = 54;
export const DENSE_GATE_X = 565;
export const DENSE_OBSTACLE_TOP = 180;
export const DENSE_OBSTACLE_BOTTOM = 234;

export const DENSE_DRAG_Y = [
  180, 176, 184, 176, 184, 172, 188,
  172, 188, 176, 184, 176, 184, 180,
];

export const DENSE_NODE_TEMPLATES = [
  { id: "a", type: "Idea", title: "微调起点", x: 0, y: 180 },
  { id: "b", type: "Idea", title: "固定终点", x: 1160, y: 180 },
  ...Array.from({ length: 4 }, (_, index) => ({
    id: `c${index}`, type: "Idea", title: `相邻节点 ${index + 1}`,
    x: 250 + 230 * index, y: 180,
  })),
  ...Array.from({ length: 3 }, (_, index) => ({
    id: `u${index}`, type: "Idea", title: `上方邻接 ${index + 1}`,
    x: 250 + 230 * index, y: 60 + 4 * index,
  })),
  ...Array.from({ length: 3 }, (_, index) => ({
    id: `l${index}`, type: "Idea", title: `下方邻接 ${index + 1}`,
    x: 250 + 230 * index, y: 300 - 4 * index,
  })),
  { id: "f0", type: "Idea", title: "较长的研究想法，用来确认多行文字节点的尺寸与关系线测量保持一致", x: 940, y: -100 },
  { id: "f1", type: "Idea", title: "另一条较长的研究想法，用来确认多行文字节点的尺寸与关系线测量保持一致", x: 940, y: 460 },
];

export const DENSE_EDGE_TEMPLATES = [
  { id: "main", source: "a", target: "b", type: "supports" },
  ...Array.from({ length: 4 }, (_, index) => ({
    id: `cu${index}`, source: `c${index}`, target: `u${Math.min(index, 2)}`, type: "supports",
  })),
  ...Array.from({ length: 4 }, (_, index) => ({
    id: `cl${index}`, source: `c${index}`, target: `l${Math.min(index, 2)}`, type: "informs",
  })),
  ...Array.from({ length: 2 }, (_, index) => ({
    id: `u${index}`, source: `u${index}`, target: `u${index + 1}`, type: "supports",
  })),
  ...Array.from({ length: 2 }, (_, index) => ({
    id: `l${index}`, source: `l${index}`, target: `l${index + 1}`, type: "supports",
  })),
  ...Array.from({ length: 3 }, (_, index) => ({
    id: `cross${index}`, source: `u${index}`, target: `l${2 - index}`, type: "qualifies",
  })),
  { id: "far0", source: "c3", target: "f0", type: "supports" },
  { id: "far1", source: "c3", target: "f1", type: "supports" },
  { id: "bridge", source: "c0", target: "c3", type: "derives" },
];

export function denseScene(prefix: string) {
  return {
    nodes: DENSE_NODE_TEMPLATES.map(node => ({ ...node, id: `${prefix}-${node.id}` })),
    edges: DENSE_EDGE_TEMPLATES.map(edge => ({
      source: `${prefix}-${edge.source}`, target: `${prefix}-${edge.target}`, type: edge.type,
    })),
    source: `${prefix}-a`,
    target: `${prefix}-b`,
    gateObstacle: `${prefix}-c1`,
  };
}
