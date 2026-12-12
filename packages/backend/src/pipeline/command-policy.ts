/**
 * Which AWS CLI operations a runbook may suggest. This is a deny list: it covers deletion and
 * arbitrary code or query execution, not every command that could do harm. Reversible mitigations
 * (disable-rule, put-function-concurrency, reboot, stop) are deliberately allowed.
 */

/** Part of the result cache key: bump it whenever the rules change, so cached runbooks are redone. */
export const COMMAND_POLICY_VERSION = 2;

const NAME = /^[a-z][a-z0-9-]*$/;
const READ_ONLY = /^(describe|get|list)-/;
const DELETING = /^(batch-)?(delete|terminate|destroy|purge|remove|deregister|reset|release)(-|$)/;
const BLOCKED_OPERATIONS = new Set([
  // Writes that can carry deletions.
  "batch-write-item",
  "transact-write-items",
  "execute-change-set",
  "schedule-key-deletion",
  // Arbitrary code or queries.
  "send-command",
  "start-session",
  "start-automation-execution",
  "execute-command",
  "execute-statement",
  "batch-execute-statement",
  "execute-transaction",
  "start-query-execution",
  "ssh",
]);
const BLOCKED_S3 = new Set(["rm", "rb", "mv"]);

export function isBlockedCommand(command: string): boolean {
  const [, service = "", operation = "", ...args] = command.split(/\s+/);
  // Global options ahead of the operation (`aws --region x ec2 ...`) would hide it, so none are allowed there.
  if (!NAME.test(service) || !NAME.test(operation)) return true;
  if (service === "s3") {
    // The CLI accepts abbreviated options, so `--del` also means `--delete`.
    return BLOCKED_S3.has(operation) || (operation === "sync" && args.some((arg) => arg.startsWith("--de")));
  }
  if (READ_ONLY.test(operation)) return false;
  return DELETING.test(operation) || BLOCKED_OPERATIONS.has(operation);
}
