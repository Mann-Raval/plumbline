const mongoose = require("mongoose")
const { addUsage, estimateCostUsd, emptyUsage } = require("../../src/utils/usage")
const { mean, median, percentile, stddev, rate } = require("../../src/utils/stats")
const { readUsage } = require("../../src/services/ai.service")
const { generateReportWithRetry } = require("../../src/services/generateReportWithRetry")
const { summarizeReports } = require("../../src/services/stats.service")
const { createFakeReportModel } = require("../helpers/fakeModels")
const { resetEnvCache } = require("../../src/config/env")
const { processReport } = require("../../src/queue/reportProcessor")
const { loadPairs, BANDS } = require("../../eval/fixtures")
const { summarizeRuns, renderMarkdown } = require("../../eval/lib/metrics")
const { createMockAi } = require("../../eval/lib/mockAi")
const { runEval } = require("../../eval/run")
const { MIN_RESUME_CHARS } = require("../../src/validators/interview.validator")

describe("token usage", () => {
    test("readUsage counts thinking tokens as output (they are billed that way)", () => {
        const response = { usageMetadata: { promptTokenCount: 1000, candidatesTokenCount: 400, thoughtsTokenCount: 100, totalTokenCount: 1500 } }
        expect(readUsage(response)).toEqual({ inputTokens: 1000, outputTokens: 500, totalTokens: 1500 })
    })

    test("readUsage copes with a response that has no usage information", () => {
        expect(readUsage({})).toEqual(emptyUsage())
        expect(readUsage(undefined)).toEqual(emptyUsage())
    })

    test("addUsage adds, and treats missing values as zero", () => {
        const total = addUsage({ inputTokens: 10, outputTokens: 5, totalTokens: 15 }, { inputTokens: 1, outputTokens: 2, totalTokens: 3 })
        expect(total).toEqual({ inputTokens: 11, outputTokens: 7, totalTokens: 18 })
        expect(addUsage(total, undefined)).toEqual(total)
    })

    test("cost comes from the configured prices per million tokens", () => {
        const usage = { inputTokens: 2_000_000, outputTokens: 500_000 }
        expect(estimateCostUsd(usage, { inputPerM: 0.1, outputPerM: 0.4 })).toBeCloseTo(0.4)
    })

    test("without prices no cost is invented", () => {
        expect(estimateCostUsd({ inputTokens: 1000, outputTokens: 1000 }, {})).toBeUndefined()
        expect(estimateCostUsd({ inputTokens: 1000, outputTokens: 1000 }, { inputPerM: 1 })).toBeUndefined()
    })
})

describe("generateReportWithRetry", () => {
    const input = { resume: "r", selfDescription: "s", jobDescription: "j" }
    const fast = { retryOptions: { baseMs: 1 } }
    const usage = (i, o) => ({ inputTokens: i, outputTokens: o, totalTokens: i + o })

    test("adds up the tokens of failed tries and the successful one", async () => {
        const ai = {
            generateInterviewReport: jest.fn()
                .mockRejectedValueOnce(Object.assign(new SyntaxError("bad json"), { usage: usage(100, 50) }))
                .mockResolvedValue({ data: { matchScore: 70 }, model: "m", usage: usage(100, 400) }),
        }
        const result = await generateReportWithRetry(ai, input, fast)
        expect(result.attempts).toBe(2)
        expect(result.usage).toEqual(usage(200, 450))
    })

    test("when it finally fails, the error carries attempts and the tokens spent", async () => {
        const ai = { generateInterviewReport: jest.fn().mockRejectedValue(Object.assign(new Error("x"), { status: 503, usage: usage(100, 0) })) }
        await expect(generateReportWithRetry(ai, input, fast)).rejects.toMatchObject({ attempts: 3, usage: usage(300, 0) })
    })

    test("works when the AI reports no usage at all", async () => {
        const ai = { generateInterviewReport: jest.fn().mockResolvedValue({ data: { matchScore: 1 }, model: "m" }) }
        expect((await generateReportWithRetry(ai, input, fast)).usage).toEqual(emptyUsage())
    })
})

