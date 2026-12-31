import { config } from "../package.json";
import { Addon } from "./addon";

const zotero = _globalThis.Zotero as unknown as Record<string, unknown>;

if (!zotero[config.addonInstance]) {
  zotero[config.addonInstance] = new Addon();
}
