const { mean, percentile, rate } = require("../utils/stats")

/*
 * Turns a list of saved reports (plain objects) into the numbers you would watch in production.
 * Kept free of database code so it is easy to test.
 */
function summarizeReports(reports) {
    const by = (status) => reports.filter((r) => r.status === status)
    const completed = by("completed")
    const failed = by("failed")
    const finished = completed.length + failed.length

    const failureCodes = {}
    failed.forEach((r) => {
        const code = r.error?.code || "UNKNOWN"
        failureCodes[code] = (failureCodes[code] || 0) + 1
    })

    const all = [...completed, ...failed]
    const sum = (key) => all.reduce((s, r) => s + (r.usage?.[key] || 0), 0)
    const costs = all.map((r) => r.costUsd)

    return {
        total: reports.length,
        completed: completed.length,
        failed: failed.length,
        inProgress: by("queued").length + by("processing").length,
        successRate: rate(completed.length, finished),
        firstTrySuccessRate: rate(completed.filter((r) => r.attempts === 1).length, completed.length),
        avgAttempts: mean(completed.map((r) => r.attempts)),
        latencyMs: {
            p50: percentile(completed.map((r) => r.durationMs), 50),
            p95: percentile(completed.map((r) => r.durationMs), 95),
            max: percentile(completed.map((r) => r.durationMs), 100),
        },
        tokens: {
            avgInputPerReport: all.length ? sum("inputTokens") / all.length : null,
            avgOutputPerReport: all.length ? sum("outputTokens") / all.length : null,
            total: sum("totalTokens"),
        },
        cost: {
            total: costs.some((c) => typeof c === "number") ? costs.reduce((s, c) => s + (c || 0), 0) : null,
            avgPerReport: mean(costs),
        },
        failureCodes,
    }
}

module.exports = { summarizeReports }
