# MarketPe Web Platform Development Roadmap

## 1. Document Information

| Property | Value |
|---|---|
| Project | MarketPe |
| Backend | Node.js / Express.js |
| Database | PostgreSQL |
| Frontend | Next.js |
| API Version | v1 |
| Development Branch | feature/web-api-foundation |
| Base Commit | e1a802a |
| Document Version | 1.0.0 |
| Created On | 2026-12-01 |
| Status | Development In Progress |

## 2. Project Objective

Develop a secure and scalable MarketPe web platform by integrating the existing Next.js frontend with the existing Node.js backend and PostgreSQL database.

The platform must support:

- Common user authentication.
- Secure browser sessions.
- Market data access.
- Practice Mode participation.
- Real Mode participation, subject to approval.
- Separate wallet balances and transaction histories.
- Contest discovery and participation.
- Prediction submission.
- Contest settlement and results.
- Leaderboards and performance tracking.
- Administrative management.
- Production-grade security.

Existing mobile application and admin panel functionality must remain compatible throughout development.

## 3. Development Principles

- Reuse existing backend infrastructure.
- Follow modular architecture.
- Introduce dedicated versioned web APIs.
- Implement features incrementally.
- Maintain backward compatibility.
- Review existing services before modifying them.
- Avoid unnecessary database migrations.
- Enforce security at the backend.
- Maintain strict financial and participation mode isolation.
- Test each phase before proceeding.
- Keep incomplete functionality disabled.
- Do not merge unverified changes into main.

## 4. Development Status Definitions

| Status | Meaning |
|---|---|
| NOT_STARTED | Implementation has not started |
| IN_PROGRESS | Development is currently active |
| IMPLEMENTED | Code implementation is complete |
| VERIFIED | Required tests and acceptance criteria have passed |
| BLOCKED | External dependency or unresolved issue prevents completion |
| DEFERRED | Work is intentionally scheduled for a later phase |

Documentation completion does not establish implementation completion.

Implementation completion does not establish production readiness.

## 5. Existing Frontend Development Baseline

The MarketPe website has an existing frontend foundation.

| Module | Current Status |
|---|---|
| Next.js project setup | Implemented |
| Application theme | Implemented |
| Preloader | Implemented |
| Responsive navigation | Implemented |
| Homepage search | Implemented |
| Banner carousel | Implemented |
| Category navigation | Implemented |
| Market overview | Implemented with demonstration data |
| Prediction contest cards | Implemented with demonstration data |
| Contest preview | Implemented |
| Leaderboard UI | Implemented with demonstration data |
| How to Play | Implemented |
| Footer | Implemented |
| Support widget | Frontend preview |
| Mobile number authentication UI | Implemented with demonstration flow |
| OTP verification UI | Implemented with demonstration flow |
| MPIN setup and unlock UI | Implemented with demonstration flow |
| DigiLocker KYC UI | Implemented with demonstration flow |
| Protected route structure | Implemented |
| Dynamic navigation and profile menu | Implemented |
| User dashboard | Implemented with demonstration data |

The existing frontend authentication and dashboard implementations are not production backend integrations.

Frontend demonstration data must be replaced with verified API responses during the appropriate integration phases.

Final frontend regression testing remains pending.

## 6. Backend Development Roadmap Overview

| Phase | Module | Current Status |
|---|---|---|
| B01 | Existing Backend and Demo System Audit | Initial review completed |
| B02 | Dedicated Web API Architecture | IN_PROGRESS |
| B03 | Practice and Real Mode Architecture | NOT_STARTED |
| B04 | Secure Web Authentication | NOT_STARTED |
| B05 | Practice Wallet and Ledger | NOT_STARTED |
| B06 | Mode Switch and Global State | NOT_STARTED |
| B07 | Mode-Specific Dashboard | NOT_STARTED |
| B08 | Practice Contest Participation | NOT_STARTED |
| B09 | Practice Predictions and Settlement | NOT_STARTED |
| B10 | Leaderboards and Performance | NOT_STARTED |
| B11 | Real Mode Integration | BLOCKED |
| B12 | Admin Practice Management | NOT_STARTED |
| B13 | Security and Regression Testing | NOT_STARTED |
| B14 | Deployment and Production Readiness | NOT_STARTED |

## 7. B01: Existing Backend and Demo System Audit

### Objective

Understand the existing backend architecture and identify reusable services, implementation gaps and security risks.

### Completed Review Areas

