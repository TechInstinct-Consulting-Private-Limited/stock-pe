# MarketPe Backend Security Audit and Remediation Plan

## 1. Document Information

| Property | Value |
|---|---|
| Project | MarketPe |
| Backend | Node.js / Express.js |
| Database | PostgreSQL |
| Development Branch | feature/web-api-foundation |
| Development Baseline | e1a802a |
| Document Version | 1.0.0 |
| Created On | 2026-12-01 |
| Status | Open Findings and Remediation Planning |

## 2. Purpose

This document records security findings, architectural risks, remediation requirements and production readiness conditions for the MarketPe web platform.

The primary objective is to introduce secure web functionality without compromising existing mobile application and admin panel operations.

This document is a living security record and must be updated throughout development.

## 3. Audit Scope

The initial B01 source-code review covered:

- Express application configuration.
- Authentication routes and controllers.
- OTP verification and MSG91 integration.
- MPIN authentication.
- Device registration.
- Access and refresh token management.
- Aadhaar and DigiLocker KYC.
- User onboarding.
- Practice wallet infrastructure.
- Demo contest participation.
- Contest lifecycle and settlement.
- Market data providers.
- Leaderboard services.
- Real wallet and financial ledger.
- Deposit and withdrawal workflows.
- Payment provider configuration.
- Database migrations.
- Existing automated tests.
- Repository and development baseline.

The review was primarily a source-code and architecture assessment.

It was not a complete penetration test, production infrastructure audit, dependency security assessment or regulatory compliance certification.

## 4. Severity Classification

| Severity | Description |
|---|---|
| Critical | Potential compromise of financial integrity, sensitive data or production infrastructure |
| High | Significant authentication, authorization, transaction or business logic risk |
| Medium | Security weakness or reliability issue requiring remediation |
| Low | Limited-impact weakness or defensive improvement |
| Informational | Observation or architectural recommendation |
| Blocker | Unresolved dependency preventing safe feature activation |

Severity classifications are preliminary and must be validated through implementation review and testing.

## 5. Finding Status

| Status | Meaning |
|---|---|
| OPEN | Finding requires investigation or remediation |
| IN_PROGRESS | Remediation is being implemented |
| FIXED | Code-level remediation implemented |
| VERIFIED | Remediation independently tested |
| DEFERRED | Remediation scheduled for a later phase |
| BLOCKED | External dependency or approval required |

A finding must not be marked VERIFIED solely because a code change has been committed.

## 6. Existing Security Controls

The initial review identified the following existing controls:

- Helmet security middleware.
- JWT-based authentication.
- Server-side authentication session validation.
- bcrypt-based credential hashing.
- Authentication rate limiting.
- Device-specific MPIN authentication.
- Refresh token hashing.
- Session revocation support.
- MPIN failed-attempt restrictions.
- Database transactions for selected contest operations.
- Unique constraints for contest participation.
- Atomic-unit monetary calculations in selected wallet services.
- Separate Demo USDT account infrastructure.
- Payment provider configuration restrictions.
- Mock payment provider production restrictions.
- Existing authentication and wallet tests.

These controls provide a useful foundation but require additional verification before web production deployment.

## 7. Authentication Security Findings

### A01: Sensitive Authentication Logging

Severity: High

Status: OPEN

The initial review identified authentication provider response logging that may expose sensitive tokens or verification data.

Required remediation:

- Remove raw authentication provider response logging.
- Redact OTP values, access tokens and refresh tokens.
- Redact authorization headers.
- Avoid logging complete mobile numbers.
- Review observability storage for sensitive authentication data.
- Add automated log-redaction tests.

### A02: MPIN Setup Authorization

Severity: High

Status: OPEN

MPIN setup or replacement must not be authorized solely by an ordinary authenticated session.

Required remediation:

- Require recent OTP verification or equivalent strong authentication.
- Bind the verification challenge to the user and browser device.
- Prevent unauthorized MPIN replacement.
- Record security-sensitive credential changes.
- Test expired and replayed verification challenges.

