import { assert } from "chai";
import { EMPTY_DIRECTORY, type DirectoryLayout } from "../../../src/domain/directory";
import { Z, waitFor } from "../_helpers";
import {
  app, byTestId, closeWorkbench, frameWindow, openWorkbench, seedGraph, waitTestId,
} from "../p1/_ui";

describe("directory top-level drop", function () {
  this.timeout(60000);

  it("shows a blue line without moving rows and detaches the dropped child", async () => {
    await closeWorkbench();
    const projectId = `directory-top-drop-${Date.now()}`;
    const parent = `${projectId}-parent`;
    const child = `${projectId}-child`;
    const previous = await app().handlers.getUiState({ key: "directory" });
    const directory: Record<string, DirectoryLayout> = JSON.parse(previous || "{}");
    directory[projectId] = {
      ...EMPTY_DIRECTORY,
      mode: "independent",
      parents: { [child]: parent },
    };
    await seedGraph(projectId, [
      { id: parent, type: "Question", title: "Parent", x: 0, y: 0 },
      { id: child, type: "Idea", title: "Child", x: 300, y: 0 },
    ], [{ source: parent, target: child, type: "contains" }]);
    await app().handlers.setUiState({ key: "directory", value: JSON.stringify(directory) });

    try {
      await openWorkbench();
      Z().ResearchGraph.hooks.dispatch({ type: "focusNode", projectId, nodeId: parent });
      const firstRow = await waitTestId(`directory-node-${parent}`);
      const source = await waitTestId(`directory-node-${child}`);
      const indentation = () => source.closest("li")?.style.paddingLeft;
      await waitFor(() => parseFloat(indentation() ?? "0") > 0, { label: "child starts indented" });
      const firstRowTop = firstRow.getBoundingClientRect().top;
      const frame = frameWindow();
      const dataTransfer = new frame.DataTransfer();
      const dispatch = (target: Element, type: string) => target.dispatchEvent(new frame.DragEvent(type, {
        bubbles: true,
        cancelable: true,
        dataTransfer,
      }));
      assert.isNull(byTestId("directory-drop-root"));

      dispatch(source, "dragstart");
      const dropZone = await waitTestId("directory-drop-root");
      const line = () => frame.getComputedStyle(dropZone, "::after");
      dropZone.style.color = "var(--rg-accent)";
      assert.equal(dropZone.textContent.trim(), "", "the top drop zone contains no text");
      assert.equal(frame.getComputedStyle(dropZone).position, "absolute");
      assert.equal(line().height, "2px");
      assert.equal(line().backgroundColor, frame.getComputedStyle(dropZone).color, "the line uses the blue accent");
      assert.closeTo(firstRow.getBoundingClientRect().top, firstRowTop, 0.01, "starting the drag preserves row position");

      assert.isFalse(dispatch(dropZone, "dragover"), "the line accepts the child");
      await waitFor(() => line().opacity === "1", { label: "drop line highlights" });
      assert.closeTo(firstRow.getBoundingClientRect().top, firstRowTop, 0.01, "highlighting preserves row position");
      assert.isFalse(dispatch(dropZone, "drop"));
      await waitFor(() => !byTestId("directory-drop-root"), { label: "drop line dismissed" });
      await waitFor(async () => {
        const text = await app().handlers.getUiState({ key: "directory" });
        const saved: DirectoryLayout | undefined = JSON.parse(text || "{}")[projectId];
        return saved?.parents !== undefined && saved.parents[child] === undefined;
      }, { label: "child saved without a directory parent" });
      await waitFor(() => byTestId(`directory-node-${child}`)?.closest("li")?.style.paddingLeft === "0px",
        { label: "child is displayed at the top level" });
      const graph = await app().repository.getGraph(projectId);
      assert.isTrue(graph.edges.some(edge => edge.sourceId === parent && edge.targetId === child));
    } finally {
      await closeWorkbench();
      await app().handlers.setUiState({ key: "directory", value: previous ?? "{}" });
    }
  });
});