| Subphase | Review Area |
|---|---|
| B01.1 | Backend structure, routes and dependencies |
| B01.2 | Authentication, onboarding and session architecture |
| B01.3 | Demo contest and Demo USDT wallet infrastructure |
| B01.4 | Contest lifecycle, settlement and leaderboard |
| B01.5 | Real wallet, ledger and payment services |
| B01.6 | External providers and authentication security |

### Deliverables

- Existing API architecture review.
- Existing database migration review.
- Authentication security findings.
- Practice wallet reuse assessment.
- Contest settlement findings.
- Real wallet security findings.
- External provider integration assessment.
- Proposed web API architecture.

### Completion Status

Initial source-code review completed.

Affected modules must be revalidated against the current development baseline because subsequent changes have been committed.

This phase does not represent a completed penetration test or production security certification.

## 8. B02: Dedicated Web API Architecture

### Objective

Establish a dedicated, versioned web API foundation without modifying existing business functionality unnecessarily.

### B02.1: Git Safety and Development Baseline

Status: Development baseline established.

Completed:

- Existing Mobile App and Backend changes organized.
- Existing Admin Panel changes organized.
- Development commits created.
- Basic outgoing-commit secret review performed.
- Mobile App and Backend development branch pushed.
- Admin Panel development branch pushed.
- Unnecessary command-output files removed.
- Dedicated feature/web-api-foundation branch created.
- Dedicated branch pushed to GitHub.
- Existing MobSF and release worktrees preserved.

Development baseline:

- Branch: feature/web-api-foundation
- Base commit: e1a802a
- Mobile and Backend development commit: e1a802a
- Admin development commit: b0efd95

Pending safety tasks:

- Dhan credential rotation.
- MobSF environment example remediation.
- Comprehensive secret scanning.
- Database migration verification.

Additional local backup was deferred. Existing backup files and the untracked wallet security implementation remain preserved.

### B02.2: Architecture Documentation

Status: IN_PROGRESS.

Documentation deliverables:

- docs/web-architecture.md
- docs/web-api-contracts.md
- docs/security-audit.md
- docs/development-roadmap.md

Completion criteria:

- All four documents saved.
- Proposed architecture clearly documented.
- API contracts documented.
- Security findings documented.
- Development phases documented.
- Documentation reviewed and committed.

### B02.3: Dedicated Web API Foundation

Status: NOT_STARTED.

Tasks:

- Create src/web directory.
- Establish web-specific module structure.
- Create versioned web router.
- Register /api/web/v1 in the Express application.
- Preserve existing route registration.
- Preserve existing mobile and admin API contracts.

Completion criteria:

- Web router successfully registered.
- Existing API routes remain available.
- No unnecessary database changes.
- No unnecessary dependency installation.
- Backend syntax validation passes.

### B02.4: Web API Configuration

Status: NOT_STARTED.

Tasks:

- Create centralized platform configuration.
- Define API version.
- Define supported participation modes.
- Define currency metadata.
- Define proposed default mode.
- Define disabled-by-default feature flags.
- Separate public configuration from private environment settings.

Completion criteria:

- Platform configuration is consistent.
- Incomplete features are disabled.
- No secrets are exposed.
- Configuration can be reused across web modules.

### B02.5: Web Middleware and Security

Status: NOT_STARTED.

Tasks:

- Establish web-specific request handling.
- Define consistent error response handling.
- Introduce safe request identification.
- Establish request validation conventions.
- Define feature-flag enforcement.
- Review CORS requirements.
- Review trusted proxy requirements.
- Establish sensitive response cache policies.

Completion criteria:

- Safe error responses.
- Appropriate web request boundaries.
- Existing API middleware behavior preserved.
- Security-sensitive configuration documented.
- Unimplemented protected functionality remains unavailable.

Full browser authentication and CSRF implementation will be completed during B04.

### B02.6: Web Health and Configuration APIs

Status: NOT_STARTED.

Planned endpoints:

```text
GET /api/web/v1/health
GET /api/web/v1/platform/config
```

Tasks:

- Implement API liveness endpoint.
- Implement public platform configuration endpoint.
- Return consistent JSON responses.
- Prevent sensitive configuration disclosure.
- Apply appropriate cache-control headers.

Completion criteria:

- Both endpoints return expected responses.
- Both participation modes remain disabled.
- All incomplete features remain disabled.
- Health endpoint is explicitly identified as liveness only.

### B02.7: Testing and Verification

Status: NOT_STARTED.

Tasks:

