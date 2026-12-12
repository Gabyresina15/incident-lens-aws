import { retrieveHandler } from "../pipeline/run";
import { getDeps } from "../runtime/deps";

export const handler = retrieveHandler(getDeps);
