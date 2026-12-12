---
id: PM-3
title: DynamoDB throttling on sessions-table caused by a hot partition
---

A marketing campaign concentrated traffic on a single tenant and created a hot partition in sessions-table. DynamoDB answered ProvisionedThroughputExceededException, session-service exhausted its retries and api-gateway returned 500 for authenticated routes. Signals: throttled requests on the table, retry exhaustion in session-service. Mitigation: switch the table to on-demand capacity and add a random suffix to the partition key. Follow-up: alarm on ThrottledRequests.