### A03: Concurrent MPIN Attempt Handling

Severity: High

Status: OPEN

The initial implementation uses failed-attempt handling that requires review for concurrent requests.

Required remediation:

- Update failed-attempt counters atomically.
- Prevent concurrent requests from bypassing attempt limits.
- Enforce temporary lockout consistently.
- Add concurrent authentication tests.

### A04: Refresh Token Rotation

Severity: High

Status: OPEN

The existing refresh workflow requires review for concurrent token rotation and replay protection.

Required remediation:

- Implement atomic refresh token rotation.
- Prevent multiple successful refreshes using the same credential.
- Detect refresh token reuse.
- Revoke compromised session families where appropriate.
- Test concurrent refresh requests.

### A05: Account Enumeration

Severity: Medium

Status: OPEN

Mobile continuation and authentication responses may reveal account or device registration information.

Required remediation:

- Minimize account existence disclosure.
- Use consistent public authentication responses where practical.
- Apply appropriate rate limiting.
- Review response timing differences.
- Preserve the intended authentication user experience without exposing unnecessary account information.

### A06: OTP Consumption Race Condition

Severity: High

Status: OPEN

OTP verification and consumption require atomic handling.

Required remediation:

- Consume verification challenges atomically.
- Prevent concurrent reuse.
- Enforce challenge expiration.
- Bind challenges to their intended purpose.
- Add OTP replay and concurrency tests.

### A07: MSG91 Verification Replay

Severity: High

Status: OPEN

The existing MSG91 verification flow requires additional review for token reuse and authentication challenge binding.

Required remediation:

- Bind verification to the intended mobile number.
- Bind verification to the browser device.
- Bind verification to the authentication purpose.
- Enforce single-use verification semantics.
- Apply provider request timeouts.
- Validate provider responses.
- Prevent replay of completed authentication challenges.

Recent MSG91 reliability changes must be reviewed against the current development baseline before determining remediation status.

### A08: Device Identification and Binding

Severity: High

Status: OPEN

Browser device identification must be separated from existing mobile device registration behavior.

Required remediation:

- Validate browser device identifiers.
- Bind authenticated sessions to the intended device.
- Prevent device identifiers from acting as authentication credentials.
- Support device revocation.
- Review device registration and recovery workflows.

### A09: Web KYC Callback

Severity: Blocker

Status: OPEN

The existing DigiLocker callback is designed around the mobile application deep-link flow.

Required remediation:

- Introduce a dedicated web callback flow.
- Validate callback state.
- Bind callback sessions to the authenticated user.
- Restrict redirect destinations.
- Prevent callback replay.
- Verify KYC status through trusted backend services.

Existing mobile callback compatibility must be preserved.

### A10: Browser Session and CSRF Protection

Severity: High

Status: OPEN

The web application requires browser-specific session security.

Required remediation:

- Implement secure HttpOnly cookies.
- Enforce Secure cookies in production.
- Configure appropriate SameSite behavior.
- Implement CSRF protection for state-changing browser requests.
- Restrict cookie scope.
- Validate session expiration and revocation.
- Prevent authentication token storage in localStorage.
- Enforce backend authorization independently of frontend route guards.

## 8. Contest and Settlement Security Findings

### B01: Settlement Price Selection

Severity: High

Status: OPEN

The existing automatic settlement workflow requires review of its market snapshot selection policy.

Required remediation:

- Define an approved settlement price source.
- Define the exact settlement timestamp policy.
- Reject stale or invalid settlement data.
- Prevent arbitrary display prices from being used for settlement.
- Persist the selected settlement price and source.
- Add deterministic settlement tests.

### B02: Demo USDT Contest Configuration Consistency

Severity: High

Status: OPEN

Contest configuration updates require review to ensure that Demo USDT marker records and atomic monetary values remain synchronized.

Required remediation:

