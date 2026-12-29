const { z } = require("zod")

/*
 * All configuration is read and validated in one place. If something is missing or
 * wrong, the server stops at startup with a clear message instead of failing later.
 */
const baseSchema = z.object({
    NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
    PORT: z.coerce.number().int().positive().default(3000),
    MONGO_URI: z.string({ error: "MONGO_URI is required" }).min(1, "MONGO_URI is required"),
    JWT_SECRET: z.string({ error: "JWT_SECRET is required" }).min(16, "JWT_SECRET must be at least 16 characters"),
    GOOGLE_GENAI_API_KEY: z.string({ error: "GOOGLE_GENAI_API_KEY is required" }).min(1, "GOOGLE_GENAI_API_KEY is required"),
    GEMINI_MODEL: z.string().default("gemini-3.5-flash-lite"),
    AI_TIMEOUT_MS: z.coerce.number().int().positive().default(60000),
    AI_MAX_ATTEMPTS: z.coerce.number().int().min(1).max(6).default(3),
    // USD per 1 million tokens, from the provider's pricing page. Optional: without them cost is not estimated.
    AI_PRICE_INPUT_PER_M: z.preprocess((v) => (v === "" ? undefined : v), z.coerce.number().nonnegative().optional()),
    AI_PRICE_OUTPUT_PER_M: z.preprocess((v) => (v === "" ? undefined : v), z.coerce.number().nonnegative().optional()),
    AI_RETRY_BASE_MS: z.coerce.number().int().min(1).default(1500),

    // Free-hosting mode: the API also serves the built website, so one service is enough.
    SERVE_FRONTEND: z.enum(["true", "false"]).default("false"),
    FRONTEND_DIST: z.string().optional(),
    // Set to false where there is no Chrome (for example a 512 MB free server): the PDF resume button then explains it.
    PDF_ENABLED: z.enum(["true", "false"]).default("true"),
    // How many proxies sit in front of the API (Caddy / nginx / a platform's load balancer).
    TRUST_PROXY_HOPS: z.coerce.number().int().min(0).max(5).default(1),

    // Redis is optional: without it the app uses an in-process queue and in-memory rate limits.
    REDIS_URL: z.string().optional(),
    WORKER_IN_PROCESS: z.enum(["true", "false"]).default("true"),
    QUEUE_CONCURRENCY: z.coerce.number().int().min(1).max(20).default(2),
    AI_REQUESTS_PER_MINUTE: z.coerce.number().int().positive().default(20),

    CLIENT_ORIGIN: z.string().default("http://localhost:5173"),
    DAILY_REPORT_LIMIT: z.coerce.number().int().positive().default(10),
    // all users together; protects your AI bill if someone creates many accounts
    GLOBAL_DAILY_REPORT_LIMIT: z.coerce.number().int().positive().default(300),
    LOG_LEVEL: z.enum(["fatal", "error", "warn", "info", "debug", "trace", "silent"]).optional(),
})

/*
 * Extra checks that only apply when NODE_ENV=production: refuse settings that are fine on your
 * laptop but unsafe on the internet.
 */
const isLocalHttp = (origin) => /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin)

const schema = baseSchema.superRefine((env, ctx) => {
    if (env.NODE_ENV !== "production") return
    const problem = (path, message) => ctx.addIssue({ code: "custom", path: [path], message })

    if (env.JWT_SECRET.length < 32) problem("JWT_SECRET", "in production it must be at least 32 characters (try: node -e \"console.log(require('crypto').randomBytes(32).toString('hex'))\")")
    if (/change-?me/i.test(env.JWT_SECRET)) problem("JWT_SECRET", "this is still the example value; generate your own")

    for (const origin of env.CLIENT_ORIGIN.split(",").map((o) => o.trim()).filter(Boolean)) {
        if (!origin.startsWith("https://") && !isLocalHttp(origin)) {
            problem("CLIENT_ORIGIN", `"${origin}" must start with https:// in production (plain http is only allowed for localhost)`)
        }
    }
})

function loadEnv(source = process.env) {
    const input = { ...source }
    // Render tells every service its own public address; use it when CLIENT_ORIGIN was not set
    if (!input.CLIENT_ORIGIN && input.RENDER_EXTERNAL_URL) input.CLIENT_ORIGIN = input.RENDER_EXTERNAL_URL
    const result = schema.safeParse(input)
    if (!result.success) {
        const lines = result.error.issues.map((i) => `  - ${i.path.join(".") || "env"}: ${i.message}`)
        throw new Error(`Invalid environment configuration:\n${lines.join("\n")}`)
    }
    const env = result.data
    return { ...env, REDIS_URL: env.REDIS_URL || undefined }
}

let cached = null
function getEnv() {
    if (!cached) cached = loadEnv()
    return cached
}

function resetEnvCache() {
    cached = null
}

const knownEnvKeys = Object.keys(baseSchema.shape)

module.exports = { loadEnv, getEnv, resetEnvCache, knownEnvKeys }
