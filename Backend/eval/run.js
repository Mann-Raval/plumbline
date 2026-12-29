/*
 * Measures how the report generator behaves on a fixed set of sample resumes and jobs.
 *
 *   npm run eval                       real model (needs GOOGLE_GENAI_API_KEY)
 *   npm run eval -- --repeats 5        more repeats = steadier numbers
 *   npm run eval -- --concurrency 1    slower, kinder to free-tier rate limits
 *   npm run eval -- --pairs 6          only the first 6 pairs (quick check)
 *   npm run eval:mock                  fake AI, to test this script without an API key
 *
 * It calls the same code the background worker uses (retries, token counting), but needs no
 * database. Results are written to eval/results/.
 */
require("dotenv").config({ quiet: true, path: require("path").join(__dirname, "..", ".env") })

const fs = require("fs")
const path = require("path")

// the evaluation does not use the database or logins, but the shared config expects these
// This script never serves traffic, so it always runs in "test" mode: quiet logs, and none of the
// production-only safety checks (which would reject these placeholder values).
process.env.NODE_ENV = "test"
process.env.MONGO_URI ||= "mongodb://unused"
process.env.JWT_SECRET ||= "evaluation-only-secret-0123456789-abcdef"

const { loadPairs } = require("./fixtures")
const { summarizeRuns, renderMarkdown } = require("./lib/metrics")
const { generateReportWithRetry } = require("../src/services/generateReportWithRetry")
const { classifyAIError } = require("../src/services/aiErrors")
const { estimateCostUsd } = require("../src/utils/usage")

async function runOne(ai, pair, repeat, { retryOptions, prices }) {
    const started = Date.now()
    try {
        const result = await generateReportWithRetry(ai, pair.input, { retryOptions })
        return {
            pairId: pair.id, resumeRole: pair.resumeRole, jobRole: pair.jobRole, expected: pair.expected, repeat,
            ok: true, attempts: result.attempts, ms: Date.now() - started,
            score: result.data.matchScore, usage: result.usage, costUsd: estimateCostUsd(result.usage, prices),
        }
    } catch (err) {
        return {
            pairId: pair.id, resumeRole: pair.resumeRole, jobRole: pair.jobRole, expected: pair.expected, repeat,
            ok: false, code: classifyAIError(err).code, attempts: err.attempts ?? 1, ms: Date.now() - started,
            usage: err.usage, costUsd: estimateCostUsd(err.usage, prices),
        }
    }
}

async function runEval({ ai, repeats = 3, concurrency = 2, pairsLimit, retryOptions, prices = {}, onProgress } = {}) {
    const pairs = loadPairs().slice(0, pairsLimit || undefined)
    const jobs = pairs.flatMap((pair) => Array.from({ length: repeats }, (_, i) => ({ pair, repeat: i + 1 })))
    const runs = []
    let next = 0

    async function worker() {
        while (next < jobs.length) {
            const { pair, repeat } = jobs[next++]
            const run = await runOne(ai, pair, repeat, { retryOptions, prices })
            runs.push(run)
            onProgress?.(runs.length, jobs.length, run)
        }
    }
    await Promise.all(Array.from({ length: Math.max(1, concurrency) }, worker))

    return { runs, summary: summarizeRuns(runs) }
}

const arg = (name, fallback) => {
    const i = process.argv.indexOf(`--${name}`)
    return i === -1 ? fallback : process.argv[i + 1]
}

async function main() {
    const mock = process.argv.includes("--mock")
    const repeats = Number(arg("repeats", 3))
    const concurrency = Number(arg("concurrency", 2))
    const pairsLimit = Number(arg("pairs", 0)) || undefined

    if (mock) process.env.GOOGLE_GENAI_API_KEY ||= "mock"
    if (!process.env.GOOGLE_GENAI_API_KEY) {
        console.error("GOOGLE_GENAI_API_KEY is not set. Put it in Backend/.env, or try the fake AI with: npm run eval:mock")
        process.exit(1)
    }

    const { getEnv } = require("../src/config/env")
    const env = getEnv()
    const ai = mock ? require("./lib/mockAi").createMockAi() : require("../src/services/ai.service")
    const model = mock ? "mock-model" : env.GEMINI_MODEL
    const prices = { inputPerM: env.AI_PRICE_INPUT_PER_M, outputPerM: env.AI_PRICE_OUTPUT_PER_M }
    const total = (pairsLimit || loadPairs().length) * repeats

    console.error(`${mock ? "MOCK RUN. " : ""}Model: ${model}. ${total} runs, ${concurrency} at a time. This can take a few minutes...`)
    const { runs, summary } = await runEval({
        ai, repeats, concurrency, pairsLimit, prices,
        retryOptions: mock ? { baseMs: 5 } : undefined,
        onProgress: (done, all, run) =>
            process.stderr.write(`\r  ${done}/${all} done (last: ${run.ok ? `score ${run.score}` : run.code}, ${(run.ms / 1000).toFixed(1)}s)   `),
    })
    process.stderr.write("\n\n")

    const meta = { model, mock, repeats, concurrency, maxAttempts: env.AI_MAX_ATTEMPTS, date: new Date().toISOString().slice(0, 10) }
    const markdown = renderMarkdown(summary, meta)

    const dir = path.join(__dirname, "results")
    fs.mkdirSync(dir, { recursive: true })
    const stamp = new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19)
    const base = `${stamp}-${model.replace(/[^\w.-]/g, "_")}`
    fs.writeFileSync(path.join(dir, `${base}.json`), JSON.stringify({ meta, summary, runs }, null, 2))
    fs.writeFileSync(path.join(dir, mock ? "latest-mock.md" : "latest.md"), markdown)

    console.log(markdown)
    console.error(`Saved to eval/results/${mock ? "latest-mock.md" : "latest.md"} and ${base}.json`)
}

if (require.main === module) {
    main().catch((err) => {
        console.error(err.message)
        process.exit(1)
    })
}

module.exports = { runEval }