- Create web foundation tests.
- Verify health endpoint.
- Verify platform configuration endpoint.
- Verify disabled feature configuration.
- Verify unknown route handling.
- Run applicable existing backend tests.
- Review Git diff.
- Verify backward compatibility.
- Commit and push verified foundation changes.

Completion criteria:

- Foundation tests pass.
- No unintended existing API changes.
- No sensitive data committed.
- No unapproved database changes.
- Development branch updated successfully.

## 9. B03: Practice and Real Mode Architecture

### Objective

Establish explicit participation mode isolation across backend services and data access.

### Planned Subphases

| Subphase | Module |
|---|---|
| B03.1 | Participation mode definitions |
| B03.2 | Existing contest classification review |
| B03.3 | Mode-aware service architecture |
| B03.4 | Mode-specific API route structure |
| B03.5 | Database isolation and query review |
| B03.6 | Mode validation and feature enforcement |
| B03.7 | Mode isolation testing |

### Key Requirements

- Shared user account.
- Shared authentication.
- Shared market data.
- Separate contest instances.
- Separate wallet balances.
- Separate transactions.
- Separate predictions and results.
- Separate performance and leaderboard records.
- No conversion between virtual and real balances.

Existing Demo USDT infrastructure must be evaluated for Practice Mode reuse.

Legacy Demo Credits must remain compatible with existing mobile behavior.

### Completion Criteria

- Cross-mode access is rejected.
- Mode-specific queries are verified.
- Practice and Real balances cannot be mixed.
- Real Mode remains disabled.
- Required isolation tests pass.

## 10. B04: Secure Web Authentication

### Objective

Replace the frontend demonstration authentication flow with secure backend-integrated authentication.

### Planned Subphases

| Subphase | Module |
|---|---|
| B04.1 | Current authentication implementation review |
| B04.2 | Browser device registration |
| B04.3 | Mobile continuation API |
| B04.4 | OTP challenge creation and verification |
| B04.5 | Secure MPIN setup |
| B04.6 | MPIN unlock and failed-attempt handling |
| B04.7 | Access and refresh token management |
| B04.8 | Next.js BFF authentication integration |
| B04.9 | Secure cookies and CSRF protection |
| B04.10 | Session status, logout and revocation |
| B04.11 | Web DigiLocker callback and onboarding |
| B04.12 | Authentication security and regression testing |

### Key Requirements

- Reuse existing user accounts.
- Preserve mobile authentication compatibility.
- Bind OTP challenges to mobile number, device and purpose.
- Prevent OTP replay.
- Require recent authentication for MPIN replacement.
- Implement atomic refresh token rotation.
- Enforce server-side session validation.
- Protect sensitive authentication information.
- Do not store raw authentication tokens in browser localStorage.
- Prevent frontend-only authorization.

### Completion Criteria

- New user authentication works.
- Existing user authentication works.
- Recognized browser MPIN unlock works.
- Invalid and expired credentials are rejected.
- Concurrent authentication requests are handled safely.
- Logout and session revocation work.
- Web KYC flow is verified where required.
- Authentication security tests pass.

## 11. B05: Practice Wallet and Ledger

### Objective

Provide a genuine virtual wallet for Practice Mode.

### Planned Subphases

| Subphase | Module |
|---|---|
| B05.1 | Existing Demo USDT account review |
| B05.2 | Practice wallet initialization |
| B05.3 | Available and reserved balances |
| B05.4 | Wallet transaction history |
| B05.5 | Entry reservation and settlement integration |
| B05.6 | Optional refill policy |
| B05.7 | Practice wallet frontend integration |
| B05.8 | Wallet integrity testing |

### Key Requirements

- Use precise monetary representations.
- Prevent negative available balances.
- Prevent duplicate welcome allocations.
- Maintain virtual transaction history.
- Support atomic reservations.
- Support idempotent refunds.
- Prevent withdrawal or conversion of virtual funds.
- Do not require a linked external financial wallet.

Initial virtual balance and refill rules require business approval.

Refill functionality must remain disabled until approved.

### Completion Criteria

- Practice wallet initializes correctly.
- Balance and history APIs work.
- Concurrent operations preserve wallet integrity.
- Practice funds cannot enter Real Mode.
- Wallet tests pass.

## 12. B06: Mode Switch and Global State

### Objective

Integrate participation mode selection into the MarketPe website.

### Planned Subphases

| Subphase | Module |
|---|---|
| B06.1 | Participation mode types |
| B06.2 | Global participation mode context |
| B06.3 | Desktop mode selector |
| B06.4 | Mobile mode selector |
| B06.5 | Mode-aware navigation |
| B06.6 | Mode-aware API client |
| B06.7 | Mode-specific wallet display |
| B06.8 | Mode switching verification |

