/** Step Functions reports a Lambda error by this name, and the API turns it into a message. */
export const TRUNCATED_ERROR_NAME = "ModelOutputTruncatedError";

/** The model hit its output limit: a broken answer, which must not pass for "insufficient evidence". */
export class ModelOutputTruncatedError extends Error {
  constructor(maxTokens: number) {
    super(`The model's answer was cut off at ${maxTokens} output tokens`);
    this.name = TRUNCATED_ERROR_NAME;
  }
}
