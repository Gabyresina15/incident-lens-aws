import { diagnoseHandler } from "../pipeline/run";
import { getDeps } from "../runtime/deps";

export const handler = diagnoseHandler(getDeps);
