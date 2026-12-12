import { verifyHandler } from "../pipeline/run";
import { getDeps } from "../runtime/deps";

export const handler = verifyHandler(getDeps);
