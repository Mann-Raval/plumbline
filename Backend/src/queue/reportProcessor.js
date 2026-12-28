const interviewReportModel = require("../models/interviewReport.model")
const aiService = require("../services/ai.service")
const { classifyAIError } = require("../services/aiErrors")
const { generateReportWithRetry } = require("../services/generateReportWithRetry")
const { estimateCostUsd } = require("../utils/usage")
const { getEnv } = require("../config/env")
const logger = require("../config/logger")

function costOf(usage) {
    const { AI_PRICE_INPUT_PER_M, AI_PRICE_OUTPUT_PER_M } = getEnv()
    return estimateCostUsd(usage, { inputPerM: AI_PRICE_INPUT_PER_M, outputPerM: AI_PRICE_OUTPUT_PER_M })
}

/*
 * Does the actual work for one queued report. It is the same code whether the job comes
 * from BullMQ (Redis) or from the in-process fallback queue.
 * Result: the report ends as "completed" or "failed". It never throws for AI problems.
 * Tokens (and cost, when prices are set) are saved either way: failed tries are paid for too.
 */
async function processReport(reportId, deps = {}) {
    const Model = deps.Model || interviewReportModel
    const ai = deps.ai || aiService
    const log = logger.child({ reportId: String(reportId) })

    // claim the report; null means it was deleted or somebody else already handled it
    const report = await Model.findOneAndUpdate(
        { _id: reportId, status: { $in: ["queued", "processing"] } },
        { status: "processing", startedAt: new Date() },
        { returnDocument: "after" }
    )
    if (!report) {
        log.info("report no longer needs processing")
        return { skipped: true }
    }

    const startedAt = Date.now()
    try {
        const { data, model, usage, attempts } = await generateReportWithRetry(
            ai,
            { resume: report.resume, selfDescription: report.selfDescription, jobDescription: report.jobDescription },
            {
                retryOptions: deps.retryOptions,
                onRetry: (err, attempt, wait) =>
                    log.warn({ attempt, waitMs: wait, code: classifyAIError(err).code }, "AI call failed, retrying"),
            }
        )

        const costUsd = costOf(usage)
        await Model.updateOne(
            { _id: reportId },
            {
                $set: {
                    ...data,
                    status: "completed",
                    model,
                    usage,
                    ...(costUsd !== undefined && { costUsd }),
                    attempts,
                    durationMs: Date.now() - startedAt,
                    completedAt: new Date(),
                },
                $unset: { error: "" },
            }
        )
        log.info({ attempts, durationMs: Date.now() - startedAt, tokens: usage.totalTokens }, "report completed")
        return { status: "completed", attempts }
    } catch (err) {
        const info = classifyAIError(err)
        log[info.code === "AI_CONFIG" ? "error" : "warn"]({ code: info.code, attempts: err.attempts, err: err.message }, "report failed")
        const costUsd = costOf(err.usage)
        await Model.updateOne(
            { _id: reportId },
            {
                $set: {
                    status: "failed",
                    error: { code: info.code, message: info.message },
                    attempts: err.attempts,
                    usage: err.usage,
                    ...(costUsd !== undefined && { costUsd }),
                    durationMs: Date.now() - startedAt,
                },
            }
        )
        return { status: "failed", code: info.code }
    }
}

module.exports = { processReport }
