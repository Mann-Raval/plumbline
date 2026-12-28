const { mean, median, percentile, stddev, rate } = require("../../src/utils/stats")
const { BANDS } = require("../fixtures")

/*
 * Turns the raw runs of an evaluation into the numbers worth reporting.
 * A run looks like: { pairId, resumeRole, jobRole, expected, ok, code, attempts, ms, score, usage, costUsd }
 */
function summarizeRuns(runs) {
    const ok = runs.filter((r) => r.ok)

    // --- reliability ---
    const failureCodes = {}
    runs.filter((r) => !r.ok).forEach((r) => {
        failureCodes[r.code] = (failureCodes[r.code] || 0) + 1
    })

    // --- score stability: the same input, run several times ---
    const byPair = new Map()
    runs.forEach((r) => {
        if (!byPair.has(r.pairId)) byPair.set(r.pairId, [])
        byPair.get(r.pairId).push(r)
    })
    const perPair = [...byPair.entries()].map(([pairId, list]) => {
        const scores = list.filter((r) => r.ok).map((r) => r.score)
        const first = list[0]
        return {
            pairId,
            resumeRole: first.resumeRole,
            jobRole: first.jobRole,
            expected: first.expected,
            runs: list.length,
            scored: scores.length,
            mean: mean(scores),
            sd: stddev(scores),
            min: scores.length ? Math.min(...scores) : null,
            max: scores.length ? Math.max(...scores) : null,
        }
    })
    const sds = perPair.map((p) => p.sd).filter((v) => v != null)

    // --- does the score make sense? ---
    const strong = perPair.filter((p) => p.expected === "strong" && p.mean != null)
    const weak = perPair.filter((p) => p.expected === "weak" && p.mean != null)

    // for each resume: does its strong job score higher than its weak jobs?
    let rankedCorrect = 0
    let rankedTotal = 0
    for (const resumeRole of new Set(perPair.map((p) => p.resumeRole))) {
        const mine = perPair.filter((p) => p.resumeRole === resumeRole && p.mean != null)
        for (const s of mine.filter((p) => p.expected === "strong")) {
            for (const w of mine.filter((p) => p.expected === "weak")) {
                rankedTotal++
                if (s.mean > w.mean) rankedCorrect++
            }
        }
    }

    const costs = runs.map((r) => r.costUsd).filter((c) => typeof c === "number")
    const sumTokens = (key) => runs.reduce((s, r) => s + (r.usage?.[key] || 0), 0)

    return {
        runs: runs.length,
        pairs: perPair.length,
        reliability: {
            successRate: rate(ok.length, runs.length),
            firstTryRate: rate(ok.filter((r) => r.attempts === 1).length, runs.length),
            avgAttempts: mean(runs.map((r) => r.attempts)),
            failureCodes,
        },
        latencyMs: {
            p50: median(ok.map((r) => r.ms)),
            p95: percentile(ok.map((r) => r.ms), 95),
            max: percentile(ok.map((r) => r.ms), 100),
        },
        tokens: {
            avgInput: runs.length ? sumTokens("inputTokens") / runs.length : null,
            avgOutput: runs.length ? sumTokens("outputTokens") / runs.length : null,
        },
        costPerReportUsd: costs.length ? mean(costs) : null,
        stability: {
            pairsMeasured: sds.length,
            meanSd: mean(sds),
            medianSd: median(sds),
            worstSd: sds.length ? Math.max(...sds) : null,
        },
        sanity: {
            strongPassed: strong.filter((p) => p.mean >= BANDS.strongMin).length,
            strongTotal: strong.length,
            weakPassed: weak.filter((p) => p.mean <= BANDS.weakMax).length,
            weakTotal: weak.length,
            rankingCorrect: rankedCorrect,
            rankingTotal: rankedTotal,
        },
        perPair,
    }
}

