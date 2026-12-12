import { GetObjectCommand, PutObjectCommand, type S3Client } from "@aws-sdk/client-s3";
import { traced } from "../observability/xray";

export interface ObjectStore {
  /** `undefined` when the object does not exist. */
  get(key: string): Promise<Uint8Array | undefined>;
  put(key: string, body: string | Uint8Array, contentType: string): Promise<void>;
}

export class S3ObjectStore implements ObjectStore {
  constructor(
    private readonly bucket: string,
    private readonly client: S3Client,
  ) {}

  get(key: string): Promise<Uint8Array | undefined> {
    return traced("S3.GetObject", async () => {
      try {
        const out = await this.client.send(new GetObjectCommand({ Bucket: this.bucket, Key: key }));
        return await out.Body?.transformToByteArray();
      } catch (error) {
        // Without s3:ListBucket a missing key is reported as AccessDenied.
        if (error instanceof Error && ["NoSuchKey", "AccessDenied"].includes(error.name)) return undefined;
        throw error;
      }
    });
  }

  put(key: string, body: string | Uint8Array, contentType: string): Promise<void> {
    return traced("S3.PutObject", async () => {
      await this.client.send(
        new PutObjectCommand({ Bucket: this.bucket, Key: key, Body: body, ContentType: contentType }),
      );
    });
  }
}

/** In-memory store for tests, evals and local runs. */
export class MemoryObjectStore implements ObjectStore {
  readonly objects = new Map<string, Uint8Array>();
  readonly reads: string[] = [];

  async get(key: string): Promise<Uint8Array | undefined> {
    this.reads.push(key);
    return this.objects.get(key);
  }

  async put(key: string, body: string | Uint8Array): Promise<void> {
    this.objects.set(key, typeof body === "string" ? new TextEncoder().encode(body) : body);
  }
}

export async function getText(store: ObjectStore, key: string): Promise<string | undefined> {
  const bytes = await store.get(key);
  return bytes && new TextDecoder().decode(bytes);
}

export async function getJson(store: ObjectStore, key: string): Promise<unknown> {
  const text = await getText(store, key);
  return text === undefined ? undefined : JSON.parse(text);
}

export const putJson = (store: ObjectStore, key: string, value: unknown): Promise<void> =>
  store.put(key, JSON.stringify(value), "application/json");
