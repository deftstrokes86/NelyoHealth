import { describe, expect, it } from "vitest";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
const app = "apps/patient-web/app";
function pages(dir: string, segments: string[] = []): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    if (entry.isDirectory())
      return pages(
        join(dir, entry.name),
        entry.name.startsWith("(") ? segments : [...segments, entry.name]
      );
    return entry.name === "page.tsx" ? ["/" + segments.join("/")] : [];
  });
}
const actual = new Set(pages(app));
const config = readFileSync("apps/patient-web/next.config.mjs", "utf8");
const redirects = new Map(
  [...config.matchAll(/source:\s*"([^"]+)"\s*,\s*destination:\s*"([^"]+)"/g)].map((m) => [
    m[1]!,
    m[2]!
  ])
);
function resolveRoute(path: string): string | null {
  const seen = new Set<string>();
  while (redirects.has(path)) {
    if (seen.has(path)) return null;
    seen.add(path);
    path = redirects.get(path)!;
  }
  return actual.has(path) ? path : null;
}
describe("public navigation route contract", () => {
  it("all authored legacy redirects resolve to existing actual page routes", () => {
    const missing = [...redirects].filter(([path]) => resolveRoute(path) === null);
    expect(missing).toEqual([]);
  });
  it("all static local marketing chrome links resolve to existing public pages", () => {
    const files = ["apps/patient-web/src/lib/nav-config.tsx", "apps/patient-web/app/layout.tsx"];
    const missing = files.flatMap((file) =>
      [...readFileSync(file, "utf8").matchAll(/(?:href:\s*|(?:href|[A-Za-z]+Href)=)"(\/[^"]*)"/g)]
        .map((m) => m[1]!.split(/[?#]/)[0] || "/")
        .filter((path) => resolveRoute(path) === null)
        .map((path) => ({ file, path }))
    );
    expect(missing).toEqual([]);
  });
});
