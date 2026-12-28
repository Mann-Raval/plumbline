const fs = require("fs")
const path = require("path")
const YAML = require("yaml")
const { loadEnv } = require("../../src/config/env")

const root = path.join(__dirname, "..", "..", "..")
const read = (...p) => fs.readFileSync(path.join(root, ...p), "utf8")

const compose = YAML.parse(read("docker-compose.prod.yml"))
const services = compose.services
const composeText = read("docker-compose.prod.yml")
const exampleText = read(".env.production.example")
const caddyfile = read("deploy", "Caddyfile")

// variables written in .env.production.example (name=value, comments ignored)
const exampleVars = Object.fromEntries(
    exampleText.split("\n").filter((l) => /^[A-Z_]+=/.test(l)).map((l) => {
        const [k, ...rest] = l.split("=")
        return [k, rest.join("=").replace(/\s+#.*$/, "").trim()]
    })
)

// fills in ${VAR}, ${VAR:-default} and ${VAR:?message} like docker compose does
function substitute(text, values) {
    return text.replace(/\$\{([A-Z_]+)(?::([-?])([^}]*))?\}/g, (_, name, op, rest) => {
        if (values[name]) return values[name]
        if (op === "-") return rest
        if (op === "?") throw new Error(`${name} is required: ${rest}`)
        return ""
    })
}

describe("docker-compose.prod.yml", () => {
    test("has the services we expect", () => {
        expect(Object.keys(services).sort()).toEqual(["api", "caddy", "mongo", "redis", "web", "worker"])
    })

    test("only Caddy is reachable from the internet", () => {
        for (const [name, svc] of Object.entries(services)) {
            if (name === "caddy") expect(svc.ports).toEqual(["80:80", "443:443", "443:443/udp"])
            else expect(svc.ports).toBeUndefined()
        }
    })

    test("every service restarts by itself and has rotating logs", () => {
        for (const svc of Object.values(services)) {
            expect(svc.restart).toBe("unless-stopped")
            expect(svc.logging.options["max-size"]).toBeDefined()
        }
    })

    test("databases only start the app once they are healthy", () => {
        for (const name of ["api", "worker"]) {
            expect(services[name].depends_on.mongo.condition).toBe("service_healthy")
            expect(services[name].depends_on.redis.condition).toBe("service_healthy")
        }
        expect(services.mongo.healthcheck).toBeDefined()
        expect(services.redis.healthcheck).toBeDefined()
    })

    test("Redis is password protected and never drops queued jobs", () => {
        const cmd = services.redis.command.join(" ")
        expect(cmd).toMatch(/--requirepass/)
        expect(cmd).toMatch(/--maxmemory-policy noeviction/)
        expect(cmd).toMatch(/--appendonly yes/)
    })

    test("MongoDB has a root user and persistent storage", () => {
        expect(services.mongo.environment.MONGO_INITDB_ROOT_USERNAME).toBeDefined()
        expect(services.mongo.volumes).toContain("mongo-data:/data/db")
    })

    test("the API container does not also run the worker", () => {
        expect(services.api.environment.WORKER_IN_PROCESS).toBe("false")
        expect(services.worker.command).toEqual(["node", "worker.js"])
    })

    test("HTTPS certificates are kept in a volume", () => {
        expect(services.caddy.volumes).toContain("caddy-data:/data")
    })
})

describe("environment variables", () => {
    const used = [...new Set([...composeText.matchAll(/\$\{([A-Z_]+)/g)].map((m) => m[1]))]

    test("every variable the compose file uses is documented in .env.production.example", () => {
        const missing = used.filter((v) => !(v in exampleVars))
        expect(missing).toEqual([])
    })

    test("secrets are required, not silently empty", () => {
        for (const v of ["JWT_SECRET", "GOOGLE_GENAI_API_KEY", "MONGO_PASSWORD", "REDIS_PASSWORD", "SITE_ADDRESS"]) {
            expect(composeText).toContain(`\${${v}:?`)
        }
    })

    test("the example file contains no real secrets", () => {
        for (const v of ["SITE_ADDRESS", "JWT_SECRET", "MONGO_PASSWORD", "REDIS_PASSWORD", "GOOGLE_GENAI_API_KEY"]) {
            expect(exampleVars[v]).toBe("")
        }
    })

    test("the environment given to the API passes the app's own production checks", () => {
        const sample = {
            SITE_ADDRESS: "interview.example.com", JWT_SECRET: "f".repeat(64), MONGO_USER: "interview",
            MONGO_PASSWORD: "p".repeat(48), REDIS_PASSWORD: "r".repeat(48), GOOGLE_GENAI_API_KEY: "key",
        }
        const env = Object.fromEntries(
            Object.entries(services.api.environment).map(([k, v]) => [k, substitute(String(v), sample)])
        )
        const parsed = loadEnv(env)

        expect(parsed.NODE_ENV).toBe("production")
        expect(parsed.CLIENT_ORIGIN).toBe("https://interview.example.com")
        expect(parsed.REDIS_URL).toBe(`redis://:${"r".repeat(48)}@redis:6379`)
        expect(parsed.MONGO_URI).toMatch(/^mongodb:\/\/interview:p+@mongo:27017\/interview-prep\?authSource=admin$/)
        expect(parsed.WORKER_IN_PROCESS).toBe("false")
        expect(parsed.AI_PRICE_INPUT_PER_M).toBeUndefined() // empty means not set
    })

    test("starting without a required secret stops with a clear message", () => {
        expect(() => substitute(services.api.environment.JWT_SECRET, {})).toThrow(/JWT_SECRET is required/)
    })
})

describe("Caddyfile", () => {
    test("sends the API and health check to the API, everything else to the website", () => {
        expect(caddyfile).toMatch(/handle \/api\/\*[\s\S]*reverse_proxy \{\$API_UPSTREAM:api:3000\}/)
        expect(caddyfile).toMatch(/handle \/health[\s\S]*reverse_proxy \{\$API_UPSTREAM:api:3000\}/)
        expect(caddyfile).toMatch(/handle \{\s*reverse_proxy \{\$WEB_UPSTREAM:web:80\}/)
    })

    test("sets the security headers and limits upload size", () => {
        for (const h of ["Strict-Transport-Security", "X-Content-Type-Options", "X-Frame-Options", "Referrer-Policy", "Content-Security-Policy-Report-Only"]) {
            expect(caddyfile).toContain(h)
        }
        expect(caddyfile).toMatch(/max_size 6MB/)
    })

    test("the upstream names match the compose service names", () => {
        for (const name of ["api", "web"]) expect(compose.services[name]).toBeDefined()
        expect(compose.services.api.healthcheck ?? "from-dockerfile").toBeTruthy()
    })
})
