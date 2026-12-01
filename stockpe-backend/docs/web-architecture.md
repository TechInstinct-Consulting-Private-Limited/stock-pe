# MarketPe Web Platform Architecture

## 1. Document Information

| Property | Value |
|---|---|
| Project | MarketPe |
| Backend | Node.js / Express.js |
| Database | PostgreSQL |
| Web Framework | Next.js |
| API Version | v1 |
| Development Branch | feature/web-api-foundation |
| Base Commit | e1a802a |
| Document Version | 1.0.0 |
| Created On | 2026-12-01 |
| Status | Proposed Architecture |

## 2. Purpose

This document defines the architecture for integrating the MarketPe web platform with the existing backend infrastructure.

The primary objective is to introduce dedicated web APIs while maintaining compatibility with the existing mobile application and admin panel.

The web platform will support two participation modes:

- Practice Mode
- Real Mode

Both modes will use a common user account while maintaining isolated financial balances, contest participation, transactions, results and performance records.

## 3. Architecture Principles

- Reuse the existing Node.js backend.
- Reuse the existing PostgreSQL database.
- Follow a modular monolith architecture.
- Introduce versioned web-specific API endpoints.
- Maintain backward compatibility with existing mobile and admin APIs.
- Reuse validated business services wherever possible.
- Avoid unnecessary duplication of business logic.
- Enforce financial isolation between Practice and Real modes.
- Apply security controls at the backend level.
- Do not expose incomplete or unverified financial functionality.

## 4. Technology Stack

### Web Application

- Next.js App Router
- React
- TypeScript
- Tailwind CSS
- Server-side Route Handlers
- Backend for Frontend (BFF) architecture

### Backend

- Node.js
- Express.js
- PostgreSQL
- JSON Web Tokens
- bcrypt
- Express Rate Limit
- Helmet
- Existing market data providers
- Existing notification infrastructure

### Existing Platforms

- React Native / Expo Mobile Application
- Existing MarketPe Admin Panel
- Existing Node.js REST APIs

## 5. High-Level Architecture

```text
MarketPe Platform
|
|-- Mobile Application
|   |-- Existing Mobile APIs
|
|-- Web Application
|   |-- Next.js Frontend
|   |-- Next.js BFF
|       |-- Dedicated Web APIs
|
|-- Admin Panel
|   |-- Existing Admin APIs
|
|-- Node.js / Express Backend
|   |-- Authentication Services
|   |-- User Profile Services
|   |-- KYC Services
|   |-- Market Data Services
|   |-- Contest Services
|   |-- Practice Mode Services
|   |-- Real Mode Services
|   |-- Notification Services
|   |-- Wallet Services
|
|-- PostgreSQL Database
    |-- Shared User Data
    |-- Practice Mode Data
    |-- Real Mode Data
    |-- Authentication Sessions
    |-- Audit Records
```

The architecture represents the intended target state. Individual components will be implemented and verified in subsequent development phases.

## 6. Backend API Architecture

The existing API routes will remain available.

New web-specific endpoints will be introduced under:

```text
/api/web/v1
```

### API Separation

