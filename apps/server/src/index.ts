import { loadConfig } from "./config.js";
import { startServer } from "./start-server.js";

await startServer(loadConfig());