### Key Requirements

- Clearly distinguish Practice and Real modes.
- Keep the selected mode consistent across relevant screens.
- Prevent stale data from the previously selected mode.
- Do not transfer balances during mode switching.
- Respect backend feature flags.
- Prevent access to disabled functionality.

### Completion Criteria

- Mode selection works across supported screen sizes.
- Mode-specific data refreshes correctly.
- Disabled modes cannot be activated.
- Shared profile and authentication remain consistent.

## 13. B07: Mode-Specific Dashboard

### Objective

Replace demonstration dashboard data with verified backend responses.

### Planned Subphases

| Subphase | Module |
|---|---|
| B07.1 | Dashboard API contract review |
| B07.2 | Practice dashboard service |
| B07.3 | Mode-specific statistics |
| B07.4 | Wallet balance integration |
| B07.5 | Recent contest integration |
| B07.6 | Upcoming contest integration |
| B07.7 | Market overview integration |
| B07.8 | Loading, error and empty states |
| B07.9 | Dashboard testing |

### Completion Criteria

- Dashboard uses verified backend data.
- Statistics are mode-specific.
- Wallet balances are accurate.
- New users receive correct empty states.
- Existing users receive their own data only.
- No production fallback to demonstration data.

## 14. B08: Practice Contest Participation

### Objective

Enable users to discover and join Practice Mode contests securely.

### Planned Subphases

| Subphase | Module |
|---|---|
| B08.1 | Practice contest listing |
| B08.2 | Contest filters and pagination |
| B08.3 | Contest details |
| B08.4 | Prediction input validation |
| B08.5 | Contest joining service |
| B08.6 | Atomic wallet reservation |
| B08.7 | Idempotency and duplicate prevention |
| B08.8 | My Contests integration |
| B08.9 | Frontend contest participation |
| B08.10 | Concurrency and authorization testing |

### Key Requirements

- Validate contest mode.
- Validate contest status.
- Validate entry deadline.
- Validate prediction rules.
- Validate participant capacity.
- Verify sufficient virtual balance.
- Prevent duplicate participation.
- Reserve funds and create contest entry atomically.

### Completion Criteria

- Eligible users can join Practice contests.
- Invalid and duplicate entries are rejected.
- Concurrent joins cannot exceed capacity.
- Insufficient balance cannot produce an entry.
- Cross-mode participation is rejected.
- Contest participation tests pass.

## 15. B09: Practice Predictions and Settlement

### Objective

Ensure accurate, deterministic and auditable Practice Mode contest settlement.

### Planned Subphases

| Subphase | Module |
|---|---|
| B09.1 | Existing settlement service review |
| B09.2 | Prediction precision rules |
| B09.3 | Settlement price policy |
| B09.4 | Contest lifecycle verification |
| B09.5 | Ranking and tie handling |
| B09.6 | Virtual reward distribution |
| B09.7 | Cancellation and refund handling |
| B09.8 | Persisted contest results |
| B09.9 | Result screen integration |
| B09.10 | Settlement and recovery testing |

### Key Requirements

- Use approved market settlement prices.
- Reject stale or invalid settlement data.
- Maintain deterministic ranking.
- Prevent duplicate settlement.
- Prevent duplicate refunds.
- Persist final results.
- Protect predictions before the applicable visibility deadline.

### Completion Criteria

- Settlement results are reproducible.
- Winners and losers are classified correctly.
- Virtual rewards are credited accurately.
- Cancelled contests refund correctly.
- Repeated settlement does not duplicate rewards.
- Settlement tests pass.

## 16. B10: Leaderboards and Performance

### Objective

Provide accurate and isolated participation statistics.

### Planned Subphases

| Subphase | Module |
|---|---|
| B10.1 | Mode-specific leaderboard queries |
| B10.2 | Ranking policy |
| B10.3 | Daily leaderboard |
| B10.4 | Weekly leaderboard |
| B10.5 | Monthly leaderboard |
| B10.6 | User performance API |
| B10.7 | Performance chart integration |
| B10.8 | Pagination and privacy controls |
| B10.9 | Ranking and performance testing |

### Completion Criteria

- Practice and Real rankings remain separate.
- Performance uses verified participation records.
- Settled contests use persisted results.
- Unauthorized prediction disclosure is prevented.
- Pagination works correctly.

## 17. B11: Real Mode Integration

