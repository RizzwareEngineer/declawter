import { homedir } from "node:os";
import { join } from "node:path";
import { image } from "./places.ts";
import { createPlugin } from "./plugin.ts";

export default createPlugin({
  detailsFile: join(homedir(), ".declawter", "details.json"),
  image,
  closedPolicy: join(import.meta.dirname, "closed.json"),
});
