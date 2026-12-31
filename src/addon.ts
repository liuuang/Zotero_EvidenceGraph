import type { App } from "./host/app";
import { closeWorkbench, openWorkbench } from "./host/workbenchTab";
import { createHooks } from "./hooks";

export class Addon {
  readonly data = {
    initialized: false,
    startupError: null as string | null,
    env: __env__,
  };

  app: App | null = null;

  readonly host = { openWorkbench, closeWorkbench };

  readonly hooks = createHooks(this);
}