- Validate contest currency and participation mode.
- Synchronize related contest configuration records.
- Perform configuration updates atomically.
- Prevent inconsistent entry fees and prize pools.
- Test contest creation and modification.

### B03: Winner and Loser Status Consistency

Severity: High

Status: OPEN

The initial review identified potential inconsistencies between legacy credit rewards and Demo USDT settlement outcomes.

Required remediation:

- Derive final participation status from the applicable settlement result.
- Ensure reward currency is correctly identified.
- Prevent legacy credit values from determining Demo USDT outcomes.
- Verify winner and loser status across dashboard, history and result APIs.

### B04: Prediction Visibility Before Entry Lock

Severity: High

Status: OPEN

Leaderboard and contest APIs must not expose sensitive participant predictions before the applicable visibility deadline.

Required remediation:

- Define prediction visibility rules.
- Restrict unsettled prediction disclosure.
- Enforce visibility rules at the backend.
- Test unauthorized prediction access.

### B05: Scheduled Contest Cancellation

Severity: High

Status: OPEN

Scheduled contest cancellation and refund behavior require further review.

Required remediation:

- Define authorized cancellation transitions.
- Support safe administrative cancellation where applicable.
- Refund reserved balances atomically.
- Prevent duplicate refunds.
- Maintain complete cancellation audit records.

### B06: Prediction Precision

Severity: Medium

Status: OPEN

Prediction distance and ranking calculations require deterministic precision handling.

Required remediation:

- Define instrument-specific prediction precision.
- Avoid inconsistent floating-point comparisons.
- Use deterministic decimal or integer representations where appropriate.
- Test close predictions and ranking ties.

### B07: Mixed Currency and Mode Statistics

Severity: Medium

Status: OPEN

Existing dashboard and contest statistics may include records from different demo currencies or participation categories.

Required remediation:

- Introduce explicit mode-aware filtering.
- Keep Demo Credits and Demo USDT separate.
- Prevent Practice and Real Mode statistics from being combined.
- Validate all aggregate queries.

### B08: Persisted Contest Result Details

Severity: Medium

Status: OPEN

Contest result APIs require consistent access to persisted settlement details.

Required remediation:

- Persist final settlement prices.
- Persist final ranking and reward information.
- Expose results through ownership-validated APIs.
- Prevent frontend calculations from overriding settled outcomes.

### B09: Market Synchronization During API Requests

Severity: Medium

Status: OPEN

Market synchronization performed during request handling may introduce latency and unnecessary provider load.

Required remediation:

- Review request-triggered market synchronization.
- Reuse validated cached market snapshots.
- Separate background refresh from ordinary read operations where appropriate.
- Apply provider timeout and retry controls.

### B10: Leaderboard Ranking Consistency

Severity: Medium

Status: OPEN

Leaderboard ranking behavior requires review when reference prices are missing or contests are already settled.

Required remediation:

- Prevent invalid or misleading rank values.
- Use persisted final ranks for settled contests.
- Define deterministic tie handling.
- Introduce mode-specific leaderboard queries.
- Enforce pagination.

## 9. Practice Wallet Security Requirements

The existing Demo USDT infrastructure is a candidate for Practice Mode reuse.

Practice Mode must remain a genuine virtual participation feature.

Required controls:

- Separate virtual wallet accounts.
- Separate virtual monetary activity.
- Explicit Practice Mode contest identification.
- Atomic contest entry reservation.
- Sufficient balance verification.
- Duplicate participation prevention.
- Idempotent settlement.
- Idempotent refunds.
- Mode-specific transaction history.
- Accurate available and reserved balances.
- Complete settlement activity tracking.
- Server-controlled virtual balance initialization.

Virtual funds must not support:

- Real-money withdrawal.
- Conversion into real funds.
- Transfer into Real Mode.
- External wallet transfers.
- Unapproved balance allocation.

Practice wallet refill functionality must remain disabled until the allocation policy, limits and abuse-prevention controls are approved.