const pct = (v) => (v == null ? "n/a" : `${(v * 100).toFixed(1)}%`)
const sec = (ms) => (ms == null ? "n/a" : `${(ms / 1000).toFixed(1)} s`)
const n0 = (v) => (v == null ? "n/a" : Math.round(v).toLocaleString("en-US"))
const n1 = (v) => (v == null ? "n/a" : v.toFixed(1))

function renderMarkdown(summary, meta) {
    const r = summary.reliability
    const s = summary.sanity
    const lines = []
    lines.push(`# Evaluation results${meta.mock ? " (MOCK RUN - not real model results)" : ""}`)
    lines.push("")
    lines.push(`- Model: \`${meta.model}\``)
    lines.push(`- Date: ${meta.date}`)
    lines.push(`- ${summary.pairs} resume/job pairs x ${meta.repeats} repeats = ${summary.runs} runs, up to ${meta.maxAttempts} attempts each, ${meta.concurrency} at a time`)
    lines.push("")
    lines.push("| Measure | Result |")
    lines.push("|---|---|")
    lines.push(`| Runs that produced a valid report (after retries) | ${pct(r.successRate)} |`)
    lines.push(`| Runs that worked on the first try | ${pct(r.firstTryRate)} |`)
    lines.push(`| Average attempts per run | ${r.avgAttempts == null ? "n/a" : r.avgAttempts.toFixed(2)} |`)
    lines.push(`| Time per report: median / 95th percentile / slowest | ${sec(summary.latencyMs.p50)} / ${sec(summary.latencyMs.p95)} / ${sec(summary.latencyMs.max)} |`)
    lines.push(`| Tokens per report (input / output) | ${n0(summary.tokens.avgInput)} / ${n0(summary.tokens.avgOutput)} |`)
    lines.push(`| Cost per report | ${summary.costPerReportUsd == null ? "not set (needs AI_PRICE_INPUT_PER_M and AI_PRICE_OUTPUT_PER_M)" : `$${summary.costPerReportUsd.toFixed(5)}`} |`)
    lines.push(`| Score change when the same input is run again (std. deviation, points): average / median / worst | ${n1(summary.stability.meanSd)} / ${n1(summary.stability.medianSd)} / ${n1(summary.stability.worstSd)} |`)
    lines.push(`| "Strong fit" pairs scoring at least ${BANDS.strongMin} | ${s.strongPassed} of ${s.strongTotal} |`)
    lines.push(`| "Weak fit" pairs scoring at most ${BANDS.weakMax} | ${s.weakPassed} of ${s.weakTotal} |`)
    lines.push(`| A strong-fit job scores higher than a weak-fit job for the same resume | ${s.rankingCorrect} of ${s.rankingTotal} comparisons |`)
    if (Object.keys(r.failureCodes).length) {
        lines.push(`| Failures by reason | ${Object.entries(r.failureCodes).map(([k, v]) => `${k}: ${v}`).join(", ")} |`)
    }
    lines.push("")
    lines.push("## Score for every pair")
    lines.push("")
    lines.push("| Resume | Job | Expected fit | Mean score | Std. dev. | Min - max |")
    lines.push("|---|---|---|---|---|---|")
    for (const p of summary.perPair) {
        lines.push(`| ${p.resumeRole} | ${p.jobRole} | ${p.expected} | ${n1(p.mean)} | ${n1(p.sd)} | ${p.min ?? "n/a"} - ${p.max ?? "n/a"} |`)
    }
    lines.push("")
    lines.push("## How to read this")
    lines.push("")
    lines.push("- The 5 resumes and 4 job descriptions are made-up samples in `Backend/eval/fixtures`. Which pairs should be a strong or weak fit is my own judgement, so the \"sanity\" rows are a rough check, not a proof of accuracy.")
    lines.push(`- Small sample: ${summary.pairs} pairs. Treat the numbers as indications, and rerun with more repeats for steadier figures.`)
    lines.push("- Time and cost are measured per report, including every retry. Failed attempts are paid for too, so they are counted.")
    lines.push("")
    return lines.join("\n")
}

module.exports = { summarizeRuns, renderMarkdown }
