const crypto = require("crypto");

const SENSITIVE_KEY = /(token|secret|password|otp|authorization|aadhaar|pan|wallet|mobile|phone)/i;

// Provider modules are also used by isolated unit tests. Loading the database
// at module import time would make those tests require database settings even
// though no observability record is being persisted. Production operations
// still load the same validated pool when a database operation is requested.
function getPool() {
    return require("../config/database");
}

function isObservabilityEnabled(env = process.env) {
    return env.OBSERVABILITY_LOGGING_ENABLED !== "false"
        && env.NODE_ENV !== "test"
        && !env.NODE_TEST_CONTEXT;
}

function truncate(value, max = 240) {
    return String(value || "").replace(/[\r\n]+/g, " ").slice(0, max) || null;
}

function sanitizeMetadata(value) {
    if (!value || typeof value !== "object") return {};
    return Object.fromEntries(Object.entries(value).flatMap(([key, item]) => {
        if (SENSITIVE_KEY.test(key)) return [];
        if (Array.isArray(item)) return [[key, item.slice(0, 20).map((entry) => typeof entry === "object" ? "[object]" : String(entry).slice(0, 80))]];
        if (item && typeof item === "object") return [[key, sanitizeMetadata(item)]];
        return [[key, typeof item === "string" ? item.slice(0, 160) : item]];
    }));
}

function errorDetails(error) {
    const message = truncate(error?.message || error, 240);
    const timeout = /abort|timeout|timed out/i.test(message || "");
    return { outcome: timeout ? "TIMEOUT" : "FAILURE", errorCode: truncate(error?.code, 80), errorMessage: message };
}

async function record(entry) {
    if (!isObservabilityEnabled()) return;
    const payload = {
        source: entry.source,
        provider: truncate(entry.provider, 64) || "UNKNOWN",
        operation: truncate(entry.operation, 160) || "unknown",
        method: truncate(entry.method, 16),
        statusCode: Number.isInteger(entry.statusCode) ? entry.statusCode : null,
        outcome: ["SUCCESS", "FAILURE", "TIMEOUT", "SKIPPED"].includes(entry.outcome) ? entry.outcome : "FAILURE",
        durationMs: Number.isFinite(entry.durationMs) ? Math.max(0, Math.round(entry.durationMs)) : null,
        correlationId: entry.correlationId || null,
        userId: entry.userId || null,
        clientFingerprint: truncate(entry.clientFingerprint, 64),
        errorCode: truncate(entry.errorCode, 80),
        errorMessage: truncate(entry.errorMessage, 240),
        metadata: sanitizeMetadata(entry.metadata),
    };
    try {
        await getPool().query(
            `INSERT INTO api_provider_logs
             (source, provider, operation, method, status_code, outcome, duration_ms, correlation_id, user_id, client_fingerprint, error_code, error_message, metadata)
             VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)`,
            [payload.source, payload.provider, payload.operation, payload.method, payload.statusCode, payload.outcome, payload.durationMs, payload.correlationId, payload.userId, payload.clientFingerprint, payload.errorCode, payload.errorMessage, payload.metadata]
        );
    } catch (error) {
        // Observability is intentionally non-blocking: logging must never break a user request.
        console.error("[Observability] Could not persist log:", error.message);
    }
}

function logProviderCall({ provider, operation, method = "GET", startedAt, statusCode, metadata, error }) {
    const failed = error ? errorDetails(error) : null;
    return record({
        source: "PROVIDER", provider, operation, method, statusCode,
        outcome: failed?.outcome || (statusCode >= 400 ? "FAILURE" : "SUCCESS"),
        durationMs: Date.now() - startedAt,
        errorCode: failed?.errorCode || (statusCode >= 400 ? `HTTP_${statusCode}` : null),
        errorMessage: failed?.errorMessage,
        metadata,
    });
}

function clientFingerprint(req) {
    const source = `${req.ip || ""}|${req.get("user-agent") || ""}`;
    return crypto.createHash("sha256").update(source).digest("hex").slice(0, 24);
}

function apiRequestLogger(req, res, next) {
    const startedAt = Date.now();
    const correlationId = crypto.randomUUID();
    req.correlationId = correlationId;
    res.setHeader("X-Correlation-Id", correlationId);
    res.once("finish", () => {
        const operation = `${req.method} ${req.baseUrl || ""}${req.path || ""}`;
        if (req.path?.startsWith("/observability") || req.path === "/") return;
        void record({
            source: "API", provider: "MARKETPE_API", operation, method: req.method,
            statusCode: res.statusCode, outcome: res.statusCode >= 500 ? "FAILURE" : "SUCCESS",
            durationMs: Date.now() - startedAt, correlationId,
            userId: req.auth?.sub, clientFingerprint: clientFingerprint(req),
            metadata: { route: req.route?.path || null },
        });
    });
    return next();
}

async function listLogs({ provider, source, outcome, limit = 100 }) {
    const values = [];
    const clauses = [];
    if (provider && provider !== "ALL") { values.push(provider); clauses.push(`provider = $${values.length}`); }
    if (source && source !== "ALL") { values.push(source); clauses.push(`source = $${values.length}`); }
    if (outcome && outcome !== "ALL") { values.push(outcome); clauses.push(`outcome = $${values.length}`); }
    values.push(Math.min(Math.max(Number(limit) || 100, 1), 250));
    const result = await getPool().query(
        `SELECT id, source, provider, operation, method, status_code, outcome, duration_ms, correlation_id, error_code, error_message, metadata, created_at
         FROM api_provider_logs ${clauses.length ? `WHERE ${clauses.join(" AND ")}` : ""}
         ORDER BY created_at DESC LIMIT $${values.length}`,
        values
    );
    return result.rows;
}

async function getSummary() {
    const result = await getPool().query(`
        SELECT provider, outcome, COUNT(*)::int AS count,
               ROUND(AVG(duration_ms) FILTER (WHERE duration_ms IS NOT NULL))::int AS avg_duration_ms
        FROM api_provider_logs
        WHERE created_at >= NOW() - INTERVAL '24 hours'
        GROUP BY provider, outcome
        ORDER BY provider, outcome
    `);
    return result.rows;
}

module.exports = { apiRequestLogger, errorDetails, getSummary, isObservabilityEnabled, listLogs, logProviderCall, record };
