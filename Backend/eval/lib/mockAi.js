/*
 * A fake AI for testing the evaluation script itself (npm run eval:mock).
 * Scores come from keyword overlap plus a little random noise, with some slow calls and failures,
 * so every part of the report can be exercised without an API key or any cost.
 * NEVER use its numbers as real results.
 */
const KEYWORDS = [
    "node", "express", "mongodb", "postgresql", "rest", "jwt", "redis", "docker", "git",
    "react", "typescript", "tailwind", "figma", "accessibility", "jest", "redux",
    "python", "pandas", "numpy", "scikit-learn", "pytorch", "tensorflow", "statistics", "kaggle", "nlp",
    "kubernetes", "terraform", "aws", "ci", "linux", "monitoring", "github actions",
]

function mulberry32(seed) {
    let a = seed >>> 0
    return () => {
        a += 0x6d2b79f5
        let t = a
        t = Math.imul(t ^ (t >>> 15), t | 1)
        t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296
    }
}

const hashString = (s) => [...s].reduce((h, c) => (Math.imul(h, 31) + c.charCodeAt(0)) | 0, 7)

function createMockAi({ seed = 1, failureRate = 0.08, badOutputRate = 0.03, minMs = 15, maxMs = 60 } = {}) {
    let calls = 0
    return {
        async generateInterviewReport({ resume, jobDescription }) {
            const rand = mulberry32(seed + hashString(resume + jobDescription) + calls++ * 7919)
            await new Promise((r) => setTimeout(r, minMs + rand() * (maxMs - minMs)))

            const roll = rand()
            const inputTokens = Math.ceil((resume.length + jobDescription.length) / 4) + 300
            if (roll < failureRate) throw Object.assign(new Error("mock overload"), { status: 503, usage: { inputTokens, outputTokens: 0, totalTokens: inputTokens } })
            if (roll < failureRate + badOutputRate) throw Object.assign(new SyntaxError("mock bad json"), { usage: { inputTokens, outputTokens: 700, totalTokens: inputTokens + 700 } })

            const text = (s) => s.toLowerCase()
            const wanted = KEYWORDS.filter((k) => text(jobDescription).includes(k))
            const covered = wanted.filter((k) => text(resume).includes(k))
            const overlap = wanted.length ? covered.length / wanted.length : 0
            const matchScore = Math.max(0, Math.min(100, Math.round(12 + 82 * overlap + (rand() - 0.5) * 12)))
            const outputTokens = 1500 + Math.round(rand() * 400)

            return {
                data: { matchScore, title: "Mock report", technicalQuestions: [], behavioralQuestions: [], skillGaps: [], preparationPlan: [] },
                model: "mock-model",
                usage: { inputTokens, outputTokens, totalTokens: inputTokens + outputTokens },
            }
        },
    }
}

module.exports = { createMockAi }