### Objective

Introduce approved real financial participation only after all required prerequisites are satisfied.

### Current Status

BLOCKED.

### Prerequisites

- Regulatory and legal approval.
- Approved financial provider.
- Verified financial environment isolation.
- Secure wallet ledger.
- Applicable KYC and eligibility controls.
- Independent security review.
- Approved financial operational procedures.

### Planned Subphases

| Subphase | Module |
|---|---|
| B11.1 | Real wallet security reassessment |
| B11.2 | Financial provider selection and approval |
| B11.3 | Real wallet and ledger integration |
| B11.4 | Verified deposit workflow |
| B11.5 | Withdrawal reservation workflow |
| B11.6 | Provider webhook verification |
| B11.7 | Financial reconciliation |
| B11.8 | Real contest participation |
| B11.9 | Real settlement |
| B11.10 | Real Mode frontend integration |
| B11.11 | Financial security and compliance testing |

### Completion Criteria

- All applicable legal and regulatory requirements are satisfied.
- Production financial provider is verified.
- Financial transactions are atomic and auditable.
- Deposits and withdrawals are reconciled.
- Real and Practice balances remain isolated.
- Independent security verification is completed.
- Explicit production activation approval is obtained.

Real Mode must remain disabled until all applicable completion criteria are satisfied.

## 18. B12: Admin Practice Management

### Objective

Extend existing administrative functionality to support controlled Practice Mode operations.

### Planned Subphases

| Subphase | Module |
|---|---|
| B12.1 | Existing admin architecture review |
| B12.2 | Participation mode configuration |
| B12.3 | Common contest templates |
| B12.4 | Independent Practice contest creation |
| B12.5 | Virtual balance policy management |
| B12.6 | Practice participant monitoring |
| B12.7 | Practice settlement monitoring |
| B12.8 | Cancellation and refund controls |
| B12.9 | Administrative audit logging |
| B12.10 | Admin regression testing |

### Completion Criteria

- Authorized administrators can manage Practice contests.
- Practice and Real contest instances remain separate.
- Administrative operations are permission-controlled.
- Virtual balance changes are auditable.
- Existing admin functionality remains compatible.

## 19. B13: Security and Regression Testing

### Objective

Verify the security, correctness and compatibility of the integrated platform.

### Planned Subphases

| Subphase | Module |
|---|---|
| B13.1 | Authentication security testing |
| B13.2 | Browser session and CSRF testing |
| B13.3 | Authorization testing |
| B13.4 | Participation mode isolation testing |
| B13.5 | Practice wallet integrity testing |
| B13.6 | Contest concurrency testing |
| B13.7 | Settlement and refund testing |
| B13.8 | Financial security testing, where applicable |
| B13.9 | Mobile application regression testing |
| B13.10 | Admin panel regression testing |
| B13.11 | Website responsive and integration testing |
| B13.12 | Dependency and secret scanning |
| B13.13 | Performance and reliability testing |
| B13.14 | Independent security review |

### Completion Criteria

- Applicable security findings are remediated and verified.
- Critical and High findings affecting release scope are resolved.
- Required automated tests pass.
- Mobile and admin regression tests pass.
- No unapproved functionality is enabled.
- Release readiness is documented.

Security testing must also occur throughout individual development phases and must not be postponed entirely until B13.

## 20. B14: Deployment and Production Readiness

### Objective

Deploy verified web functionality through a controlled release process.

### Planned Subphases

| Subphase | Module |
|---|---|
| B14.1 | Deployment architecture |
| B14.2 | Environment configuration |
| B14.3 | Database migration preparation |
| B14.4 | Staging deployment |
| B14.5 | HTTPS and cookie security |
| B14.6 | Reverse proxy and network configuration |
| B14.7 | Monitoring and observability |
| B14.8 | Backup and rollback procedures |
| B14.9 | Staging acceptance testing |
| B14.10 | Production release approval |
| B14.11 | Controlled production deployment |
| B14.12 | Post-deployment verification |

### Completion Criteria

- Staging environment verified.
- Production configuration reviewed.
- Database migrations verified.
- HTTPS enabled.
- Secure session configuration verified.
- Monitoring operational.
- Backup and rollback procedures verified.
- Applicable security and compliance gates satisfied.
- Production release approved.

Practice Mode may be released independently of Real Mode if all Practice Mode release requirements are satisfied.

## 21. Phase Dependencies

The proposed primary development sequence is:

