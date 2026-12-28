const { withRetry } = require("../utils/retry")
const { isRetryableAIError } = require("./aiErrors")
const { emptyUsage, addUsage } = require("../utils/usage")
const { getEnv } = require("../config/env")

/*
 * The one place that turns "ask the AI for a report" into "ask, retry when it makes sense, and
 * add up every token spent". The background worker and the evaluation script both use it, so
 * the evaluation measures exactly what production does.
 *
 * Resolves to { data, model, usage, attempts }. On failure the thrown error carries
 * `attempts` and `usage` (tokens spent on all failed tries).
 */
async function generateReportWithRetry(ai, input, { onRetry, retryOptions = {} } = {}) {
    const env = getEnv()
    let usage = emptyUsage()
    try {
        const { value, attempts } = await withRetry(
            async () => {
                try {
                    const result = await ai.generateInterviewReport(input)
                    usage = addUsage(usage, result.usage)
                    return result
                } catch (err) {
                    usage = addUsage(usage, err?.usage)
                    throw err
                }
            },
            {
                attempts: env.AI_MAX_ATTEMPTS,
                baseMs: env.AI_RETRY_BASE_MS,
                isRetryable: isRetryableAIError,
                onRetry,
                ...retryOptions,
            }
        )
        return { data: value.data, model: value.model, usage, attempts }
    } catch (err) {
        err.usage = usage
        throw err
    }
}

module.exports = { generateReportWithRetry }
