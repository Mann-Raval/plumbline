const emptyUsage = () => ({ inputTokens: 0, outputTokens: 0, totalTokens: 0 })

/** Adds token counts. Missing values (for example an error without usage) count as zero. */
function addUsage(a = emptyUsage(), b = {}) {
    return {
        inputTokens: (a.inputTokens || 0) + (b?.inputTokens || 0),
        outputTokens: (a.outputTokens || 0) + (b?.outputTokens || 0),
        totalTokens: (a.totalTokens || 0) + (b?.totalTokens || 0),
    }
}

/*
 * Cost in USD from token counts and prices per 1 million tokens.
 * Returns undefined when prices are not configured, so nothing is made up.
 */
function estimateCostUsd(usage, { inputPerM, outputPerM } = {}) {
    if (inputPerM == null || outputPerM == null) return undefined
    return ((usage?.inputTokens || 0) * inputPerM + (usage?.outputTokens || 0) * outputPerM) / 1_000_000
}

module.exports = { emptyUsage, addUsage, estimateCostUsd }
