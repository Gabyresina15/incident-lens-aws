---
id: PM-4
title: image-resizer Lambda ran out of memory on large uploads
---

image-resizer was configured with 512 MB and crashed with Runtime.OutOfMemory when customers uploaded very large images. Invocations ended with 'Runtime exited with error: signal: killed' and thumbnails were missing. Signals: Max Memory Used equal to Memory Size in REPORT lines. Mitigation: raise the memory size to 2048 MB and reject images above 25 megapixels. Follow-up: stream the image instead of loading it whole.
