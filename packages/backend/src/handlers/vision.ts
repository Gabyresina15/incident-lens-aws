import { visionHandler } from "../pipeline/run";
import { getDeps } from "../runtime/deps";

export const handler = visionHandler(getDeps);
