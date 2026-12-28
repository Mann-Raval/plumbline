const fs = require("fs")
const path = require("path")

const read = (dir, name) => fs.readFileSync(path.join(__dirname, dir, `${name}.txt`), "utf8").trim()

const RESUMES = ["backend", "frontend", "ml", "fullstack", "nontech"]
const JOBS = ["backend", "frontend", "ml", "devops"]

const SELF_DESCRIPTIONS = {
    backend: "I enjoy building APIs and working with databases, and I am looking for my first backend internship.",
    frontend: "I care about clean, accessible interfaces and I am looking for a frontend internship.",
    ml: "I like turning messy data into models that work, and I am looking for a machine learning internship.",
    fullstack: "I like building complete products from the database to the screen and want to learn from a strong team.",
    nontech: "I am changing careers and have started learning about technology; I am a fast learner who is good with people.",
}

/*
 * How well SHOULD each resume fit each job? This is my own judgement and only used for sanity
 * checks, not as ground truth:  strong = same field, weak = a different field, partial = in between.
 */
const EXPECTED = {
    backend:   { backend: "strong",  frontend: "partial", ml: "partial", devops: "partial" },
    frontend:  { backend: "partial", frontend: "strong",  ml: "weak",    devops: "weak" },
    ml:        { backend: "partial", frontend: "weak",    ml: "strong",  devops: "weak" },
    fullstack: { backend: "partial", frontend: "partial", ml: "weak",    devops: "partial" },
    nontech:   { backend: "weak",    frontend: "weak",    ml: "weak",    devops: "weak" },
}

// A "strong" pair should score at least this, a "weak" pair at most this.
const BANDS = { strongMin: 65, weakMax: 40 }

function loadPairs() {
    const pairs = []
    for (const resumeRole of RESUMES) {
        for (const jobRole of JOBS) {
            pairs.push({
                id: `${resumeRole}-resume / ${jobRole}-job`,
                resumeRole,
                jobRole,
                expected: EXPECTED[resumeRole][jobRole],
                input: {
                    resume: read("resumes", resumeRole),
                    selfDescription: SELF_DESCRIPTIONS[resumeRole],
                    jobDescription: read("jobs", jobRole),
                },
            })
        }
    }
    return pairs
}

module.exports = { loadPairs, BANDS, EXPECTED }