Existing simulated payout functionality must not be exposed as a normal Practice Mode withdrawal feature.

## 10. Real Wallet Security Findings

### W01: Wallet Payment Service Implementation

Severity: High

Status: OPEN

The initial review identified that the active wallet payment controller uses the existing wallet payment service rather than the separate secure implementation.

Required remediation:

- Review the current wallet payment service.
- Compare it with the preserved secure implementation.
- Identify completed and missing security controls.
- Add regression and concurrency tests.
- Avoid replacing the active service without compatibility verification.

The current baseline includes an idempotency-related withdrawal fix. Its effectiveness and remaining risks must be independently verified.

### W02: Financial Environment Isolation

Severity: Critical

Status: OPEN

Financial records and provider operations require explicit isolation between development, staging and production environments.

Required remediation:

- Prevent simulated financial records from affecting production balances.
- Isolate payment provider credentials.
- Enforce environment-specific provider configuration.
- Validate ledger and transaction isolation.
- Prevent mock provider operations in production.

### W03: Zero Amount Handling

Severity: Medium

Status: OPEN

Monetary parsing and ledger operations require consistent handling of zero values.

Required remediation:

- Distinguish valid zero balances from invalid transaction amounts.
- Reject invalid negative or zero-value financial operations.
- Test empty wallets and zero-reward settlement.
- Preserve atomic monetary precision.

### W04: Withdrawal Failure and Reservation Release

Severity: High

Status: OPEN

Withdrawal reservation and failure handling require additional verification.

Required remediation:

- Reserve available funds before irreversible financial processing.
- Release reservations after confirmed failure.
- Prevent duplicate reservation release.
- Handle pending and uncertain provider outcomes.
- Reconcile incomplete withdrawals.

### W05: Provider Operation Ordering

Severity: High

Status: OPEN

External provider calls must not create financial side effects before the corresponding durable internal transaction state is established.

Required remediation:

- Persist withdrawal intent.
- Reserve funds atomically.
- Use provider idempotency where supported.
- Process external operations through a recoverable workflow.
- Reconcile uncertain provider responses.
- Test process interruption and retry scenarios.

### W06: External Wallet Address Validation

Severity: High

Status: OPEN

Wallet address format validation alone may not provide sufficient financial destination assurance.

Required remediation:

- Validate supported blockchain networks.
- Apply appropriate address checksum validation.
- Verify ownership when required by the approved financial workflow.
- Prevent unsupported network transfers.
- Require additional verification for sensitive destination changes.

### W07: Financial Transaction History Isolation

Severity: High

Status: OPEN

Wallet history and balance queries require review for provider, environment and participation mode isolation.

Required remediation:

- Apply explicit financial scope filters.
- Prevent simulated and real transaction mixing.
- Verify transaction ownership.
- Return consistent available and reserved balances.
- Introduce pagination.

### W08: Production Payment Provider

Severity: Blocker

Status: BLOCKED

A verified production financial provider integration was not established during the initial review.

Required remediation:

- Select an approved financial provider.
- Implement verified provider integration.
- Validate provider authentication.
- Validate supported networks and transaction capabilities.
- Complete security and compliance review.

Real deposits and withdrawals must remain disabled until this blocker is resolved.

### W09: Deposit Confirmation and Webhook Validation

Severity: High

Status: OPEN

Deposit confirmation and provider webhook workflows require production-grade verification.

Required remediation:

- Validate webhook signatures using the provider-required payload format.
- Prevent webhook replay.
- Verify transaction identifiers.
- Enforce required blockchain confirmations.
- Handle duplicate provider events.
- Handle transaction reversals and reconciliation.
- Maintain auditable ledger records.

### W10: Financial Eligibility and KYC

Severity: High

Status: OPEN

Financial operations must enforce applicable identity verification and participation eligibility.

Required remediation:

- Validate KYC status at the backend.
- Enforce approved eligibility requirements.
- Prevent unauthorized deposits and withdrawals.
- Apply transaction limits where required.
- Record financial security events.

