interface SubsegmentLike {
  addError(error: Error): void;
  close(): void;
}
interface SegmentLike {
  addNewSubsegment(name: string): SubsegmentLike;
}
export interface Tracer {
  getSegment(): SegmentLike | undefined;
}

let tracer: Promise<Tracer | undefined> | undefined;

/** Lambda sets AWS_XRAY_DAEMON_ADDRESS when active tracing is on; anywhere else tracing is a no-op. */
async function loadTracer(): Promise<Tracer | undefined> {
  if (!process.env.AWS_XRAY_DAEMON_ADDRESS) return undefined;
  try {
    const mod = await import("aws-xray-sdk-core");
    const xray = mod.default ?? mod;
    xray.setContextMissingStrategy("IGNORE_ERROR");
    return { getSegment: () => xray.getSegment() };
  } catch {
    return undefined;
  }
}

/** Tests inject a tracer; `undefined` restores environment detection. */
export function setTracer(next: Tracer | undefined): void {
  tracer = next ? Promise.resolve(next) : undefined;
}

/** Runs `work` inside an X-Ray subsegment. Tracing failures never affect the work. */
export async function traced<T>(name: string, work: () => Promise<T>): Promise<T> {
  let subsegment: SubsegmentLike | undefined;
  try {
    subsegment = (await (tracer ??= loadTracer()))?.getSegment()?.addNewSubsegment(name);
  } catch {
    subsegment = undefined;
  }
  if (!subsegment) return work();
  try {
    return await work();
  } catch (error) {
    try {
      subsegment.addError(error instanceof Error ? error : new Error(String(error)));
    } catch {
      // ignore
    }
    throw error;
  } finally {
    try {
      subsegment.close();
    } catch {
      // ignore
    }
  }
}
