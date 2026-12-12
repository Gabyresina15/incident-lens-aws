---
id: PM-7
title: internal-dns resolver outage broke service discovery
---

The internal-dns resolver stopped answering after a faulty configuration push. inventory-service could not resolve the names of its dependencies and failed with ENOTFOUND and SERVFAIL, and checkout-api could not confirm stock through inventory-service. Signals: resolution failures and SERVFAIL responses, healthy targets otherwise. Mitigation: revert the resolver configuration and restart the resolver endpoints. Follow-up: add a canary lookup before applying resolver changes.
