/**
 * Which AWS CLI commands a runbook may suggest: read-only ones, by allow list. Anything not listed
 * here is rejected, so a new or unusual operation is refused until someone adds it.
 */

/** Part of the result cache key: bump it when this policy or the verifier's rules change. */
export const RULES_VERSION = 3;

const NAME = /^[a-z][a-z0-9-]*$/;
const READ_VERB = /^(describe|get|list)-/;
/** Read-only operations whose name does not start with one of those verbs. */
const ALSO_READ_ONLY: Record<string, RegExp> = {
  logs: /^(filter-log-events|start-query|tail)$/,
  s3: /^ls$/,
  s3api: /^head-/,
};
/** `get-` operations that hand out credentials, tokens, passwords or secret values, in any service. */
const HANDS_OUT_SECRETS =
  /^get-(.*-)?(token|credentials|password|password-data|secret-value)$|^get-(credentials|open-id-token|cluster-credentials|tokens|data-access|instance-access|compute-access)/;
/** `get-` operations that write a local file. */
const WRITES_A_FILE: Record<string, RegExp> = { s3api: /^get-object(-torrent)?$/ };
/** Options that redirect the request or reveal secrets. The CLI accepts abbreviations, hence the prefixes. */
const RISKY_OPTION = /^--(endp|with-d|include-v|no-verify)/;

export function isReadOnlyCommand(command: string): boolean {
  const [program, service = "", operation = "", ...args] = command.split(/\s+/);
  // Global options ahead of the operation (`aws --region x ec2 ...`) would hide it, so none are allowed there.
  if (program !== "aws" || !NAME.test(service) || !NAME.test(operation)) return false;
  if (args.some((arg) => RISKY_OPTION.test(arg) || /fileb?:\/\//.test(arg))) return false;
  if (HANDS_OUT_SECRETS.test(operation) || WRITES_A_FILE[service]?.test(operation)) return false;
  return READ_VERB.test(operation) || (ALSO_READ_ONLY[service]?.test(operation) ?? false);
}
