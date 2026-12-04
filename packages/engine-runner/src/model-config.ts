import { join } from "node:path";
import { ModelRuntime } from "@earendil-works/pi-coding-agent";

// auth.json and models-store.json are both written to stateDir: pi defaults to next to models.json (the config dir must stay read-only), and without authPath it would also read the user's ~/.pi/agent/auth.json.
// Secrets only come via "$ENV" references in models.json.
export async function loadModelRuntime(modelsPath: string, stateDir: string): Promise<ModelRuntime> {
  const runtime = await ModelRuntime.create({ authPath: join(stateDir, "auth.json"), modelsStorePath: join(stateDir, "models-store.json"), modelsPath });
  const err = runtime.getError();
  if (err) throw new Error(`invalid models config ${modelsPath}: ${err}`);
  return runtime;
}
