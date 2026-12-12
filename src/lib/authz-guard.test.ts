import assert from "node:assert/strict";
import test from "node:test";
import { readdirSync, readFileSync } from "node:fs";
import { dirname, join, relative, sep } from "node:path";
import { fileURLToPath } from "node:url";

// Authorization model for the whole app, encoded as an executable check so the
// AGENTS.md access matrix / G1 / G2 prose has a single source of truth. This is
// a STATIC source scan (no Next/AWS imports) so it runs under the repo's
// `node --experimental-strip-types --test` runner with no node_modules.

const SRC_APP_DIR = join(dirname(fileURLToPath(import.meta.url)), "..", "app");
const API_DIR = join(SRC_APP_DIR, "api");
const HTTP_METHODS = ["GET", "POST", "PUT", "PATCH", "DELETE", "HEAD", "OPTIONS"];

// API routes that are PUBLIC BY DECISION. Anything not listed here (and any
// newly added route) must call a require* gate, so a new unprotected /api/*
// route fails the build instead of silently shipping public.
const API_EXPECT: Record<string, "protected" | "public"> = {
  "/api/auth/login GET": "public",
  "/api/auth/callback GET": "public",
  "/api/auth/logout GET": "public",
  "/api/auth/logout POST": "public",
  "/api/auth/refresh GET": "public",
  "/api/checkin POST": "protected",
  "/api/events GET": "protected",
  "/api/events POST": "protected",
  "/api/events/[eventId] DELETE": "protected",
  "/api/events/[eventId]/checkins GET": "protected",
  "/api/forms POST": "public",
  "/api/member GET": "protected",
  "/api/member PATCH": "public",
  "/api/members GET": "protected",
  "/api/organizations GET": "public",
  "/api/organizations POST": "protected",
  "/api/retrieve GET": "public",
};

// G1 — a WRITE surface that is currently unauthenticated. The guard asserts it
// is STILL ungated: the moment someone adds requireAdminApi() here, this test
// fails and tells them to move the entry to "protected". The hole is tracked in
// code, not prose, and cannot be quietly forgotten.
const KNOWN_UNAUTHENTICATED = new Set(["/api/member PATCH"]);

// Page-level gates. Public pages that render without a session are listed as
// "public"; a new page must be declared here or the test fails.
const PAGE_EXPECT: Record<string, "admin" | "super-admin" | "public"> = {
  "/": "public",
  "/scanner": "admin",
  "/addevent": "super-admin",
  "/organizations": "super-admin",
  "/members": "admin",
  "/retrieve": "public",
  "/forbidden": "public",
};

function walk(dir: string): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) out.push(...walk(full));
    else if (entry.isFile()) out.push(full);
  }
  return out;
}

function routePathFromFile(file: string): string {
  let rel = relative(SRC_APP_DIR, file).split(sep).join("/");
  rel = rel.replace(/[\\/]?(route|page)\.tsx?$/i, "");
  return rel === "" ? "/" : "/" + rel;
}

function handlerBodies(src: string): { method: string; body: string }[] {
  const re = new RegExp(`export\\s+async\\s+function\\s+(${HTTP_METHODS.join("|")})\\b`, "g");
  const starts: { method: string; index: number }[] = [];
  let m: RegExpExecArray | null;
  while ((m = re.exec(src))) starts.push({ method: m[1], index: m.index });
  const bounds: number[] = [];
  const boundaryRe = /^export\s/gm;
  let b: RegExpExecArray | null;
  while ((b = boundaryRe.exec(src))) bounds.push(b.index);
  return starts.map((s, i) => {
    const nextStart = i + 1 < starts.length ? starts[i + 1].index : src.length;
    const nextBound = bounds.find((x) => x > s.index);
    const end = Math.min(nextStart, nextBound ?? src.length);
    return { method: s.method, body: src.slice(s.index, end) };
  });
}

const hasApiGate = (body: string) => /require[A-Za-z]+\(/.test(body);

function pageGate(src: string): "admin" | "super-admin" | null {
  if (/requireSuperAdminPage\s*\(/.test(src)) return "super-admin";
  if (/requireAdminPage\s*\(/.test(src)) return "admin";
  return null;
}

test("API route authorization matches the declared model (replaces AGENTS.md §4 matrix, G1, G2)", () => {
  const files = walk(API_DIR).filter((f) => f.endsWith("route.ts"));
  const seen = new Set<string>();
  for (const file of files) {
    const src = readFileSync(file, "utf8");
    const base = routePathFromFile(file);
    for (const { method, body } of handlerBodies(src)) {
      const key = `${base} ${method}`;
      seen.add(key);
      const expect = API_EXPECT[key];
      assert.ok(
        expect,
        `Undeclared API surface ${key}. Decide its gate and add it to API_EXPECT — new /api routes are public by default because proxy.ts only matches a fixed list.`,
      );
      const gated = hasApiGate(body);
      if (expect === "protected") {
        assert.ok(gated, `${key} is declared protected but calls no require*() gate. Add requireAdminApi() (or super-admin).`);
      }
      if (KNOWN_UNAUTHENTICATED.has(key)) {
        assert.ok(
          !gated,
          `${key} was a known-unauthenticated hole (AGENTS.md G1) but now has a gate. Remove it from KNOWN_UNAUTHENTICATED and set API_EXPECT["${key}"] = "protected".`,
        );
      }
    }
  }
  for (const key of Object.keys(API_EXPECT)) {
    assert.ok(seen.has(key), `API_EXPECT declares ${key} but no such handler exists — remove the stale entry.`);
  }
});

test("Page authorization matches the declared model (replaces AGENTS.md §4 page rows)", () => {
  const files = walk(SRC_APP_DIR).filter((f) => f.endsWith("page.tsx"));
  const seen = new Set<string>();
  for (const file of files) {
    const src = readFileSync(file, "utf8");
    const path = routePathFromFile(file);
    seen.add(path);
    const expect = PAGE_EXPECT[path];
    assert.ok(expect, `Undeclared page ${path}. Add it to PAGE_EXPECT with its gate (or "public").`);
    const gate = pageGate(src);
    if (expect === "public") {
      assert.equal(gate, null, `${path} is declared public but calls a page gate (${gate}). Update PAGE_EXPECT.`);
    } else {
      assert.equal(gate, expect, `${path} must be gated with require${expect === "admin" ? "Admin" : "SuperAdmin"}Page().`);
    }
  }
  for (const path of Object.keys(PAGE_EXPECT)) {
    assert.ok(seen.has(path), `PAGE_EXPECT declares ${path} but no such page exists — remove the stale entry.`);
  }
});
