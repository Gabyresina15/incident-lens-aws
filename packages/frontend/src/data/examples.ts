import emfScreenshotUrl from "../../../../docs/screenshots/cloudwatch-emf.png?url";
import bedrockDenied from "./examples/bedrock-operation-not-allowed.txt?raw";
import cloudfrontFailed from "./examples/cloudfront-create-failed.txt?raw";
import diagnoseLatency from "./examples/diagnose-latency.txt?raw";

export interface Example {
  id: string;
  label: string;
  title: string;
  service: string;
  logs: string;
  /** Where the lines come from; shown in the UI and in the README. */
  source: string;
  screenshotUrl?: string;
}

/** Real log lines only. An example fills the form; its diagnosis comes from a live run. */
export const EXAMPLES: Example[] = [
  {
    id: "cloudfront-create-failed",
    label: "Deploy fallido en CloudFormation",
    title: "El despliegue de IncidentLens en CloudFormation falla",
    service: "CloudFormation",
    logs: cloudfrontFailed.trim(),
    source:
      "eventos FAILED de CloudFormation del stack de este proyecto (us-east-2, 12/12/2026), sin ARN ni identificadores de cuenta",
  },
  {
    id: "bedrock-operation-not-allowed",
    label: "Bedrock rechaza las invocaciones",
    title: "Bedrock responde ValidationException: Operation not allowed",
    service: "Amazon Bedrock",
    logs: bedrockDenied.trim(),
    source:
      "eventos de error de AWS CloudTrail de la cuenta de este proyecto (InvokeModel y Converse, us-east-1 y us-east-2, 12 al 14/12/2026), una línea por evento y sin identificadores de cuenta",
  },
  {
    id: "diagnose-latency",
    label: "Latencia de la Lambda Diagnose",
    title: "La etapa Diagnose tarda hasta 14 segundos",
    service: "Lambda Diagnose",
    logs: diagnoseLatency.trim(),
    source:
      "líneas REPORT del grupo de logs IncidentLens-DiagnoseLogs de este mismo stack (CloudWatch, us-east-2), leídas el 15/12/2026. Captura: métricas EMF reales del 14/12/2026",
    screenshotUrl: emfScreenshotUrl,
  },
];
