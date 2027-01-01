import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";

const output = ".scaffold/editions";
mkdirSync(output, { recursive: true });

for (const locale of ["zh-CN", "en-US"]) {
  const result = spawnSync(process.execPath, [process.env.npm_execpath, "run", "build"], {
    stdio: "inherit",
    env: { ...process.env, ZOTERO_PACKAGE_LOCALE: locale },
  });
  if (result.error) throw result.error;
  if (result.status !== 0) process.exit(result.status ?? 1);

  const folder = ".scaffold/build-" + locale;
  const filename = "research-graph-for-zotero-" + locale + ".xpi";
  copyFileSync(folder + "/" + filename, output + "/" + filename);
  const update = locale === "en-US" ? "update-en-US.json" : "update-zh-CN.json";
  copyFileSync(folder + "/update.json", output + "/" + update);

  if (locale === "zh-CN") {
    // Older versions of the in-app updater require the historical XPI filename.
    const legacyName = "research-graph-for-zotero.xpi";
    copyFileSync(output + "/" + filename, output + "/" + legacyName);
    const pkg = JSON.parse(readFileSync("package.json", "utf8"));
    const manifest = JSON.parse(readFileSync(folder + "/update.json", "utf8"));
    const [entry] = manifest.addons[pkg.config.addonID].updates;
    entry.update_link = entry.update_link.replace(filename, legacyName);
    writeFileSync(output + "/update.json", JSON.stringify(manifest, null, 2) + "\n");
  }
}