## 11. Web API Security Requirements

### S01: CORS Configuration

Severity: Medium

Status: OPEN

The existing Express application uses broadly configured CORS middleware.

Required remediation:

- Define trusted web origins.
- Review mobile and admin compatibility.
- Restrict browser credentialed requests.
- Avoid unnecessary cross-origin access.
- Treat CORS as a browser security control, not authentication.

### S02: Trusted Proxy and Rate Limiting

Severity: High

Status: OPEN

Introducing a Next.js BFF may change how backend client IP addresses are observed.

Required remediation:

- Define trusted proxy boundaries.
- Prevent spoofed forwarded IP headers.
- Preserve effective per-user and per-device rate limiting.
- Avoid grouping all web users into one unintended rate-limit bucket.
- Test deployment-specific proxy behavior.

### S03: Request Validation

Severity: High

Status: OPEN

All new web endpoints must validate incoming request data.

Required remediation:

- Validate request bodies.
- Validate path parameters.
- Validate query parameters.
- Enforce pagination limits.
- Reject unsupported participation modes.
- Validate monetary precision.
- Reject unexpected financial fields where appropriate.

### S04: Resource Ownership and Authorization

Severity: High

Status: OPEN

All protected web resources must enforce backend authorization.

Required remediation:

- Validate authenticated user identity.
- Validate resource ownership.
- Enforce administrative permissions.
- Validate participation mode.
- Prevent insecure direct object references.
- Add cross-user and cross-mode authorization tests.

### S05: Error Response Security

Severity: Medium

Status: OPEN

Web API errors must not expose internal implementation details.

Required remediation:

- Introduce consistent web error responses.
- Prevent database error disclosure.
- Prevent stack trace disclosure.
- Prevent provider credential disclosure.
- Use stable application error codes.
- Associate internal errors with safe request identifiers.

### S06: Feature Flag Enforcement

Severity: High

Status: OPEN

Incomplete functionality must remain disabled at the backend level.

Required remediation:

- Disable web authentication until its implementation is verified.
- Disable Practice Mode participation until required controls are verified.
- Disable Real Mode by default.
- Disable deposits and withdrawals.
- Disable practice wallet refill.
- Test disabled-feature behavior.

Frontend feature visibility must not be treated as a security boundary.

## 12. Repository and Secret Management

### R01: Dhan Credential Exposure

Severity: High

Status: OPEN

A potentially exposed Dhan credential was reported in a local MobSF worktree environment example file.

Required remediation:

- Revoke or rotate the affected credential promptly.
- Restore the environment example file to a safe placeholder.
- Verify tracked files and relevant Git history.
- Review local backup files for credential exposure.
- Update authorized runtime configuration securely.
- Verify market provider authentication after rotation.

The reported exposure has not been independently verified through a complete secret scan.

### R02: Comprehensive Secret Scanning

Severity: High

Status: OPEN

A basic filename and pattern-based review was performed before pushing recent development commits.

The reviewed pattern matches did not reveal obvious hardcoded credentials.

This does not establish that the repositories are free of secrets.

Required remediation:

- Perform comprehensive repository secret scanning.
- Review relevant Git history.
- Review active worktrees.
- Review environment configuration.
- Review generated artifacts and backups.
- Establish preventive secret scanning for future commits.

### R03: Development Worktree Preservation

Severity: Informational

Status: OPEN

Existing MobSF and release worktrees have been preserved.

Required controls:

- Do not remove worktrees containing unmerged development work.
- Review worktree status before cleanup.
- Avoid destructive Git operations.
- Preserve required development history.

### R04: Untracked Security Implementation

Severity: Informational

Status: DEFERRED

The following untracked file has been preserved:

`src/services/wallet-payments.secure.js`

The file must be reviewed during wallet security remediation.

It must not be activated or committed without an explicit compatibility and security review.

### R05: Local Backup Preservation

Severity: Informational

Status: DEFERRED

