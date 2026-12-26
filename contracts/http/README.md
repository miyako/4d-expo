# HTTP contract

Runtime traffic is REST over HTTP(S) using JSON. JSONL is used only for recorded
fixtures in `fixtures/`.

An HTTP fixture line describes one request/response exchange:

- `request.method` and `request.path` are matched exactly after query normalization;
- query order is ignored unless `assertions.matchQueryOrder` is true;
- `response.bodyFile` is relative to the fixture file;
- binary bodies are verified by SHA-256 when `response.bodySha256` is present;
- secrets, cookies and bearer tokens must not appear in committed fixtures.

The canonical fixture schema lives in
`contracts/json-schema/http-fixture.schema.json`.
