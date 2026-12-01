# B02.7.3 Web API Foundation Security Review

## Scope and outcome

Reviewed the pending `/api/web/v1` foundation, its observability integration,
full-app HTTP tests, and the existing web architecture/security documents on
2026-12-01. The implemented foundation exposes only liveness and an explicitly
allowlisted public platform configuration. All participation modes and future
features remain backend-disabled.

## Confirmed fix

The legacy application-wide `cors()` middleware was applying its permissive
policy to the new Web API. The Web architecture specifies a same-origin
Next.js BFF, so the Web router is now mounted before that legacy middleware.
Consequently, `/api/web/v1` does not grant cross-origin browser access, while
existing Mobile and Admin routes retain their current CORS behavior.

## Verified controls

- Web request IDs are server-generated; client values are not trusted.
- Web and observability correlation IDs are compatible and independent.
- Web responses use no-store cache headers.
- The platform configuration is explicitly serialized; environment, provider,
  database and security settings are not returned.
- Disabled modes/features fail closed with a safe `503` response.
- Web route-level JSON parsing has a 100 KB limit and uses a safe malformed
  JSON response.
- Unexpected Web errors do not expose internal error text.
- Observability is active in production by default, is non-blocking, redacts
  sensitive metadata keys, and is disabled only in test execution or when
  explicitly configured off.
- Full-app tests use a database double and make no database or provider calls.

## Deferred requirements (not implemented in B02)

- Configure trusted proxy boundaries and deployment-aware rate limiting before
  browser authentication is enabled.
- Define approved Web origins only if direct browser-to-backend access is
  introduced; do not re-enable permissive Web CORS by default.
- Add secure cookie, CSRF, web authentication, authorization and ownership
  controls in B04 and later phases.
- Add endpoint-specific validation, idempotency and mode-isolation checks when
  state-changing Web APIs are introduced.
- Verify migration 025 and restrict access/retention for observability logs.
- Complete Dhan credential rotation and repository/history secret scanning.

These deferred items are tracked in `docs/security-audit.md` and are release
gates, not completed controls.
