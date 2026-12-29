const { spawnSync } = require("child_process")
const path = require("path")

const backendDir = path.join(__dirname, "..", "..")

/*
 * Runs the evaluation script the way CI does: a fresh process with NO .env file and NO settings at all.
 * (An earlier version passed on a laptop that had a .env, and failed in CI.)
 */
describe("npm run eval:mock in a bare environment", () => {
    test("works without any environment variables", () => {
        const result = spawnSync(process.execPath, ["eval/run.js", "--mock", "--repeats", "1", "--pairs", "3"], {
            cwd: backendDir,
            env: { PATH: process.env.PATH }, // nothing else: no JWT_SECRET, no MONGO_URI, no NODE_ENV
            encoding: "utf8",
            timeout: 60000,
        })

        expect(result.stderr).not.toMatch(/Invalid environment configuration/)
        expect(result.status).toBe(0)
        expect(result.stdout).toMatch(/MOCK RUN - not real model results/)
        expect(result.stdout).toMatch(/Score for every pair/)
    })

    test("still works when the shell says NODE_ENV=production", () => {
        const result = spawnSync(process.execPath, ["eval/run.js", "--mock", "--repeats", "1", "--pairs", "2"], {
            cwd: backendDir,
            env: { PATH: process.env.PATH, NODE_ENV: "production" },
            encoding: "utf8",
            timeout: 60000,
        })
        expect(result.status).toBe(0)
    })

    test("without an API key the real run stops with a clear message", () => {
        const result = spawnSync(process.execPath, ["eval/run.js", "--repeats", "1", "--pairs", "1"], {
            cwd: backendDir,
            env: { PATH: process.env.PATH },
            encoding: "utf8",
            timeout: 60000,
        })
        expect(result.status).toBe(1)
        expect(result.stderr).toMatch(/GOOGLE_GENAI_API_KEY is not set/)
    })
})
