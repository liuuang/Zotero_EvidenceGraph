import { assert } from "chai";
import { win } from "../_helpers";
import { app } from "../p1/_ui";
import { config, version } from "../../../package.json";
import { UPDATE_REPOSITORY } from "../../../src/domain/updates";

describe("插件更新检查运行环境", function () {
  it("使用主窗口请求 API 读取清单，不依赖插件全局 AbortController", async () => {
    const window = win();
    const original = window.fetch;
    let requested = false;
    try {
      window.fetch = async (_url: string, options: any) => {
        requested = true;
        assert.instanceOf(options.signal, window.AbortSignal);
        return { ok: true, status: 200, json: async () => ({
          addons: { [config.addonID]: { updates: [{
            version,
            update_link: `https://github.com/${UPDATE_REPOSITORY}/releases/download/v${version}/research-graph-for-zotero.xpi`,
          }] } },
        }) };
      };
      const result = await app().handlers.checkPluginUpdate();
      assert.isTrue(requested);
      assert.equal(result.status, "current");
    } finally {
      window.fetch = original;
    }
  });
});