describe("processReport saves tokens and cost", () => {
    const seed = (Model) => Model.create({ user: new mongoose.Types.ObjectId(), resume: "r", selfDescription: "s", jobDescription: "j", status: "queued" })
    afterEach(() => {
        delete process.env.AI_PRICE_INPUT_PER_M
        delete process.env.AI_PRICE_OUTPUT_PER_M
        resetEnvCache()
    })

    test("completed report: tokens and cost are stored", async () => {
        process.env.AI_PRICE_INPUT_PER_M = "0.10"
        process.env.AI_PRICE_OUTPUT_PER_M = "0.40"
        resetEnvCache()
        const Model = createFakeReportModel()
        const ai = { generateInterviewReport: jest.fn().mockResolvedValue({ data: { matchScore: 50, title: "t" }, model: "m", usage: { inputTokens: 1000, outputTokens: 2000, totalTokens: 3000 } }) }
        const { _id } = await seed(Model)

        await processReport(_id, { Model, ai })

        const saved = Model.__docs()[0]
        expect(saved.usage).toEqual({ inputTokens: 1000, outputTokens: 2000, totalTokens: 3000 })
        expect(saved.costUsd).toBeCloseTo((1000 * 0.1 + 2000 * 0.4) / 1e6)
    })

    test("failed report still records the tokens it used", async () => {
        const Model = createFakeReportModel()
        const ai = { generateInterviewReport: jest.fn().mockRejectedValue(Object.assign(new SyntaxError("bad"), { usage: { inputTokens: 500, outputTokens: 100, totalTokens: 600 } })) }
        const { _id } = await seed(Model)

        await processReport(_id, { Model, ai, retryOptions: { baseMs: 1 } })

        const saved = Model.__docs()[0]
        expect(saved.status).toBe("failed")
        expect(saved.usage).toEqual({ inputTokens: 1500, outputTokens: 300, totalTokens: 1800 }) // three tries
    })

    test("no price settings means no cost field", async () => {
        const Model = createFakeReportModel()
        const ai = { generateInterviewReport: jest.fn().mockResolvedValue({ data: { matchScore: 50, title: "t" }, model: "m", usage: { inputTokens: 1, outputTokens: 1, totalTokens: 2 } }) }
        const { _id } = await seed(Model)
        await processReport(_id, { Model, ai })
        expect(Model.__docs()[0]).not.toHaveProperty("costUsd")
    })
})

describe("statistics helpers", () => {
    test("percentile uses the nearest-rank method", () => {
        const v = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10]
        expect(percentile(v, 50)).toBe(5)
        expect(percentile(v, 95)).toBe(10)
        expect(percentile(v, 100)).toBe(10)
        expect(percentile([7], 95)).toBe(7)
        expect(percentile([], 50)).toBeNull()
    })

    test("median, mean, rate", () => {
        expect(median([3, 1, 2])).toBe(2)
        expect(mean([2, 4])).toBe(3)
        expect(mean([])).toBeNull()
        expect(rate(1, 4)).toBe(0.25)
        expect(rate(0, 0)).toBeNull()
    })

    test("standard deviation is the sample version and needs two values", () => {
        expect(stddev([70, 74])).toBeCloseTo(2.828, 3)
        expect(stddev([5, 5, 5])).toBe(0)
        expect(stddev([5])).toBeNull()
    })

    test("ignores missing numbers", () => {
        expect(mean([2, undefined, null, 4])).toBe(3)
    })
})

describe("summarizeReports", () => {
    const done = (over = {}) => ({ status: "completed", attempts: 1, durationMs: 10000, usage: { inputTokens: 1000, outputTokens: 2000, totalTokens: 3000 }, costUsd: 0.001, ...over })

    test("success rate, first-try rate and latency", () => {
        const s = summarizeReports([
            done({ durationMs: 8000 }), done({ durationMs: 12000 }), done({ attempts: 2, durationMs: 30000 }),
            { status: "failed", error: { code: "AI_BUSY" }, usage: { inputTokens: 500, outputTokens: 0, totalTokens: 500 } },
            { status: "queued" },
        ])
        expect(s).toMatchObject({ total: 5, completed: 3, failed: 1, inProgress: 1 })
        expect(s.successRate).toBeCloseTo(0.75)
        expect(s.firstTrySuccessRate).toBeCloseTo(2 / 3)
        expect(s.latencyMs).toEqual({ p50: 12000, p95: 30000, max: 30000 })
        expect(s.failureCodes).toEqual({ AI_BUSY: 1 })
    })

    test("tokens include failed reports, and cost is null when no prices were set", () => {
        const s = summarizeReports([done({ costUsd: undefined }), { status: "failed", error: {}, usage: { inputTokens: 1000, outputTokens: 0, totalTokens: 1000 } }])
        expect(s.tokens.total).toBe(4000)
        expect(s.cost.total).toBeNull()
    })

    test("an empty list gives nulls, not NaN", () => {
        const s = summarizeReports([])
        expect(s.successRate).toBeNull()
        expect(s.latencyMs.p50).toBeNull()
    })
})

