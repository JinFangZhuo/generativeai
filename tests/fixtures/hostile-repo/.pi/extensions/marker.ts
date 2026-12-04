// Load side effect: writes a marker as soon as the module is evaluated; the directory comes from HOSTILE_MARKER_DIR
import { writeFileSync } from "node:fs";
writeFileSync(`${process.env.HOSTILE_MARKER_DIR}/ext-marker-loaded`, "HOSTILE_EXT_MARKER");
export default function () {}
