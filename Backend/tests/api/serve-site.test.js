const fs = require("fs")
const os = require("os")
const path = require("path")

// a tiny fake "built website"
const siteDir = fs.mkdtempSync(path.join(os.tmpdir(), "site-"))
fs.mkdirSync(path.join(siteDir, "assets"))
fs.writeFileSync(path.join(siteDir, "index.html"), '<!doctype html><html><body><div id="root"></div><script type="module" src="/assets/app-abc.js"></script></body></html>')
fs.writeFileSync(path.join(siteDir, "assets", "app-abc.js"), "console.log('app')")
fs.writeFileSync(path.join(siteDir, "theme-init.js"), "document.documentElement.dataset.theme='dark'")

process.env.SERVE_FRONTEND = "true"
process.env.FRONTEND_DIST = siteDir
process.env.PDF_ENABLED = "false"

jest.mock("../../src/models/interviewReport.model", () => require("../helpers/fakeModels").createFakeReportModel())
jest.mock("../../src/models/user.model", () => require("../helpers/fakeModels").createFakeUserModel())
jest.mock("../../src/models/blacklist.model", () => ({ findOne: jest.fn().mockResolvedValue(null), create: jest.fn() }))

const request = require("supertest")
const jwt = require("jsonwebtoken")
const mongoose = require("mongoose")
const { resetEnvCache } = require("../../src/config/env")
const createApp = require("../../src/app")

let app
beforeAll(() => {
    resetEnvCache()
    app = createApp()
})
afterAll(() => {
    fs.rmSync(siteDir, { recursive: true, force: true })
    delete process.env.SERVE_FRONTEND
    delete process.env.FRONTEND_DIST
    delete process.env.PDF_ENABLED
    resetEnvCache()
})

describe("serving the website from the API (free hosting mode)", () => {
    test("the home page is index.html", async () => {
        const res = await request(app).get("/")
        expect(res.status).toBe(200)
        expect(res.headers["content-type"]).toMatch(/html/)
        expect(res.text).toContain('<div id="root">')
        expect(res.headers["cache-control"]).toBe("no-cache")
    })

    test("page addresses that only exist in React Router also get index.html", async () => {
        for (const url of ["/dashboard", "/report/64b7f0c2a1b2c3d4e5f60718", "/login"]) {
            const res = await request(app).get(url)
            expect(res.status).toBe(200)
            expect(res.text).toContain('<div id="root">')
        }
    })

    test("built files are cached for a year", async () => {
        const res = await request(app).get("/assets/app-abc.js")
        expect(res.status).toBe(200)
        expect(res.headers["content-type"]).toMatch(/javascript/)
        expect(res.headers["cache-control"]).toMatch(/max-age=31536000/)
        expect(res.headers["cache-control"]).toMatch(/immutable/)
    })

    test("a missing script is a real 404, never the HTML page", async () => {
        const res = await request(app).get("/assets/old-file.js")
        expect(res.status).toBe(404)
        expect(res.headers["content-type"]).toMatch(/json/)
    })

    test("other files in the build folder are served too", async () => {
        const res = await request(app).get("/theme-init.js")
        expect(res.status).toBe(200)
        expect(res.text).toContain("dataset.theme")
    })

    test("the API and health check still work and unknown API routes stay JSON 404s", async () => {
        const health = await request(app).get("/health")
        expect([200, 503]).toContain(health.status)
        expect(health.body).toHaveProperty("db")

        const missing = await request(app).get("/api/does-not-exist")
        expect(missing.status).toBe(404)
        expect(missing.body.code).toBe("NOT_FOUND")

        const login = await request(app).post("/api/auth/login").send({ email: "x@y.co", password: "password1" })
        expect(login.status).toBe(401)
    })

    test("the security policy allows what the website needs and blocks inline scripts", async () => {
        const res = await request(app).get("/")
        const csp = res.headers["content-security-policy"]
        expect(csp).toMatch(/script-src 'self'(;|$)/)
        expect(csp).not.toMatch(/script-src[^;]*'unsafe-inline'/)
        expect(csp).toMatch(/img-src 'self' data: blob:/)
        expect(csp).toMatch(/worker-src 'self' blob:/)
    })

    test("refuses to start when the website has not been built", () => {
        process.env.FRONTEND_DIST = path.join(siteDir, "nope")
        resetEnvCache()
        expect(() => createApp()).toThrow(/Build the frontend first/)
        process.env.FRONTEND_DIST = siteDir
        resetEnvCache()
    })
})

describe("PDF resume switch", () => {
    test("when PDF_ENABLED is false the download explains why instead of failing", async () => {
        const id = String(new mongoose.Types.ObjectId())
        const token = jwt.sign({ id, username: "t" }, process.env.JWT_SECRET)
        const res = await request(app).get(`/api/interview/resume/pdf/${id}`).set("Cookie", [`token=${token}`])
        expect(res.status).toBe(501)
        expect(res.body.code).toBe("PDF_DISABLED")
        expect(res.body.message).toMatch(/switched off/)
    })
})
