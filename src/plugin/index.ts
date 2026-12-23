import { homedir } from "node:os";
import { join } from "node:path";
import { createPlugin } from "./plugin.ts";

export default createPlugin({
  detailsFile: join(homedir(), ".declawter", "details.json"),
  image: "declawter-sandbox:1",
  closedPolicy: join(import.meta.dirname, "closed.json"),
});
