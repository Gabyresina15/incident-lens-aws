import { Aws } from "aws-cdk-lib";
import { PolicyStatement } from "aws-cdk-lib/aws-iam";

const GEO_PREFIX = /^(us|us-gov|eu|apac|jp|au|global)\./;

/** InvokeModel on exactly one model, either a foundation model or an inference profile. */
export function invokeModelStatements(region: string, modelId: string): PolicyStatement[] {
  const actions = ["bedrock:InvokeModel"];
  if (!GEO_PREFIX.test(modelId)) {
    const resources = [`arn:${Aws.PARTITION}:bedrock:${region}::foundation-model/${modelId}`];
    return [new PolicyStatement({ actions, resources })];
  }
  const profileArn = `arn:${Aws.PARTITION}:bedrock:${region}:${Aws.ACCOUNT_ID}:inference-profile/${modelId}`;
  return [
    new PolicyStatement({ actions, resources: [profileArn] }),
    // A profile may route to several regions; the model is reachable only through this profile.
    new PolicyStatement({
      actions,
      resources: [`arn:${Aws.PARTITION}:bedrock:*::foundation-model/${modelId.replace(GEO_PREFIX, "")}`],
      conditions: { StringLike: { "bedrock:InferenceProfileArn": profileArn } },
    }),
  ];
}
