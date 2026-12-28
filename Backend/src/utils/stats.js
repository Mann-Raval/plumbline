const nums = (list) => list.filter((n) => typeof n === "number" && Number.isFinite(n))

const mean = (list) => {
    const v = nums(list)
    return v.length ? v.reduce((a, b) => a + b, 0) / v.length : null
}

/** Nearest-rank percentile, p between 0 and 100. */
function percentile(list, p) {
    const v = nums(list).sort((a, b) => a - b)
    if (!v.length) return null
    const rank = Math.max(1, Math.ceil((p / 100) * v.length))
    return v[rank - 1]
}

const median = (list) => percentile(list, 50)

/** Sample standard deviation (n - 1). Null for fewer than 2 values. */
function stddev(list) {
    const v = nums(list)
    if (v.length < 2) return null
    const m = mean(v)
    return Math.sqrt(v.reduce((s, x) => s + (x - m) ** 2, 0) / (v.length - 1))
}

const rate = (part, whole) => (whole ? part / whole : null)

module.exports = { mean, median, percentile, stddev, rate }