| Platform | API Namespace |
|---|---|
| Mobile Application | Existing /api/* routes |
| Admin Panel | Existing /api/admin/* routes |
| Web Application | /api/web/v1/* |

Web controllers will reuse existing business services only after their compatibility, security and transactional behavior have been reviewed.

Existing mobile and admin endpoints must not be modified unnecessarily.

## 7. Proposed Backend Directory Structure

```text
stockpe-backend/
|
|-- docs/
|
|-- src/
|   |-- controllers/
|   |-- routes/
|   |-- services/
|   |-- middleware/
|   |-- database/
|   |
|   |-- web/
|       |-- config/
|       |-- routes/
|       |-- controllers/
|       |-- services/
|       |-- middleware/
|       |-- validators/
|       |-- serializers/
|
|-- test/
|-- server.js
|-- package.json
```

### Module Responsibilities

| Module | Responsibility |
|---|---|
| config | Platform configuration and feature flags |
| routes | Web API endpoint definitions |
| controllers | Request and response coordination |
| services | Web-specific business orchestration |
| middleware | Authentication, authorization and security |
| validators | Request validation |
| serializers | Consistent and safe response formatting |

Shared business logic should remain within reusable backend services.

## 8. Backend for Frontend Architecture

The Next.js application will act as a Backend for Frontend.

```text
Browser
   |
   v
Next.js Route Handler
   |
   v
Node.js Web API
   |
   v
Business Services
   |
   v
PostgreSQL
```

The BFF will be responsible for:

- Secure browser session management.
- Server-side communication with backend APIs.
- Authentication token handling.
- CSRF protection.
- Controlled request forwarding.
- Consistent error handling.
- Preventing exposure of backend credentials.

The BFF must not replace backend authentication or authorization.

Sensitive authentication tokens must not be stored in browser localStorage.

## 9. Authentication Architecture

The web platform will reuse the existing account system.

### Proposed Authentication Flow

1. User enters a mobile number.
2. Backend evaluates the account and browser device registration.
3. A recognized device may proceed through MPIN authentication.
4. A new or unrecognized device requires OTP verification.
5. User creates or configures an MPIN when required.
6. Backend establishes an authenticated session.
7. KYC and participation eligibility are evaluated separately.
8. User is redirected to the appropriate platform screen.

### Authentication Requirements

- OTP verification through the configured provider.
- Server-side MPIN verification.
- Secure password and MPIN hashing.
- Browser-specific device identification.
- Short-lived access tokens.
- Refresh token rotation.
- Session revocation.
- Authentication rate limiting.
- Protection against OTP replay.
- Protection against account enumeration.
- Recent authentication before sensitive account changes.

Existing authentication services must be reviewed and hardened before production web authentication is enabled.

## 10. Session Management

Browser authentication will use secure server-managed cookies.

Production cookies must use appropriate security attributes:

- HttpOnly
- Secure
- SameSite
- Restricted path and domain
- Controlled expiration

Additional requirements:

- CSRF protection for state-changing requests.
- Server-side session validation.
- Atomic refresh token rotation.
- Logout and session revocation.
- No raw token logging.
- No client-side authorization dependency.

Frontend route guards are intended for navigation and user experience. Backend authorization remains mandatory.

## 11. Participation Mode Architecture

The platform will support two participation modes.

### Practice Mode

Practice Mode allows users to participate in contests using virtual funds without risking real money.

Practice Mode will use:

- Real user accounts.
- Real market data.
- Virtual wallet balances.
- Practice contest participation.
- Practice predictions.
- Practice settlement.
- Practice leaderboard.
- Practice performance history.

Practice Mode is a genuine platform feature, not a frontend mock or development-only environment.

Virtual funds must not be withdrawable, transferable or convertible into real funds.

### Real Mode

Real Mode is intended for eligible users participating with real financial balances.

Real Mode requires:

- Verified authentication.
- Applicable KYC and eligibility checks.
- Approved financial infrastructure.
- Secure wallet transactions.
- Real contest participation.
- Verified settlement.
- Regulatory and compliance approval.

Real Mode must remain disabled until all required security, financial and compliance controls are verified.

## 12. Mode Isolation

| Component | Practice Mode | Real Mode |
|---|---|---|
| User Account | Shared | Shared |
| Authentication | Shared | Shared |
| Market Data | Shared | Shared |
| User Profile | Shared | Shared |
| Wallet | Virtual | Real |
| Transactions | Isolated | Isolated |
| Contest Instances | Isolated | Isolated |
| Predictions | Isolated | Isolated |
| Settlement | Isolated | Isolated |
| Leaderboard | Isolated | Isolated |
| Performance | Isolated | Isolated |
| Withdrawal | Not Allowed | Subject to Approval |

The backend must validate participation mode independently of the frontend.

A user must not be able to access or manipulate another mode by changing a request parameter or contest identifier.

## 13. Mode Switching

The website will provide a global participation mode selector.

Proposed modes:

```typescript
type ParticipationMode = "practice" | "real";
```

Mode-specific screens will include:

- Dashboard
- Contests
- My Contests
- Wallet
- Leaderboard
- Performance History

Common screens will include:

- Markets
- Profile
- Account Settings
- Notifications
- Help and Support

Changing the selected mode must not transfer balances, change ownership of existing contest entries or bypass backend eligibility checks.

Practice Mode is the proposed default participation mode.

## 14. Wallet Architecture

### Practice Wallet

The existing Demo USDT wallet infrastructure will be evaluated for reuse.

The Practice Wallet must support:

- Virtual balance initialization.
- Available balance.
- Reserved balance.
- Contest entry reservation.
- Reward settlement.
- Cancellation refunds.
- Transaction history.

An optional refill mechanism may be introduced after business rules and abuse-prevention controls are approved.

Existing mobile Demo Credits behavior must remain compatible.

### Real Wallet

The Real Wallet must remain separate from the Practice Wallet.

Required capabilities include:

- Available and reserved balances.
- Verified deposits.
- Withdrawal reservations.
- Transaction reconciliation.
- Idempotent payment operations.
- Provider webhook verification.
- Financial audit records.
- Environment isolation.

The existing real-wallet implementation requires further security review before production use.

## 15. Contest Architecture

A common contest template may be used to create independent Practice and Real contest instances.

Each contest instance must have:

- Unique identifier.
- Participation mode.
- Market instrument.
- Entry amount.
- Prize distribution.
- Participant capacity.
- Contest lifecycle.
- Prediction rules.
- Settlement configuration.

Contest joining must validate:

- User authentication.
- Participation eligibility.
- Contest mode.
- Contest status.
- Entry deadline.
- Participant capacity.
- Available balance.
- Duplicate participation.

Wallet reservation and contest entry creation must occur within a single database transaction.

Settlement and refunds must be idempotent.

## 16. Market Data Architecture

The existing market data infrastructure will be reused.

Market prices may be shared across both participation modes.

The platform must distinguish between:

- Display prices.
- Prediction reference prices.
- Official settlement prices.

Contest settlement must use a verified and deterministic price-selection policy.

Stale, missing or invalid market data must not result in incorrect financial settlement.

## 17. Database Architecture

The existing PostgreSQL database will remain the primary database.

The following data domains will be maintained:

- Users and profiles.
- Authentication devices and sessions.
- KYC verification records.
- Market data.
- Contest definitions.
- Contest participation.
- Practice wallet accounts and activity.
- Real wallet accounts and ledger.
- Notifications.
- Audit records.

Database changes must be introduced through version-controlled migrations.

Existing tables and services must be evaluated before introducing additional tables.

Financial operations must use appropriate transactions, locking, unique constraints and precise monetary representations.

## 18. API Response Standards

Successful responses should follow a consistent structure.

```json
{
  "success": true,
  "data": {}
}
```

Error responses should follow a consistent structure.

```json
{
  "success": false,
  "error": {
    "code": "ERROR_CODE",
    "message": "User-friendly error message"
  }
}
```

Responses must not expose:

- Database credentials.
- Authentication secrets.
- Raw provider tokens.
- Internal stack traces.
- Sensitive financial information belonging to other users.

Detailed endpoint contracts will be maintained in web-api-contracts.md.

## 19. Security Architecture

The web platform must implement:

- Authentication and authorization.
- Request validation.
- Rate limiting.
- Secure session management.
- CSRF protection.
- Restricted CORS configuration.
- Trusted proxy configuration.
- Secret management.
- Sensitive log redaction.
- Financial transaction isolation.
- Idempotency controls.
- Audit logging.
- Production feature flags.

Security findings and remediation requirements will be maintained in security-audit.md.

## 20. Feature Flags

Incomplete functionality must remain disabled by default.

Proposed feature flags include:

- Web Authentication
- Practice Contests
- Real Contests
- Deposits
- Withdrawals
- Practice Wallet Refill

Feature flags must be enforced by the backend, not only by frontend visibility.

## 21. Environment Strategy

The platform will support:

- Local Development
- Staging
- Production

Development mocks must remain separate from user-facing Practice Mode.

Production must not silently fall back to mock authentication, mock KYC, simulated payment providers or development settlement mechanisms.

Financial data and payment-provider operations must be appropriately isolated between environments.

## 22. Testing Strategy

Development must include:

- Unit testing.
- API integration testing.
- Authentication testing.
- Authorization testing.
- Mode isolation testing.
- Wallet transaction testing.
- Concurrent participation testing.
- Settlement and refund testing.
- Mobile API regression testing.
- Admin API regression testing.
- Security testing.

Existing production functionality must remain compatible throughout web development.

## 23. Deployment Strategy

The web application will be deployed with a supported Next.js server runtime.

The existing backend will expose the dedicated versioned web API.

Production deployment requires:

- HTTPS.
- Secure environment configuration.
- Verified database migrations.
- Health monitoring.
- Restricted access to sensitive endpoints.
- Secure payment-provider configuration.
- Backup and rollback procedures.
- Completed security and compliance review.

The deployment topology will be finalized during the deployment phase.

## 24. Current Development Baseline

The web development branch is based on commit e1a802a.

Existing Mobile App, Backend and Admin Panel development commits have been pushed to their respective remote branches.

The following items remain pending:

- Dhan credential rotation.
- Comprehensive secret scanning.
- Database migration verification.
- Authentication hardening.
- Practice contest settlement review.
- Real wallet security review.
- Financial provider integration.
- Regulatory and compliance review.

An additional local backup was deferred. Existing untracked security implementation and backup files are preserved.

These pending items must not be considered completed security controls.

## 25. Development Scope

The initial web API foundation phase will introduce:

- Dedicated web API directory structure.
- Versioned web API router.
- Platform configuration.
- Disabled-by-default feature flags.
- Web API health endpoint.
- Platform configuration endpoint.
- Foundation tests.

Authentication, contest participation, wallet operations and database modifications will be implemented in subsequent phases.

## 26. Related Documentation

- web-api-contracts.md
- security-audit.md
- development-roadmap.md

## 27. Architecture Approval

This document establishes the proposed technical direction for MarketPe web development.

Implementation decisions involving financial rules, virtual balance allocation, real-money participation, regulatory requirements and production security must be separately reviewed before