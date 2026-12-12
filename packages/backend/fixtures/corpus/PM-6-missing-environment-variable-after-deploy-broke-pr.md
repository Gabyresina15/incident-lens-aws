---
id: PM-6
title: Missing environment variable after deploy broke pricing-service
---

A deploy of pricing-service shipped without the PRICING_TABLE environment variable. The service failed at startup with a configuration error and cart-api received 503 from pricing-service for every price lookup. Signals: 'Missing required environment variable' right after a deployment, 503 in callers. Mitigation: roll back to the previous version, then add the variable and redeploy. Follow-up: validate configuration in the deployment pipeline.