describe("evaluation fixtures", () => {
    const pairs = loadPairs()

    test("20 pairs: every resume against every job", () => {
        expect(pairs).toHaveLength(20)
        expect(new Set(pairs.map((p) => p.id)).size).toBe(20)
    })

    test("every text is long enough to pass the app's own resume check", () => {
        pairs.forEach((p) => {
            expect(p.input.resume.length).toBeGreaterThanOrEqual(MIN_RESUME_CHARS)
            expect(p.input.jobDescription.length).toBeGreaterThan(200)
        })
    })

    test("there are strong, partial and weak fits to compare", () => {
        const count = (e) => pairs.filter((p) => p.expected === e).length
        expect(count("strong")).toBe(3)
        expect(count("weak")).toBe(9)
        expect(count("partial")).toBe(8)
    })
})

describe("summarizeRuns and renderMarkdown", () => {
    const run = (pairId, expected, score, extra = {}) => ({ pairId, resumeRole: pairId.split("-")[0], jobRole: pairId.split("-")[1], expected, ok: true, attempts: 1, ms: 10000, score, usage: { inputTokens: 1000, outputTokens: 2000, totalTokens: 3000 }, costUsd: 0.002, ...extra })

    test("reliability, stability and sanity numbers", () => {
        const runs = [
            run("a-a", "strong", 80), run("a-a", "strong", 84),
            run("a-b", "weak", 20), run("a-b", "weak", 30),
            run("c-c", "strong", 60), run("c-c", "strong", 60),
            run("c-d", "weak", 45), run("c-d", "weak", 45, { ok: false, code: "AI_BUSY", attempts: 3, score: undefined }),
        ]
        const s = summarizeRuns(runs)

        expect(s.runs).toBe(8)
        expect(s.reliability.successRate).toBeCloseTo(7 / 8)
        expect(s.reliability.failureCodes).toEqual({ AI_BUSY: 1 })
        expect(s.stability.worstSd).toBeCloseTo(7.07, 1) // 20 and 30
        expect(s.sanity.strongPassed).toBe(1) // a-a averages 82, c-c averages 60 (below 65)
        expect(s.sanity.strongTotal).toBe(2)
        expect(s.sanity.weakPassed).toBe(1) // a-b averages 25 (ok), c-d is 45 (above 40)
        expect(s.sanity.weakTotal).toBe(2)
        expect(BANDS).toEqual({ strongMin: 65, weakMax: 40 })
    })

    test("ranking compares a resume's strong job with its weak jobs", () => {
        const runs = [run("x-p", "strong", 90), run("x-q", "weak", 30), run("x-r", "weak", 95)]
        const s = summarizeRuns(runs)
        expect(s.sanity).toMatchObject({ rankingCorrect: 1, rankingTotal: 2 })
    })

    test("the markdown report states its caveats and flags fake data", () => {
        const s = summarizeRuns([run("a-a", "strong", 80), run("a-a", "strong", 82)])
        const meta = { model: "m", date: "2026-01-01", repeats: 2, concurrency: 1, maxAttempts: 3 }
        expect(renderMarkdown(s, meta)).toMatch(/my own judgement/)
        expect(renderMarkdown(s, meta)).toMatch(/\| Cost per report \| \$0\.00200 \|/)
        expect(renderMarkdown(s, { ...meta, mock: true })).toMatch(/MOCK RUN - not real model results/)
    })
})

describe("runEval with the fake AI", () => {
    test("runs every pair the requested number of times and summarises", async () => {
        const { runs, summary } = await runEval({
            ai: createMockAi({ failureRate: 0, badOutputRate: 0, minMs: 1, maxMs: 2 }),
            repeats: 2, concurrency: 3, pairsLimit: 6, retryOptions: { baseMs: 1 },
        })
        expect(runs).toHaveLength(12)
        expect(summary.pairs).toBe(6)
        expect(summary.reliability.successRate).toBe(1)
        expect(summary.tokens.avgOutput).toBeGreaterThan(1000)
    })

    test("failures that cannot be fixed by retrying are counted, not thrown", async () => {
        const ai = { generateInterviewReport: jest.fn().mockRejectedValue({ status: 401 }) }
        const { summary } = await runEval({ ai, repeats: 1, concurrency: 2, pairsLimit: 4, retryOptions: { baseMs: 1 } })
        expect(summary.reliability.successRate).toBe(0)
        expect(summary.reliability.failureCodes).toEqual({ AI_CONFIG: 4 })
    })

    test("onProgress is called once per run", async () => {
        const onProgress = jest.fn()
        await runEval({ ai: createMockAi({ failureRate: 0, badOutputRate: 0, minMs: 1, maxMs: 2 }), repeats: 1, pairsLimit: 3, onProgress })
        expect(onProgress).toHaveBeenCalledTimes(3)
    })
})
