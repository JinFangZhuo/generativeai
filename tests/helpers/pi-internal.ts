import { realpathSync } from "node:fs";
import { join } from "node:path";

// pi does not export its internal modules; import them by file path for drift tests to compare against
// Since T24-2 pi-coding-agent is only a root devDependency (engine-runner no longer depends on it)
const PI_PKG = realpathSync(join(import.meta.dirname, "../../node_modules/@earendil-works/pi-coding-agent"));
export const importPiInternal = (rel: string) => import(join(PI_PKG, rel));
