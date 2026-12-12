---
id: PM-12
title: notification-fn throttled by reserved concurrency
---

A burst of order events exceeded the reserved concurrency of notification-fn. Lambda answered TooManyRequestsException with 'Rate Exceeded', order-events could not deliver and customer notifications were delayed. Signals: Throttles metric above zero, 429 from Lambda invoke. Mitigation: raise the reserved concurrency and let the event source retry. Follow-up: put a queue between order-events and notification-fn.
