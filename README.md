# IncidentLens v2 (War-Room Edition)

Requiere Node >= 22.12.

```bash
npm ci
npm run typecheck
npm test
npx cdk synth        # no despliega ni necesita credenciales
```

Configuración: copiar `.env.example` a `.env`, o pasar `-c KEY=valor` a `cdk`.

## Estructura

| Ruta | Contenido | Estado |
| --- | --- | --- |
| `packages/contracts/` | Schemas Zod, tipos, `BedrockPort`, `MockBedrockPort` | listo |
| `fixtures/sample-result.json` | `IncidentResult` de ejemplo, validado por tests | listo |
| `infra/` | Stack CDK | listo |
| `packages/backend/` | `api` funcional; `vision`, `retrieve`, `diagnose`, `verify` son stubs | por implementar |
| `packages/frontend/`, `corpus/`, `evals/` | solo `package.json` | por implementar |

## API

| Ruta | Body | Respuesta |
| --- | --- | --- |
| `POST /uploads` | `UploadRequest` | `UploadResponse` (presigned POST, máx. 2 MB) |
| `POST /incidents` | `IncidentInput` | `CreateIncidentResponse` |
| `GET /incidents/{id}` | | `GetIncidentResponse` |

La API no tiene autenticación.

## Convenciones para quienes implementen

- Importar tipos, límites, claves de S3/DynamoDB y nombres de métricas desde `@incidentlens/contracts`.
- `rrfScore` es RRF **normalizado** a 0..1 (`normalizedRrf`).
- Las aristas del grafo van de causa a efecto.
- `parsedLogs` guarda las líneas citadas y su contexto (máx. 500), con el número de línea original.
- Falta el adaptador real de `BedrockPort` (AWS SDK): va en `packages/backend/`.
- El índice se sube a la raíz del bucket de artefactos como `runbooks-index.json`. Solo `uploads/` y `runs/` expiran.
- Estado entre etapas: máx. 256 KB; los datos grandes van a `runs/<incidentId>/`.
- Al agregar dependencias cambia `package-lock.json`; ante un conflicto, regenerarlo con `npm install`.
