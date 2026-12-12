---
id: PM-10
title: payments-provider outage caused checkout failures
---

The third-party payments-provider had a regional outage and answered 503 to every authorization. payment-service opened its circuit breaker and checkout-api failed purchases. Signals: failed health checks against payments-provider, 503 from the upstream, circuit breaker open. Mitigation: fail over to the secondary provider region and queue retries. Follow-up: add automatic failover and a status page subscription.
