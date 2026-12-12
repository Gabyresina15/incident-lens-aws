---
id: PM-11
title: IAM policy change removed access to report-bucket
---

A cleanup of IAM policies removed s3:PutObject on report-bucket from the role of report-generator. Every export failed with AccessDenied and scheduled reports were not delivered. Signals: AccessDenied from S3 right after a policy change in CloudTrail. Mitigation: restore the statement in the role policy. Follow-up: review policy changes with IAM Access Analyzer before applying them.
