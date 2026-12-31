import {assert} from "chai";
import {PluginUpdateService} from "../../../src/host/updateService";
import {config} from "../../../package.json";
describe("automatic updates",function(){it("enables default and preserves explicit disable across service instances",async()=>{
 const {AddonManager}=ChromeUtils.importESModule("resource://gre/modules/AddonManager.sys.mjs") as any;
 const key=`${config.prefsPrefix}.automaticUpdates`;const saved=Zotero.Prefs.get(key,true);Zotero.Prefs.clear(key,true);
 const addon=await AddonManager.getAddonByID(config.addonID);const before=addon.applyBackgroundUpdates;
 try {
 addon.applyBackgroundUpdates=AddonManager.AUTOUPDATE_DEFAULT;
 const service=new PluginUpdateService();assert.isTrue(await service.getAutomaticUpdates());
 assert.equal(addon.applyBackgroundUpdates,AddonManager.AUTOUPDATE_ENABLE);
 assert.isFalse(await service.setAutomaticUpdates(false));
 addon.applyBackgroundUpdates=AddonManager.AUTOUPDATE_DEFAULT;
 assert.isFalse(await new PluginUpdateService().getAutomaticUpdates());
 assert.equal(addon.applyBackgroundUpdates,AddonManager.AUTOUPDATE_DISABLE);
 assert.isTrue(await service.setAutomaticUpdates(true));
 addon.applyBackgroundUpdates=AddonManager.AUTOUPDATE_DISABLE;
 assert.isTrue(await new PluginUpdateService().getAutomaticUpdates());
 assert.equal(addon.applyBackgroundUpdates,AddonManager.AUTOUPDATE_ENABLE);
 } finally {addon.applyBackgroundUpdates=before;if(typeof saved === "boolean") Zotero.Prefs.set(key,saved,true);else Zotero.Prefs.clear(key,true);}
});});
