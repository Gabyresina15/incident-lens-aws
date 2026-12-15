# IncidentLens v2 (War-Room Edition)

**Copiloto serverless de triage de incidentes en producción**, con grafo causal respaldado por citas verificables, RAG híbrido y abstención segura.

> **☁️ AWS en producción (`us-east-2`)** · definido con AWS CDK en [`infra/`](infra/lib/incident-lens-stack.ts)
>
> **Amazon S3** (sitio web y artefactos) · **API Gateway** HTTP API · **AWS Lambda** (5 funciones) · **Step Functions** Express · **DynamoDB** on-demand · **Secrets Manager** · **CloudWatch** (logs, métricas EMF, dashboard y alarma) · **X-Ray** · **SNS** · **AWS Budgets** · **IAM** (un rol por función)
>
> **Amazon Bedrock** está implementado y testeado ([provider](packages/backend/src/bedrock/aws-bedrock-port.ts) + [tests](packages/backend/test/bedrock.test.ts) con cliente simulado), pero el acceso de la cuenta está pendiente (caso de AWS Support). Por eso el LLM en vivo es **Gemini**, externo a AWS, con la API key en Secrets Manager.

[![CI](https://github.com/Gabyresina15/incident-lens-aws/actions/workflows/ci.yml/badge.svg)](https://github.com/Gabyresina15/incident-lens-aws/actions/workflows/ci.yml)
![Node 22](https://img.shields.io/badge/Node.js-22-339933)
![TypeScript strict](https://img.shields.io/badge/TypeScript-strict-3178C6)
![AWS CDK v2](https://img.shields.io/badge/AWS%20CDK-v2-FF9900)

- 🌐 **App desplegada en AWS (`us-east-2`):** http://incidentlens-spabucket48e1059f-dqqr1abbztwn.s3-website.us-east-2.amazonaws.com/

> 🎥 **Video Demo:** VIDEO_URL

**Hackathon AWS desde Cero (Código Facilito)** · Reto 5: Productividad laboral · Equipo Individual **F762**

## El problema

Ante un incidente en producción, un equipo SRE/DevOps tiene que cruzar logs, gráficas de alarmas y postmortems dispersos. Estimamos que eso puede llevar de 15 a 45 minutos (es una estimación, no una medición de este proyecto). Un copiloto LLM genérico puede además inventar causas raíz o sugerir comandos peligrosos.

**Impacto estimado:** las corridas en vivo del 14/12 tardaron entre 7,5 y 17 s, frente a un triage manual que estimamos en 15–45 minutos. Es una estimación, no una medición: no cronometramos a una persona con los mismos casos, y el resultado sigue necesitando revisión humana.

## Qué hace IncidentLens

- **Entrada multimodal:** logs y, opcionalmente, una captura de alarmas (PNG, JPEG o WEBP). La captura suma contexto; sin líneas de log no hay diagnóstico.
- **Grafo causal interactivo:** cada nodo y arista conserva solo citas que aparecen **literalmente** en la línea de log o en el postmortem citado.
- **Runbook de solo lectura:** cada paso es un único comando `aws` de una lista de operaciones permitidas (`describe-*`, `get-*`, `list-*`, consultas de logs y pocas más). Cualquier otra cosa se descarta como `UNSAFE_COMMAND`. Nada se ejecuta solo: se copia y lo revisa una persona.
- **Redacción antes del modelo:** claves, tokens, contraseñas y e-mails de formatos conocidos se reemplazan en los logs sin mover los números de línea.
- **Abstención explícita:** si la evidencia no alcanza, responde `INSUFFICIENT_EVIDENCE` en lugar de adivinar.

**Probarlo:** los tres botones bajo el rótulo *Ejemplo ilustrativo* (Checkout / DB 504, Auth / 429 Spike y Abstention Case) muestran ejemplos ilustrativos escritos a mano ([`corpus/demos/`](corpus/demos/)): no son corridas del modelo. Sus tiempos y tokens no son mediciones, y su runbook puede incluir un paso que modifica recursos, que un análisis real hoy descartaría. Para un análisis real, seguí [Probalo en 1 minuto](#probalo-en-1-minuto).

## Probalo en 1 minuto

1. Abrí la [app desplegada](http://incidentlens-spabucket48e1059f-dqqr1abbztwn.s3-website.us-east-2.amazonaws.com/). Arranca mostrando un ejemplo ilustrativo.
2. Tocá **Analizar incidente en vivo**, escribí el título, pegá las líneas de log y confirmá con **Ejecutar análisis en vivo**.
3. Probá los dos casos. **Cambiá el título entre corridas:** un caso ya diagnosticado con los mismos datos vuelve desde la caché, sin ejecutar el pipeline.

**Caso que diagnostica** · título: `Users cannot log in` · fuente: [`evals/golden.jsonl`](evals/golden.jsonl), línea 3 (`clear-03`)

```text
2026-11-03T13:43:00.353Z INFO cart-api GET /cart 200 41ms
2026-11-03T13:43:01.394Z INFO deploy-agent heartbeat ok
2026-11-03T13:43:02.310Z INFO cart-api GET /cart 200 41ms
2026-11-03T13:43:03.989Z ERROR auth-service TLS handshake failed: certificate has expired (notAfter=2026-11-02T23:59:59Z)
2026-11-03T13:43:05.516Z INFO search-service reindex batch completed in 812ms
2026-11-03T13:43:05.669Z ERROR auth-service listener :8443 rejected 214 connections: x509 certificate expired
2026-11-03T13:43:06.753Z INFO health-check all targets healthy
2026-11-03T13:43:08.636Z ERROR web-bff token validation failed calling auth-service: x509: certificate has expired or is not yet valid
2026-11-03T13:43:09.696Z ERROR web-bff POST /login returned 502
2026-11-03T13:43:11.899Z INFO checkout-api GET /health 200 3ms
```

**Caso que se abstiene** (hay síntomas, pero no la causa) · título: `Gateway returning 504` · fuente: [`evals/golden.jsonl`](evals/golden.jsonl), línea 29 (`abstain-06`)

```text
2026-11-03T12:01:01.738Z INFO search-service reindex batch completed in 812ms
2026-11-03T12:01:03.318Z INFO checkout-api GET /health 200 3ms
2026-11-03T12:01:03.369Z ERROR api-gateway POST /checkout status=504 integrationLatencyMs=29001
2026-11-03T12:01:04.774Z DEBUG metrics-agent flushed 120 datapoints
2026-11-03T12:01:05.209Z ERROR api-gateway GET /cart status=504 integrationLatencyMs=29000
2026-11-03T12:01:07.671Z INFO cart-api GET /cart 200 41ms
2026-11-03T12:01:08.532Z ERROR api-gateway POST /orders status=504 integrationLatencyMs=29002
2026-11-03T12:01:09.036Z INFO cart-api GET /cart 200 41ms
```

Se espera `DIAGNOSED` e `INSUFFICIENT_EVIDENCE`, como en el [reporte de evaluación](evals/report.live.md). Ese reporte corre en local con un corpus de 12 postmortems y la app usa 40, así que el resultado en vivo puede variar. Usá solo datos de prueba.

## Arquitectura

### 1. Serverless en AWS

```mermaid
flowchart TB
  U["SRE / DevOps<br/>(navegador)"]

  subgraph WEB["Frontend (SPA React)"]
    CF["CloudFront + OAC<br/>ENABLE_CLOUDFRONT=true (default)"]
    SPA[("S3 SPA Bucket")]
  end

  APIGW["API Gateway HTTP API<br/>throttling 5 RPS"]
  API["Lambda Api"]

  subgraph SFN["Step Functions Express"]
    V["Lambda Vision"] --> R["Lambda Retrieve"] --> D["Lambda Diagnose"] --> VF["Lambda Verify"]
  end

  S3[("S3 Artifacts<br/>uploads/ · runs/ · runbooks-index.json")]
  DDB[("DynamoDB on-demand<br/>estado · caché SHA-256 · cuotas diarias")]
  SM["Secrets Manager<br/>API key (solo con gemini)"]

  PORT{{"BedrockPort<br/>LLM_PROVIDER"}}
  AB["AwsBedrockPort (default)"]
  GP["GeminiPort"]
  BR["Amazon Bedrock<br/>Nova Lite + Titan Embed V2"]
  GM["Gemini API<br/>(externa a AWS)"]

  U -->|"HTTPS"| CF
  CF --> SPA
  U -.->|"HTTP: S3 website, ENABLE_CLOUDFRONT=false"| SPA
  U -->|"REST"| APIGW
  APIGW --> API
  U -->|"presigned POST"| S3
  API --> S3
  API --> DDB
  API -->|"StartExecution"| V
  SFN <--> S3
  VF --> DDB
  SFN -.->|"MarkFailed"| DDB
  V --> PORT
  R --> PORT
  D --> PORT
  PORT --> AB --> BR
  PORT --> GP --> GM
  V -.-> SM
  R -.-> SM
  D -.-> SM
```

Observabilidad y costos:

```mermaid
flowchart LR
  L["5 funciones Lambda"] -->|"logs y métricas EMF"| CW["CloudWatch<br/>Logs + Dashboard"]
  L -->|"trazas"| XR["AWS X-Ray"]
  SF["Step Functions"] -->|"trazas"| XR
  SF -->|"logs de error"| CW
  B["AWS Budgets<br/>alertas USD 10 y USD 25"] --> SNS["SNS"]
  SF -->|"ejecuciones fallidas"| AL["CloudWatch Alarm"] --> SNS
```

![Ejecución de Step Functions Express](docs/screenshots/stepfunctions-execution.png)

*No es una captura de la consola: imagen generada a partir de datos reales obtenidos por CLI (tiempos de una traza X-Ray y `aws stepfunctions describe-state-machine`). Los workflows Express no exponen `get-execution-history`.*

### 2. Pipeline de 4 etapas y guardia determinística

```mermaid
flowchart TD
  IN["Logs (+ captura opcional)"] --> V["1. Vision<br/>redacta secretos, copia los logs y lee la captura;<br/>si la lectura falla, sigue solo con logs"]
  V --> R["2. Retrieve: RAG híbrido<br/>denso 512-dim + BM25, fusión RRF<br/>top 4 de 40 postmortems"]
  R --> D["3. Diagnose<br/>borrador: grafo causal, citas y runbook"]
  D --> Z

  subgraph VERIFY["4. Verify: código determinístico, sin LLM"]
    Z["Validación Zod de cada cita, nodo, arista y paso"] --> Q["Cada cita debe ser substring literal de su fuente"]
    Q --> G["Se descartan nodos, aristas y pasos sin citas verificadas"]
    G --> C["Runbook: un solo comando aws de la lista<br/>de solo lectura, sin encadenado, pipes,<br/>redirecciones ni variables"]
  end

  C --> X{"¿Evidencia suficiente<br/>para una causa raíz?"}
  X -->|"sí"| OK["DIAGNOSED"]
  X -->|"no"| NO["INSUFFICIENT_EVIDENCE<br/>rootCauseNodeId: null, runbook: null"]
```

`Verify` se abstiene si el modelo no encontró causa raíz, si no hay logs ni captura legible, si la causa raíz no tiene al menos una cita verificada de un log (una captura o un postmortem viejo no alcanzan), si quedan menos de 2 citas verificadas o si la confianza es menor a 0,3. Una cita que es solo un timestamp o un nivel de log no cuenta. Si la respuesta del modelo se corta por el límite de tokens, el análisis termina como `FAILED` con ese motivo, no como falta de evidencia. Código: [`packages/backend/src/pipeline/verify.ts`](packages/backend/src/pipeline/verify.ts).

### Cómo se rechaza una cita inventada

`Verify` busca cada cita del modelo, carácter por carácter, en la línea de log o en el postmortem que dice citar. Si no está, la descarta y la anota en **Audit & Hallucination Guard**.
Los nodos, aristas y pasos que quedan sin ninguna cita verificada se eliminan; si la causa raíz pierde su respaldo en los logs, la respuesta pasa a `INSUFFICIENT_EVIDENCE`.
El test [`verify.test.ts`, línea 87](packages/backend/test/verify.test.ts#L87) inyecta seis citas malas (parafraseada, línea equivocada, postmortem inexistente, entre otras) y comprueba que se rechazan las seis.

## Servicios AWS utilizados

Todos los recursos están en [`infra/lib/incident-lens-stack.ts`](infra/lib/incident-lens-stack.ts).

| Servicio AWS | Rol en IncidentLens | Archivo / Recurso CDK | Guardrail de costo o seguridad |
| --- | --- | --- | --- |
| S3 (SPA) | Aloja el frontend | `SpaBucket` | Privado con CloudFront. En modo S3 website es de lectura pública y solo HTTP |
| CloudFront (opcional) | HTTPS y CDN | `Distribution` | OAC, redirección a HTTPS, headers de seguridad, `PRICE_CLASS_100` |
| API Gateway HTTP API | `POST /uploads`, `POST /incidents`, `GET /incidents/{id}` | `HttpApi`, `DefaultStage` | 5 RPS (burst 5); CORS limitado al sitio (en modo website, también `localhost:5173`) |
| Lambda (Node 22, ARM64) | `Api`, `Vision`, `Retrieve`, `Diagnose`, `Verify` | `*Function`, `*Role` | Un rol por función; concurrencia reservada 5 por defecto |
| Step Functions Express | Orquesta las 4 etapas | `Pipeline` | Timeout de 5 min; reintentos ante throttling; `MarkFailed` si una etapa falla |
| S3 (artefactos) | Uploads, resultados e índice RAG | `ArtifactsBucket` | Sin acceso público, TLS obligatorio; `uploads/` y `runs/` expiran a los 7 días; subidas de hasta 2 MB, con tope de 50 por día (`MAX_DAILY_UPLOADS`) |
| DynamoDB | Estado, caché por SHA-256 y contadores diarios | `Table` | `PAY_PER_REQUEST`, TTL, lecturas consistentes; `MAX_DAILY_LIVE_CALLS` (200 llamadas al modelo por día) y `MAX_DAILY_UPLOADS` (50 subidas), luego HTTP 429 |
| Secrets Manager | API key de Gemini (solo con `gemini`) | `secretsmanager:GetSecretValue` | Solo `Vision`, `Retrieve` y `Diagnose`, solo ese secreto; CloudFormation no guarda su valor |
| Amazon Bedrock | Inferencia y embeddings por defecto | `bedrock-policy.ts` | `bedrock:InvokeModel` acotado a cada modelo configurado |
| CloudWatch | Métricas EMF, logs, dashboard y alarma | `Dashboard`, `PipelineFailures`, `*Logs` | Alarma a SNS ante una ejecución fallida o vencida; logs con retención de 1 semana |
| X-Ray | Trazas de Lambda, Step Functions y subsegmentos propios | `tracing: ACTIVE`, `tracingEnabled` | Sin datos de ejecución en los logs de Step Functions |
| Budgets + SNS | Alertas de gasto y de fallos | `MonthlyBudget`, `BudgetAlerts` | Avisa a los USD 10 y 25 reales (no frena el gasto); con `BUDGET_ALERT_EMAIL` llegan por email |

### Diseño Port/Adapter y CloudFront opcional

- **`LLM_PROVIDER=bedrock|gemini`.** El pipeline solo conoce la interfaz `BedrockPort`. El default es Amazon Bedrock (`AwsBedrockPort`, Nova Lite + Titan Embed V2). `GeminiPort` usa `gemini-3.5-flash-lite` y `gemini-embedding-2`, con la key en Secrets Manager. Se elige por configuración: no hay conmutación automática.
- **`ENABLE_CLOUDFRONT=true|false`.** El default es CloudFront con OAC; `false` sirve la SPA desde S3 website hosting.
- **Por qué existen:** la cuenta AWS (plan Free, nueva) espera la verificación de CloudFront y Bedrock. Con `gemini` + S3 website el pipeline serverless corre en vivo en `us-east-2`. Los caminos de Bedrock y CloudFront están implementados, pero todavía no se probaron en vivo.

## Resultados

### Evaluación del pipeline con modelo real (30 casos, corrida local)

Fuente: [`evals/report.live.md`](evals/report.live.md). El pipeline corre en la máquina local, con almacenamiento en memoria; solo el modelo (`gemini-3.5-flash-lite` + `gemini-embedding-2`) es real. Los casos son sintéticos.

- **Alcance de la recuperación:** la evaluación elige los 4 mejores entre **12** postmortems de muestra (`packages/backend/fixtures/corpus/`). El despliegue elige 4 entre **40**, así que Recall@4 y MRR no se pueden trasladar a producción.
- **Root Cause Accuracy:** proporción de los casos que debían diagnosticarse en los que la respuesta es `DIAGNOSED` y el **servicio** del nodo causa raíz coincide con el esperado. No evalúa la explicación, el grafo ni el runbook.
- **Versión medida:** una corrida del 14/12/2026 con la verificación, el prompt y la redacción actuales. Se repite con `npm run eval -w @incidentlens/evals`; el modelo no es determinista y los números pueden variar.

| Métrica | Valor | Base |
| --- | --- | --- |
| Recall@4 (4 de 12) | 1.000 | casos con postmortem relevante |
| MRR | 1.000 | casos con postmortem relevante |
| Root Cause Accuracy | 100% | casos que debían diagnosticarse |
| Citation Precision | 100% | citas del resultado final |
| Draft Citation Acceptance | 100% | citas propuestas por el modelo |
| Abstention Recall | 1.000 | casos que debían abstenerse |
| Abstention Precision | 1.000 | abstenciones emitidas |
| Abstention F1 | 1.000 | |
| Citations Checked | 84 | |

**Los 30 casos pasaron: 23 diagnósticos y 7 abstenciones esperadas.** En esta corrida el verificador no tuvo que descartar ninguna de las 84 citas, así que no muestra al guardrail rechazando nada; ese comportamiento lo cubren los tests. Son 30 casos sintéticos y una sola corrida: no garantiza el mismo resultado con incidentes reales.

### Ejecuciones en vivo contra la API en `us-east-2`

Con `gemini-3.5-flash-lite`. Son mediciones registradas por el autor; no se reproducen desde el repositorio.

**Versión actual (14/12/2026):** las corridas en vivo tardaron entre 7,5 s y 17 s.

**Versión anterior del pipeline** (se conserva como referencia):

| | Incidente #1: Checkout / PaymentsDB 504 | Incidente #2: logs insuficientes o ambiguos |
| --- | --- | --- |
| Estado | `DIAGNOSED` | `INSUFFICIENT_EVIDENCE` |
| Resultado | 6 citas verificadas, 0 rechazadas | `rootCauseNodeId: null`, `runbook: null` |
| `VISION` | 211 ms | 147 ms |
| `RAG` | 1.198 ms | 660 ms |
| `CONVERSE` | 4.593 ms | 1.243 ms |
| `VERIFY` | 496 ms | 313 ms |
| Suma de etapas | 6.498 ms | 2.363 ms |
| Tokens (in / out) | 1.892 / 1.817 | 1.613 / 90 |

## Limitaciones conocidas

- **Idiomas mezclados:** la UI está en español y el modelo responde en inglés.
- **Recuperación RAG:** en algunos casos puede devolver 0 postmortems (en investigación).
- **Ejemplo inicial:** el chip de modelo que muestra (un ID de Amazon Nova) es ilustrativo; no es el modelo que corre en vivo.
- **La API no tiene autenticación.** El throttling y los topes diarios acotan el costo, no el acceso: cualquiera puede agotar el cupo del día.
- **Una cita literal no prueba causalidad:** `Verify` comprueba que el texto citado existe, no que sustente la conclusión.
- **Solo lectura no es inocuo:** un `get-*` puede mostrar configuración o datos sensibles (por ejemplo, variables de entorno de una Lambda). La lista rechaza las operaciones conocidas que entregan credenciales o secretos, pero conviene revisar cada comando. No admite `kubectl`: el contrato solo acepta comandos `aws`. Reglas: [`command-policy.ts`](packages/backend/src/pipeline/command-policy.ts).
- **La redacción reconoce formatos conocidos, no todo secreto,** y no puede tapar lo que se ve en una captura. El texto original queda en S3 hasta 7 días.
- Con `gemini`, los logs (ya redactados) y las capturas (sin redactar) salen de AWS hacia Google. No envíes datos sensibles.
- En modo S3 website, el sitio va por HTTP sin cifrar.
- La evaluación no mide la lectura de capturas: sus dos casos con imagen usan un PNG en blanco.
- Los resultados expiran a los 7 días.

## Estructura del monorepo

```text
├── packages/
│   ├── contracts/   # Schemas Zod, tipos, límites y BedrockPort
│   ├── backend/     # 5 handlers Lambda, pipeline, RAG, adaptadores LLM
│   └── frontend/    # SPA React + Vite + React Flow
├── infra/           # Stack AWS CDK v2
├── corpus/          # 40 postmortems sintéticos y 3 demos ilustrativas
├── evals/           # 30 casos, métricas y reportes
└── fixtures/        # IncidentResult de ejemplo
```

## Correr offline

Requiere Node >= 22.12. No necesita credenciales.

```bash
npm ci
npm run typecheck
npm test
npm run eval:mock                             # modelo simulado, escribe evals/report.md
npm run dev -w @incidentlens/frontend         # UI en modo Demo
```

## Desplegar en AWS con CDK v2

Requiere AWS CLI con credenciales. Los ejemplos son para Bash (en PowerShell: `$env:NOMBRE="valor"`).

```bash
npm ci
export AWS_REGION=us-east-2
npx cdk bootstrap                             # una vez por cuenta y región
```

**Opción A: Bedrock + CloudFront (default).** Requiere acceso a los modelos en Bedrock.

```bash
export BEDROCK_REGION=us-east-1
export BEDROCK_MODEL_ID=us.amazon.nova-lite-v1:0
export BEDROCK_EMBED_MODEL_ID=amazon.titan-embed-text-v2:0

npx cdk deploy
npm run ingest -w @incidentlens/backend       # índice con embeddings Titan
```

**Opción B: Gemini + Secrets Manager + S3 website.**

```bash
read -rs GEMINI_API_KEY && export GEMINI_API_KEY   # pegar la key; no queda en el historial
aws secretsmanager create-secret \
  --name incidentlens/gemini-api-key --secret-string "$GEMINI_API_KEY"

npx cdk deploy -c LLM_PROVIDER=gemini \
  -c GEMINI_SECRET_NAME=incidentlens/gemini-api-key \
  -c ENABLE_CLOUDFRONT=false
LLM_PROVIDER=gemini npm run ingest -w @incidentlens/backend
```

**Después, en ambas opciones**, con los outputs que imprime `cdk deploy`:

```bash
aws s3 cp packages/backend/dist/runbooks-index.json s3://<ArtifactsBucketName>/runbooks-index.json
VITE_API_BASE_URL=<ApiUrl> npm run build -w @incidentlens/frontend
aws s3 sync packages/frontend/dist s3://<SpaBucketName> --delete
# Solo con CloudFront:
aws cloudfront create-invalidation --distribution-id <DistributionId> --paths "/*"
```

Opciones útiles (`-c CLAVE=valor` o archivo `.env`, ver [`.env.example`](.env.example)):

- `RESERVED_CONCURRENCY=none`: para cuentas con cuota baja de concurrencia.
- `BUDGET_ALERT_EMAIL=...`: recibe las alertas de presupuesto.

Detalles del pipeline y la ingesta: [`packages/backend/README.md`](packages/backend/README.md).

## Evidencia visual

### App en vivo

![App en vivo en AWS](docs/screenshots/app-live.png)

### Mapa de servicios (AWS X-Ray)

![Trazas en X-Ray](docs/screenshots/xray-traces.png)

*No es una captura de la consola: mapa de servicios generado a partir de datos reales de `aws xray get-service-graph` (`us-east-2`, 14/12/2026).*

### Métricas EMF en CloudWatch

![Dashboard de métricas EMF](docs/screenshots/cloudwatch-emf.png)

*No es una captura de la consola: widgets generados a partir de datos reales con `aws cloudwatch get-metric-widget-image` y reunidos en una imagen (`us-east-2`, 14/12/2026, horas en UTC).*

## Licencia

[MIT](LICENSE)
