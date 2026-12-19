
const express = require("express");
const cors = require("cors");
const helmet = require("helmet");
const morgan = require("morgan");

const healthRoutes = require("./routes/health.routes");
const authRoutes = require("./routes/auth.routes");
const kycRoutes = require("./routes/kyc.routes");
const walletRoutes = require("./routes/wallet.routes");
const walletPaymentsRoutes = require("./routes/wallet-payments.routes");
const onboardingRoutes = require("./routes/onboarding.routes");
const dashboardRoutes = require("./routes/dashboard.routes");
const demoContestRoutes = require("./routes/demo-contest.routes");
const practiceContestRoutes = require("./routes/practice-contest.routes");
const adminContestRoutes = require("./routes/admin-contest.routes");
const marketRoutes = require("./routes/market.routes");
const profileRoutes = require("./routes/profile.routes");
const leaderboardRoutes = require("./routes/leaderboard.routes");

const webRoutes = require("./web/routes");

const { apiRequestLogger } = require("./services/api-observability.service");
const { adminCors } = require("./middleware/admin-browser-security");

const {
    errorHandler,
    notFoundHandler,
} = require("./middleware/errorHandler");

const app = express();

app.use(helmet());

// Dedicated Web API pipeline. The Web frontend communicates through its
// same-origin BFF, so it must not inherit the legacy public CORS policy.
// Keep this before the legacy middleware below to avoid changing Mobile/Admin
// API compatibility.
app.use(
    "/api/web/v1",
    apiRequestLogger,
    morgan("dev"),
    webRoutes
);

// Exact credentialed Admin CORS must run before both body parsing and the
// legacy wildcard policy. It also terminates approved preflight requests.
app.use("/api/auth/admin", adminCors);
app.use("/api/admin", adminCors);

// Legacy Mobile routes retain their existing cross-origin behavior.
const legacyCors = cors();
app.use((req, res, next) => {
    if (req.path.startsWith("/api/auth/admin") || req.path.startsWith("/api/admin")) return next();
    return legacyCors(req, res, next);
});

// Existing API request body parsing
app.use(express.json());

app.use(express.urlencoded({ extended: true }));

// Existing API observability
app.use("/api", apiRequestLogger);

app.use(morgan("dev"));

// Existing Mobile and Admin APIs
app.use("/api/health", healthRoutes);
app.use("/api/auth", authRoutes);
app.use("/api/kyc", kycRoutes);
app.use("/api/wallet", walletRoutes);
app.use("/api/wallet/payments", walletPaymentsRoutes);
app.use("/api/onboarding", onboardingRoutes);
app.use("/api/dashboard", dashboardRoutes);
app.use("/api/demo-contests", demoContestRoutes);
app.use("/api/practice-contests", practiceContestRoutes);
app.use("/api/admin", adminContestRoutes);
app.use("/api/market", marketRoutes);
app.use("/api/profile", profileRoutes);
app.use("/api/leaders", leaderboardRoutes);

// Existing global error handling
app.use(notFoundHandler);
app.use(errorHandler);

module.exports = app;