Existing dependency-update patch and ZIP backups remain preserved locally.

An additional backup was deferred.

Backup files must not be committed or publicly shared without reviewing their contents for sensitive configuration.

## 13. Database and Infrastructure Findings

### D01: Observability Migration Verification

Severity: Medium

Status: OPEN

A runtime error was observed indicating that the api_provider_logs relation was unavailable.

Required remediation:

- Verify the active database environment.
- Inspect the database migration history.
- Verify migration 025_api_provider_observability.sql.
- Review migrations 026 and 027.
- Apply missing migrations only after environment and migration verification.
- Verify observability behavior after remediation.

Do not execute database migrations blindly against production.

### D02: Market Provider Authentication

Severity: Medium

Status: OPEN

A Dhan quote request returned HTTP 401 during local runtime observation.

Required remediation:

- Verify provider configuration.
- Rotate any potentially exposed credential.
- Validate credential expiration.
- Verify authorized provider access.
- Prevent raw credential logging.
- Test successful market data retrieval.

### D03: Database Migration Safety

Severity: High

Status: OPEN

Database changes must follow controlled migration procedures.

Required remediation:

- Verify target database identity.
- Review migration dependencies.
- Review existing schema state.
- Prepare appropriate backups before production migrations.
- Define rollback or recovery procedures.
- Test migrations in a non-production environment.

### D04: Background Worker Coordination

Severity: Medium

Status: OPEN

The existing backend includes market refresh, contest lifecycle and notification background processing.

Required remediation:

- Prevent unintended duplicate worker execution.
- Review multi-instance scheduling behavior.
- Use appropriate database locking or distributed coordination where required.
- Test restart and recovery behavior.
- Verify settlement idempotency across concurrent workers.

## 14. Logging and Observability Standards

The platform must not log:

- OTP values.
- MPIN values.
- Access tokens.
- Refresh tokens.
- API keys.
- Database passwords.
- Authorization headers.
- Complete Aadhaar numbers.
- Unnecessary KYC documents.
- Sensitive payment credentials.

Security-related logging should include:

- Safe request identifiers.
- Authentication success and failure events.
- Session revocation events.
- Rate-limit events.
- Administrative actions.
- Contest settlement events.
- Wallet reservation and reconciliation events.
- Provider availability and sanitized error codes.

Observability records must enforce appropriate access restrictions, retention policies and sensitive data redaction.

## 15. Security Testing Requirements

### Authentication Tests

- Invalid OTP rejection.
- Expired OTP rejection.
- OTP replay prevention.
- Concurrent OTP consumption.
- MPIN failed-attempt enforcement.
- Concurrent MPIN attempts.
- Unauthorized MPIN replacement.
- Refresh token rotation.
- Concurrent refresh requests.
- Revoked session rejection.
- Device binding validation.

### Authorization Tests

- Unauthorized API access.
- Cross-user resource access.
- Cross-mode resource access.
- Administrative permission enforcement.
- Invalid resource identifiers.
- Disabled-feature access.

### Browser Security Tests

- Secure cookie configuration.
- CSRF rejection.
- Session expiration.
- Logout behavior.
- Trusted-origin enforcement.
- Proxy and rate-limit behavior.

### Contest Tests

- Duplicate contest joining.
- Insufficient virtual balance.
- Contest capacity enforcement.
- Entry deadline enforcement.
- Concurrent contest joining.
- Mode mismatch rejection.
- Settlement idempotency.
- Refund idempotency.
- Ranking consistency.
- Stale settlement data rejection.

### Financial Tests

- Balanced ledger transactions.
- Withdrawal reservation.
- Concurrent withdrawal attempts.
- Duplicate provider events.
- Failed withdrawal recovery.
- Provider timeout recovery.
- Idempotency key conflicts.
- Environment isolation.
- Deposit confirmation validation.

### Regression Tests

- Existing mobile authentication.
- Existing mobile contest participation.
- Existing Demo Credits behavior.
- Existing Demo USDT behavior.
- Existing admin operations.
- Existing KYC integration.
- Existing market data services.
- Existing notification services.

