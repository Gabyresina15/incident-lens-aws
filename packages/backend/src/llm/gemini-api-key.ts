import { GetSecretValueCommand, type GetSecretValueCommandOutput, SecretsManagerClient } from "@aws-sdk/client-secrets-manager";
import { traced } from "../observability/xray";

/** The part of SecretsManagerClient used here, so tests can pass a fake. */
export interface SecretsClientLike {
  send(command: GetSecretValueCommand): Promise<GetSecretValueCommandOutput>;
}

export interface ApiKeySource {
  get(): Promise<string>;
  /** Drops the cached value, so a rotated secret is read again. */
  invalidate(): void;
}

/** Never quote the secret in an error: these messages end up in logs and X-Ray. */
function keyFromSecret(name: string, secret: string | undefined): string {
  const text = secret?.trim();
  if (!text) throw new Error(`Secret ${name} has no string value`);
  if (!text.startsWith("{")) return text;
  let apiKey: unknown;
  try {
    apiKey = (JSON.parse(text) as { apiKey?: unknown }).apiKey;
  } catch {
    // JSON.parse errors echo part of the input, so the original error is dropped.
    throw new Error(`Secret ${name} looks like JSON but cannot be parsed`);
  }
  if (typeof apiKey !== "string" || !apiKey.trim()) throw new Error(`Secret ${name} has no "apiKey" string`);
  return apiKey.trim();
}

/**
 * `GEMINI_SECRET_NAME` (Lambda) wins and is cached while the container is warm;
 * `GEMINI_API_KEY` is only for local ingest and evals, when no secret name is set.
 */
export function createApiKeySource(
  env: Record<string, string | undefined>,
  client?: SecretsClientLike,
): ApiKeySource {
  const secretName = env.GEMINI_SECRET_NAME?.trim();
  let cached: Promise<string> | undefined;

  const read = async (): Promise<string> => {
    if (!secretName) {
      const local = env.GEMINI_API_KEY?.trim();
      if (!local) throw new Error("Set GEMINI_SECRET_NAME (Lambda) or GEMINI_API_KEY (local) to use Gemini");
      return local;
    }
    const secrets = client ?? new SecretsManagerClient({});
    const out = await traced("SecretsManager.GetSecretValue", () =>
      secrets.send(new GetSecretValueCommand({ SecretId: secretName })),
    );
    return keyFromSecret(secretName, out.SecretString);
  };

  return {
    get() {
      // A failed read is not cached: the next call tries again.
      cached ??= read().catch((error: unknown) => {
        cached = undefined;
        throw error;
      });
      return cached;
    },
    invalidate() {
      cached = undefined;
    },
  };
}
