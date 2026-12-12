---
id: PM-9
title: redis-cache reached maxmemory and evicted hot keys
---

redis-cache reached its maxmemory limit after a new feature cached large payloads. Hot keys were evicted, writes failed with 'OOM command not allowed when used memory > maxmemory' and catalog-service fell back to slow database reads, which raised its latency. Signals: evicted keys rising, OOM errors on writes, cache miss rate up. Mitigation: scale the cache node and set a TTL on the large payloads. Follow-up: alarm on evictions.
