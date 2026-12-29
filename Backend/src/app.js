const crypto = require("crypto")
const path = require("path")
const fs = require("fs")
const express = require("express")
const cookieParser = require("cookie-parser")
const helmet = require("helmet")
const cors = require("cors")
const pinoHttp = require("pino-http")
const mongoose = require("mongoose")
const logger = require("./config/logger")
const { getEnv } = require("./config/env")
const { shared } = require("./config/redis")
const { createLimiters } = require("./middlewares/rateLimit.middleware")
const { notFound, errorHandler } = require("./middlewares/error.middleware")
const createAuthRouter = require("./routes/auth.route")
const createInterviewRouter = require("./routes/interview.routes")
const { getQueueStats } = require("./queue/reportQueue")

async function health(req, res) {
    const db = mongoose.connection.readyState === 1
    let redis = "disabled"
    const client = shared()
    if (client) {
        try {
            await client.ping()
            redis = "ok"
        } catch {
            redis = "down"
        }
    }
    const queue = await getQueueStats().catch(() => null)
    const healthy = db && redis !== "down"
    res.status(healthy ? 200 : 503).json({ status: healthy ? "ok" : "degraded", db: db ? "ok" : "down", redis, queue })
}

function createApp() {
    const env = getEnv()
    const app = express()
    const limiters = createLimiters()

    // behind a reverse proxy (nginx, a cloud load balancer) the real client IP is in X-Forwarded-For
    if (env.NODE_ENV === "production" && env.TRUST_PROXY_HOPS > 0) app.set("trust proxy", env.TRUST_PROXY_HOPS)

    const serveSite = env.SERVE_FRONTEND === "true"
    const siteDir = env.FRONTEND_DIST || path.join(__dirname, "..", "..", "frontend", "dist")
    if (serveSite && !fs.existsSync(path.join(siteDir, "index.html"))) {
        throw new Error(`SERVE_FRONTEND is true but ${path.join(siteDir, "index.html")} does not exist. Build the frontend first (cd frontend && npm run build).`)
    }

    app.use(
        pinoHttp({
            logger,
            genReqId: (req, res) => {
                const id = req.headers["x-request-id"] || crypto.randomUUID()
                res.setHeader("X-Request-Id", id)
                return id
            },
            autoLogging: { ignore: (req) => req.url === "/health" },
        })
    )
    app.use(
        helmet(
            serveSite
                ? {
                      // the website is served from here, so allow what it uses: canvas/data images and blob workers
                      contentSecurityPolicy: {
                          useDefaults: true,
                          directives: {
                              "img-src": ["'self'", "data:", "blob:"],
                              "worker-src": ["'self'", "blob:"],
                              "connect-src": ["'self'"],
                          },
                      },
                  }
                : undefined
        )
    )
    // CLIENT_ORIGIN may list several origins separated by commas
    const allowedOrigins = env.CLIENT_ORIGIN.split(",").map((o) => o.trim()).filter(Boolean)
    app.use(
        cors({
            origin: (origin, callback) => callback(null, !origin || allowedOrigins.includes(origin)),
            credentials: true,
        })
    )

    app.get("/health", health)

    app.use("/api", limiters.api)
    app.use(express.json({ limit: "100kb" }))
    app.use(cookieParser())
    app.use("/api/auth", createAuthRouter(limiters))
    app.use("/api/interview", createInterviewRouter(limiters))

    if (serveSite) {
        // built files have hashed names, so browsers may keep them for a year; a missing one is a real 404
        app.use("/assets", express.static(path.join(siteDir, "assets"), { immutable: true, maxAge: "1y", fallthrough: false }))
        app.use(express.static(siteDir, { index: false, maxAge: "1h" }))
        // single page app: every other page address loads index.html and React Router takes over
        app.get(/^\/(?!api\/|health$).*/, (req, res) => {
            res.sendFile(path.join(siteDir, "index.html"), { headers: { "Cache-Control": "no-cache" } })
        })
    }

    app.use(notFound)
    app.use(errorHandler)
    return app
}

module.exports = createApp
