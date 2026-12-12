---
id: PM-8
title: Disk full on kafka-broker stopped event ingestion
---

Log retention on kafka-broker was raised without adding storage and the data volume filled up. The broker rejected writes with 'No space left on device', event-ingest could not produce records and analytics-api served stale data. Signals: disk usage at 100 percent on the broker, produce request failures. Mitigation: lower retention to free space and expand the volume. Follow-up: alarm on disk usage above 75 percent.