## 16. Security Remediation Roadmap

| Phase | Security Focus |
|---|---|
| B02 | Web API foundation, safe configuration and middleware |
| B03 | Practice and Real Mode isolation |
| B04 | Secure authentication, OTP, MPIN and sessions |
| B05 | Practice wallet integrity |
| B06 | Mode switching and authorization |
| B07 | Dashboard data isolation |
| B08 | Atomic contest participation |
| B09 | Deterministic settlement and refunds |
| B10 | Leaderboard privacy and ranking consistency |
| B11 | Real wallet and financial provider security |
| B12 | Administrative access and audit controls |
| B13 | Security verification and regression testing |
| B14 | Deployment hardening and production readiness |

Critical credential exposure must be addressed promptly and must not be postponed solely because the related implementation phase occurs later.

## 17. Production Release Gates

### Web Authentication Release Gate

Required before production web authentication:

- Verified OTP challenge security.
- Verified MPIN authorization.
- Atomic refresh token rotation.
- Secure browser session handling.
- CSRF protection.
- Device binding.
- Rate limiting.
- Sensitive log redaction.
- Authentication regression tests.

### Practice Mode Release Gate

Required before enabling Practice Mode participation:

- Verified virtual wallet isolation.
- Verified contest mode validation.
- Atomic contest joining.
- Deterministic settlement.
- Idempotent refunds and rewards.
- Mode-specific history and leaderboard.
- No real-money withdrawal or conversion.
- Approved virtual balance policy.
- Practice Mode security tests.

### Real Mode Release Gate

Required before enabling Real Mode:

- Verified production financial provider.
- Secure financial ledger.
- Atomic balance reservation.
- Verified webhook handling.
- Transaction reconciliation.
- Environment isolation.
- Applicable KYC and eligibility controls.
- Independent security assessment.
- Regulatory and legal review.
- Approved production operational procedures.

Real Mode must remain disabled until all applicable release conditions are satisfied.

## 18. Current Development Baseline

The following repository operations have been completed:

- Existing Mobile App and Backend changes committed.
- Existing Admin Panel changes committed.
- Mobile App and Backend development branch pushed.
- Admin Panel development branch pushed.
- Dedicated feature/web-api-foundation branch created and pushed.
- Basic outgoing-commit secret pattern review completed.
- Unnecessary untracked command-output files removed.
- Existing security implementation and backup files preserved.

The following items remain pending:

- Dhan credential rotation.
- MobSF environment example remediation.
- Comprehensive secret scanning.
- Database migration verification.
- Authentication hardening.
- Contest settlement remediation.
- Real wallet security remediation.
- Production payment provider integration.
- Independent security verification.
- Regulatory and compliance approval.

No main branch merge was performed as part of the web development baseline preparation.

## 19. Audit Limitations

The initial findings were derived from source-code inspection, architecture review and selected runtime observations.

The current baseline includes subsequent authentication, wallet, observability and market data changes.

Affected findings must be revalidated against the current source code before remediation decisions are finalized.

Existing automated tests do not establish complete security coverage.

No claim of production readiness, complete vulnerability remediation or regulatory compliance is made by this document.

## 20. Security Change Management

Every security remediation should record:

- Finding identifier.
- Affected module.
- Root cause.
- Proposed remediation.
- Implemented changes.
- Test coverage.
- Regression impact.
- Commit reference.
- Verification result.
- Remaining limitations.

Security findings must remain traceable throughout development.

## 21. Related Documentation

- web-architecture.md
- web-api-contracts.md
- development-roadmap.md

## 22. Final Security Policy

MarketPe web development must prioritize authentication integrity, financial correctness, data isolation and backward compatibility.

Incomplete or unverified functionality must remain disabled.

Security controls must be enforced by trusted backend components.

Production financial operations must not be activated without verified technical, operational and regulatory readiness.