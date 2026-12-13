import {
  type DynamoDBDocumentClient,
  GetCommand,
  PutCommand,
  type PutCommandInput,
  UpdateCommand,
} from "@aws-sdk/lib-dynamodb";
import { TABLE_PARTITION_KEY } from "@incidentlens/contracts";
import { traced } from "../observability/xray";

export type Item = Record<string, unknown> & { pk: string };

/** Optimistic lock: write only if `attribute` still holds `expected` (`undefined` = item must not exist). */
export interface PutCondition {
  attribute: string;
  expected: number | undefined;
}

export interface Table {
  get(pk: string): Promise<Item | undefined>;
  /** Resolves to `false` when the condition was not met. */
  put(item: Item, condition?: PutCondition): Promise<boolean>;
  update(pk: string, set: Record<string, unknown>): Promise<void>;
}

export class DynamoTable implements Table {
  constructor(
    private readonly tableName: string,
    private readonly client: DynamoDBDocumentClient,
  ) {}

  get(pk: string): Promise<Item | undefined> {
    return traced("DynamoDB.GetItem", async () => {
      const { Item } = await this.client.send(
        // The frontend polls right after creating an incident, and the daily counters are compare-and-swap.
        new GetCommand({ TableName: this.tableName, Key: { [TABLE_PARTITION_KEY]: pk }, ConsistentRead: true }),
      );
      return Item as Item | undefined;
    });
  }

  put(item: Item, condition?: PutCondition): Promise<boolean> {
    return traced("DynamoDB.PutItem", async () => {
      const conditional: Partial<PutCommandInput> =
        condition === undefined
          ? {}
          : condition.expected === undefined
            ? { ConditionExpression: "attribute_not_exists(#pk)", ExpressionAttributeNames: { "#pk": TABLE_PARTITION_KEY } }
            : {
                ConditionExpression: "#a = :expected",
                ExpressionAttributeNames: { "#a": condition.attribute },
                ExpressionAttributeValues: { ":expected": condition.expected },
              };
      try {
        await this.client.send(new PutCommand({ TableName: this.tableName, Item: item, ...conditional }));
        return true;
      } catch (error) {
        if (error instanceof Error && error.name === "ConditionalCheckFailedException") return false;
        throw error;
      }
    });
  }

  update(pk: string, set: Record<string, unknown>): Promise<void> {
    return traced("DynamoDB.UpdateItem", async () => {
      const names = Object.keys(set);
      await this.client.send(
        new UpdateCommand({
          TableName: this.tableName,
          Key: { [TABLE_PARTITION_KEY]: pk },
          UpdateExpression: `SET ${names.map((_, i) => `#n${i} = :v${i}`).join(", ")}`,
          ExpressionAttributeNames: Object.fromEntries(names.map((name, i) => [`#n${i}`, name])),
          ExpressionAttributeValues: Object.fromEntries(names.map((name, i) => [`:v${i}`, set[name]])),
        }),
      );
    });
  }
}

export class MemoryTable implements Table {
  readonly items = new Map<string, Item>();

  async get(pk: string): Promise<Item | undefined> {
    const item = this.items.get(pk);
    return item && { ...item };
  }

  async put(item: Item, condition?: PutCondition): Promise<boolean> {
    if (condition) {
      const current = this.items.get(item.pk);
      const met = condition.expected === undefined ? !current : current?.[condition.attribute] === condition.expected;
      if (!met) return false;
    }
    this.items.set(item.pk, { ...item });
    return true;
  }

  async update(pk: string, set: Record<string, unknown>): Promise<void> {
    this.items.set(pk, { ...this.items.get(pk), ...set, pk });
  }
}
