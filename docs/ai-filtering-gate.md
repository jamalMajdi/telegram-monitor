# AI filtering gate

The existing keyword engine and extraction/classification remain authoritative. The optional Gemini gate runs **only** after a matched, processed message has at least one eligible publishing route, immediately before delivery creation. It receives the original text and caption and returns a classification, not rewritten content. Results are stored on the message identity. A rejection sets `publish_state=rejected_by_ai` and creates no delivery; repeated routing cannot bypass that rejection by disabling the gate. Failure in `review` creates normal review-required deliveries, which must be approved using the existing delivery approval flow; in `allow` normal review and routing safety rules still apply.

## Configuration

- `AI_GATE_ENABLED=false` by default; missing `GEMINI_API_KEY` also bypasses the gate completely.
- `GEMINI_API_KEY` is a secret; set it only in a secret manager, never in source or logs.
- `GEMINI_MODEL=gemini-2.5-flash-lite`, `AI_GATE_TIMEOUT_MS=6000`, `AI_GATE_FAIL_MODE=allow` (or `review`). Only Gemini is supported.
- Sending messages to Gemini is an external data disclosure: review the privacy policy and obtain appropriate authorization before enabling.

Successful results only are cached for up to 24 hours using the existing normalized content hash, scoped to the user and model. This bounded in-process LRU also coalesces concurrent requests. A restart or eviction clears cache entries; there is no cross-instance persistence. Free-text reasons have detected contacts masked and are removed when message content expires; counts remain with the identity until identity retention expires. Model responses are untrusted and schema-validated. No exception body, message text, or key is logged by the gate.

The results page exposes AI status, category, reason, source and latency, a rejected-message filter and owner-scoped counters. Marking a rejected result as reviewed does **not** publish it; no manual override of an AI rejection is implemented. Deliveries held by failure-mode review are approved/rejected using the existing publishing review controls.

## Deployment order and verification

The application does **not** run migrations automatically. Apply additive migration `0031_ai_gate.sql` using the project's migration runner **before** rolling out the new image, so both old and new versions can read the database. Take the normal database backup and perform deployment with a single Telegram session instance; avoid overlapping old and new instances. Leave the gate disabled, verify `/readyz`, Telegram account restoration and processing/publishing, and inspect logs without secrets. Tests use mocked Gemini and do not verify actual model quality or availability. Real Gemini validation and approval are separate prerequisites for enabling the gate.
