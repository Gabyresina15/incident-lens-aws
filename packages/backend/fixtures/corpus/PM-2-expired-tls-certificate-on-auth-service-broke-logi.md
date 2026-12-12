---
id: PM-2
title: Expired TLS certificate on auth-service broke logins
---

The TLS certificate of auth-service expired because automatic renewal had been disabled during a migration. web-bff failed every token validation with 'certificate has expired' and users could not log in. Signals: x509 certificate errors in callers, handshake failures on the auth-service listener. Mitigation: issue and attach a new certificate in ACM, then re-enable automatic renewal. Follow-up: alarm 30 days before any certificate expires.
