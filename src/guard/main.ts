import { homedir } from "node:os";
import { join } from "node:path";
import { startGuard } from "./server.ts";

const { port } = await startGuard({
  port: Number(process.env.DECLAWTER_GUARD_PORT ?? 50551),
  host: process.env.DECLAWTER_GUARD_HOST ?? "127.0.0.1",
  detailsFile: join(homedir(), ".declawter", "details.json"),
});
console.log(`The personal data guard listens on port ${port}`);
