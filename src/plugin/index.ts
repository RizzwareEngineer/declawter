import { homedir } from "node:os";
import { join } from "node:path";
import { image } from "./places.ts";
import { createPlugin } from "./plugin.ts";

export default createPlugin({
  detailsFile: join(homedir(), ".declawter", "details.json"),
  tokenFile: join(homedir(), ".declawter", "1password-token"),
  image,
  closedPolicy: join(import.meta.dirname, "closed.json"),
});
