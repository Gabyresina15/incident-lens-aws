import { App } from "aws-cdk-lib";
import { loadStackConfig } from "../lib/config";
import { IncidentLensStack } from "../lib/incident-lens-stack";

const app = new App();
// No `env`: the template stays account and region agnostic.
new IncidentLensStack(app, "IncidentLens", { config: loadStackConfig(app.node) });
