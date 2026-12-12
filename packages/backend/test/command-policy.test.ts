import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { isBlockedCommand } from "../src/pipeline/command-policy";

describe("runbook command policy", () => {
  it.each([
    "aws dynamodb delete-table --table-name SessionsTable",
    "aws ec2 terminate-instances --instance-ids i-0abc",
    "aws sqs purge-queue --queue-url https://example.test/q",
    "aws ecr batch-delete-image --repository-name api",
    "aws events remove-targets --rule r --ids 1",
    "aws kms schedule-key-deletion --key-id k",
    "aws dynamodb batch-write-item --request-items file://items.json",
    "aws cloudformation execute-change-set --change-set-name c",
    "aws s3 rm s3://bucket/key --recursive",
    "aws s3 rb s3://bucket --force",
    "aws s3 mv s3://bucket/a s3://bucket/b",
    "aws s3 sync . s3://bucket --delete",
    "aws s3 sync . s3://bucket --del",
    "aws ssm send-command --document-name AWS-RunShellScript --instance-ids i-0abc",
    "aws ecs execute-command --cluster c --task t --command sh --interactive",
    "aws rds-data execute-statement --sql x",
    "aws --region us-east-1 dynamodb delete-table --table-name t",
    "aws dynamodb --region us-east-1 delete-table --table-name t",
  ])("blocks %s", (command) => expect(isBlockedCommand(command)).toBe(true));

  it.each([
    "aws events disable-rule --name ledger-reconciliation-nightly",
    "aws lambda put-function-concurrency --function-name f --reserved-concurrent-executions 0",
    "aws rds reboot-db-instance --db-instance-identifier orders",
    "aws rds restore-db-instance-from-db-snapshot --db-instance-identifier orders",
    "aws cloudfront create-invalidation --distribution-id E1 --paths /index.html",
    "aws kms cancel-key-deletion --key-id k",
    "aws secretsmanager list-secrets --include-planned-deletion",
    "aws s3 sync s3://a s3://b --dryrun",
    "aws s3 cp s3://a/k s3://b/k",
  ])("allows %s", (command) => expect(isBlockedCommand(command)).toBe(false));

  it("allows every command in the seed postmortems", () => {
    const corpus = readFileSync(new URL("../../../corpus/postmortems/postmortems.json", import.meta.url), "utf8");
    const commands = [...corpus.matchAll(/"(aws [^"]+)"/g)].map((m) => m[1]!);
    expect(commands.length).toBeGreaterThan(20);
    expect(commands.filter(isBlockedCommand)).toEqual([]);
  });
});
