require("dotenv").config({ quiet: true })

/*
 * What has the app actually been doing? Summarises the reports saved in MongoDB.
 *   npm run stats                 last 30 days
 *   npm run stats -- --days 7
 *   npm run stats -- --json
 */
const mongoose = require("mongoose")
const { getEnv } = require("../src/config/env")
const interviewReportModel = require("../src/models/interviewReport.model")
const { summarizeReports } = require("../src/services/stats.service")

const arg = (name, fallback) => {
    const i = process.argv.indexOf(`--${name}`)
    return i === -1 ? fallback : process.argv[i + 1]
}

const pct = (v) => (v == null ? "n/a" : `${(v * 100).toFixed(1)}%`)
const sec = (ms) => (ms == null ? "n/a" : `${(ms / 1000).toFixed(1)}s`)
const num = (v, d = 0) => (v == null ? "n/a" : v.toLocaleString("en-US", { maximumFractionDigits: d }))

async function main() {
    const env = getEnv()
    const days = Number(arg("days", 30))
    await mongoose.connect(env.MONGO_URI, { serverSelectionTimeoutMS: 10000 })
    const since = new Date(Date.now() - days * 24 * 3600 * 1000)
    const reports = await interviewReportModel
        .find({ createdAt: { $gte: since } })
        .select("status attempts durationMs usage costUsd error")
        .lean()
    await mongoose.disconnect()

    const s = summarizeReports(reports)
    if (process.argv.includes("--json")) return console.log(JSON.stringify(s, null, 2))

    console.log(`\nReports in the last ${days} days: ${s.total} (${s.completed} completed, ${s.failed} failed, ${s.inProgress} in progress)\n`)
    console.table({
        "Success rate": pct(s.successRate),
        "Succeeded on the first try": pct(s.firstTrySuccessRate),
        "Average attempts": num(s.avgAttempts, 2),
        "Time to finish (median)": sec(s.latencyMs.p50),
        "Time to finish (95th percentile)": sec(s.latencyMs.p95),
        "Time to finish (slowest)": sec(s.latencyMs.max),
        "Tokens per report (in / out)": `${num(s.tokens.avgInputPerReport)} / ${num(s.tokens.avgOutputPerReport)}`,
        "Cost per report (USD)": s.cost.avgPerReport == null ? "set AI_PRICE_INPUT_PER_M / AI_PRICE_OUTPUT_PER_M" : s.cost.avgPerReport.toFixed(5),
    })
    if (Object.keys(s.failureCodes).length) console.log("Failures by reason:", s.failureCodes)
}

main().catch((err) => {
    console.error(err.message)
    process.exit(1)
})
