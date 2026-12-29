const fs = require("fs")
const path = require("path")
const { APP_NAME } = require("../../src/config/brand")

const root = path.join(__dirname, "..", "..", "..")
const read = (...p) => fs.readFileSync(path.join(root, ...p), "utf8")

// the frontend is an ES module, so read its constant as text
const BRAND_NAME = read("frontend", "src", "config", "brand.js").match(/BRAND_NAME = "([^"]+)"/)[1]

describe("the product name is the same everywhere", () => {
    test("frontend and backend agree", () => {
        expect(APP_NAME).toBe(BRAND_NAME)
    })

    test("page title, app manifest and README heading use it", () => {
        expect(read("frontend", "index.html")).toMatch(new RegExp(`<title>${BRAND_NAME}\\b`))
        const manifest = JSON.parse(read("frontend", "public", "site.webmanifest"))
        expect(manifest.name).toBe(BRAND_NAME)
        expect(manifest.short_name).toBe(BRAND_NAME)
        expect(read("README.md").split("\n")[0]).toBe(`# ${BRAND_NAME}`)
    })

    test("the free hosting service and package names are derived from it", () => {
        const slug = BRAND_NAME.toLowerCase().replace(/[^a-z0-9]+/g, "-")
        expect(read("render.yaml")).toMatch(new RegExp(`name: ${slug}\\n`))
        expect(JSON.parse(read("frontend", "package.json")).name).toBe(`${slug}-web`)
        expect(JSON.parse(read("Backend", "package.json")).name).toBe(`${slug}-api`)
        expect(JSON.parse(read("frontend", "package-lock.json")).name).toBe(`${slug}-web`)
        expect(JSON.parse(read("Backend", "package-lock.json")).name).toBe(`${slug}-api`)
    })

    test("no screen, page or guide still shows an old name", () => {
        const old = /interview prep ai/i
        const files = [
            ["frontend", "index.html"], ["README.md"], ["docs", "DEPLOY.md"], ["docs", "FREE-DEPLOY.md"],
            ["frontend", "public", "site.webmanifest"],
        ]
        for (const f of files) expect(read(...f)).not.toMatch(old)

        // every .jsx/.js file in the frontend source
        const walk = (dir) => fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
            e.isDirectory() ? walk(path.join(dir, e.name)) : [path.join(dir, e.name)])
        for (const file of walk(path.join(root, "frontend", "src")).filter((f) => /\.(jsx?|css)$/.test(f))) {
            expect([path.relative(root, file), fs.readFileSync(file, "utf8").match(old)]).toEqual([path.relative(root, file), null])
        }
        for (const file of walk(path.join(root, "Backend", "src"))) {
            expect([path.relative(root, file), fs.readFileSync(file, "utf8").match(old)]).toEqual([path.relative(root, file), null])
        }
    })

    test("the technical names that must not change are still in place", () => {
        expect(read("frontend", "public", "theme-init.js")).toMatch(/interview-prep-theme/)
        expect(read("Backend", ".env.example")).toMatch(/\/interview-prep\b/)
    })
})
