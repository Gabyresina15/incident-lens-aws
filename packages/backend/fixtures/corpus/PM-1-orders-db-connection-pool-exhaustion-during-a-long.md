---
id: PM-1
title: orders-db connection pool exhaustion during a long-running report query
---

A long-running analytics report query held locks on orders-db and the connection slots ran out. checkout-api could not acquire a connection from its pool and requests timed out, so api-gateway returned 504 to customers. Signals: 'remaining connection slots are reserved' on the database, connection acquire timeouts in the service, 504 at the edge. Mitigation: terminate the blocking query, then lower the pool size per instance and move reports to a read replica. Follow-up: alarm on DatabaseConnections above 80 percent.
