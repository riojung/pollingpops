import { parentPort, workerData } from "node:worker_threads";
import type {
  extractSource,
  SourceExtractionError,
  SourceExtractionInput,
} from "./source-extraction.js";

if (!parentPort) throw new Error("Source extraction worker requires a parent port");

const extension = import.meta.url.endsWith(".ts") ? "ts" : "js";
const moduleUrl = new URL(`./source-extraction.${extension}`, import.meta.url).href;
const extraction = (await import(moduleUrl)) as {
  extractSource: typeof extractSource;
  SourceExtractionError: typeof SourceExtractionError;
};
try {
  const result = await extraction.extractSource(workerData as SourceExtractionInput);
  parentPort.postMessage({ result });
} catch (error) {
  parentPort.postMessage({
    error: error instanceof Error ? error.message : "Source extraction failed",
    code: error instanceof extraction.SourceExtractionError ? error.code : undefined,
  });
}