```text
B01: Backend Audit
        |
B02: Web API Foundation
        |
B03: Mode Architecture
        |
B04: Secure Authentication
        |
B05: Practice Wallet
        |
B06: Mode Switching
        |
B07: Dashboard
        |
B08: Practice Contests
        |
B09: Predictions and Settlement
        |
B10: Leaderboards and Performance
        |
B12: Admin Practice Management
        |
B13: Security and Regression
        |
B14: Practice Release
```

B11 Real Mode development is a separately gated workstream.

Unresolved Real Mode dependencies must not unnecessarily block an independently approved and secure Practice Mode release.

Administrative capabilities required by earlier phases may be implemented before B12 when necessary.

## 22. Git Development Workflow

### Current Branch

```text
feature/web-api-foundation
```

### Development Rules

- Verify the current branch before modifying files.
- Review Git status before starting a new phase.
- Keep changes scoped to the active development task.
- Stage only intended files.
- Avoid staging unrelated untracked files.
- Review changes before committing.
- Run applicable tests before pushing.
- Use meaningful commit messages.
- Do not force-push shared development branches.
- Do not merge into main without explicit approval.

### Proposed Commit Examples

```text
docs(web): document platform architecture and roadmap

feat(web): introduce versioned web API router

feat(web): add platform configuration and feature flags

feat(web): add health and configuration endpoints

test(web): verify web API foundation
```

Commit grouping may be adjusted according to actual implementation boundaries.

## 23. Testing and Verification Workflow

Every development phase should follow this sequence:

1. Review the existing implementation.
2. Define the scope and acceptance criteria.
3. Identify affected files and services.
4. Implement the required changes.
5. Validate syntax and configuration.
6. Run focused automated tests.
7. Run applicable regression tests.
8. Review Git diff.
9. Document unresolved limitations.
10. Commit verified changes.
11. Push the development branch.
12. Update the roadmap and security findings.

A phase must not be marked VERIFIED until its required acceptance criteria have been satisfied.

## 24. Database Change Management

Database migrations must be introduced only when existing schema and services cannot safely satisfy the required functionality.

Before applying migrations:

- Verify the target database.
- Review existing migration history.
- Review migration dependencies.
- Inspect the current schema.
- Prepare appropriate backup and recovery procedures.
- Test migrations in a non-production environment.

Existing pending migrations must be reviewed before dependent functionality is activated.

## 25. Development Blockers and Pending Decisions

| Item | Current Status |
|---|---|
| Dhan credential rotation | Pending |
| MobSF environment example remediation | Pending |
| Comprehensive secret scanning | Pending |
| Observability migration verification | Pending |
| Current authentication security reassessment | Pending |
| Initial Practice wallet allocation | Business approval required |
| Practice wallet refill policy | Business approval required |
| Settlement price policy | Technical and business approval required |
| Leaderboard ranking policy | Pending |
| Real financial provider | Blocked |
| Real Mode regulatory eligibility | Blocked |
| Independent security assessment | Pending |
| Production deployment configuration | Pending |

Credential exposure must be addressed promptly.

Business decisions must not be silently converted into production configuration defaults.

## 26. Definition of Done

A development module is considered complete when:

- Required functionality is implemented.
- Acceptance criteria are satisfied.
- Applicable security requirements are enforced.
- Required tests pass.
- Existing platform compatibility is verified.
- Documentation is updated.
- Known limitations are recorded.
- Changes are committed and pushed.
- No unapproved production functionality is activated.

## 27. Current Development Checkpoint

Current phase:

```text
B02: Dedicated Web API Architecture
```

Current subphase:

```text
B02.2: Architecture Documentation
```

Next implementation subphase:

```text
B02.3: Dedicated Web API Foundation
```

The next implementation step will introduce the dedicated web API module structure and versioned router.

No new authentication, wallet, contest participation or financial operations will be activated during the foundation phase.

## 28. Related Documentation

- web-architecture.md
- web-api-contracts.md
- security-audit.md

## 29. Roadmap Maintenance

This roadmap must be updated throughout development.

Each completed phase should record:

- Completion date.
- Implemented functionality.
- Relevant commit references.
- Test results.
- Security verification results.
- Remaining limitations.
- Next development checkpoint.

Changes to phase order, business requirements or implementation scope must be documented.

## 30. Final Development Policy

MarketPe web development will proceed incrementally with security, financial integrity, data isolation and backward compatibility as mandatory requirements.

Practice Mode will be developed as a genuine virtual participation feature.

Real Mode will remain disabled until all applicable technical, financial, legal and regulatory requirements have been satisfied.