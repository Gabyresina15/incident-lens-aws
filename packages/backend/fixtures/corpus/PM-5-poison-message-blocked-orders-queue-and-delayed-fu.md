---
id: PM-5
title: Poison message blocked orders-queue and delayed fulfillment
---

A malformed order event without a shipping address made fulfillment-worker throw on every delivery attempt. The message returned to orders-queue again and again, the backlog grew and the age of the oldest message passed one hour. Signals: the same messageId failing repeatedly, ApproximateAgeOfOldestMessage rising. Mitigation: move the poison message to the dead-letter queue and redrive after the fix. Follow-up: configure maxReceiveCount of 5 and validate events at the producer.
