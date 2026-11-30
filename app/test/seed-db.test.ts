import { env } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import { EXAM_PAPERS, J277_STATEMENTS, SCIENCE_STATEMENTS, seedExamPapers, seedStatements } from "../seed/seed";

describe("seedStatements", () => {
  it("writes every statement, is idempotent, and keeps counts per subject", async () => {
    expect(await seedStatements(env.DB, SCIENCE_STATEMENTS)).toBe(553);
    await seedStatements(env.DB, SCIENCE_STATEMENTS);
    const { results } = await env.DB.prepare(
      "SELECT subject, COUNT(*) n, SUM(1 - assessed_on_paper_1) p2 FROM spec_statement GROUP BY subject ORDER BY subject"
    ).all<{ subject: string; n: number; p2: number }>();
    expect(results).toEqual([
      { subject: "4BI1", n: 176, p2: 42 },
      { subject: "4CH1", n: 182, p2: 52 },
      { subject: "4PH1", n: 195, p2: 48 },
    ]);
  });
});

describe("seedStatements for J277", () => {
  it("seeds J277 beside the sciences without code collisions, split by paper", async () => {
    await seedStatements(env.DB, [...SCIENCE_STATEMENTS, ...J277_STATEMENTS]);
    await seedStatements(env.DB, J277_STATEMENTS);
    const row = await env.DB.prepare(
      "SELECT COUNT(*) n, SUM(assessed_on_paper_1) p1 FROM spec_statement WHERE subject = 'J277'"
    ).first<{ n: number; p1: number }>();
    expect(row).toEqual({ n: 89, p1: 53 });
    const total = await env.DB.prepare("SELECT COUNT(*) n FROM spec_statement").first<{ n: number }>();
    expect(total!.n).toBe(553 + 89);
  });
});

describe("seedExamPapers", () => {
  it("marks only the Cambridge dates verified", async () => {
    await seedExamPapers(env.DB);
    await seedExamPapers(env.DB);
    const { results } = await env.DB.prepare("SELECT subject, paper_code, date, session, verified FROM exam_paper").all<any>();
    expect(results).toHaveLength(EXAM_PAPERS.length);
    const verified = results.filter((r) => r.verified === 1);
    expect(verified.map((r) => r.paper_code).sort()).toEqual(["0992/12", "0992/22", "0992/32", "0992/42"]);
    expect(results.find((r) => r.paper_code === "0992/12")).toMatchObject({ date: "2027-05-12", session: "AM" });
    expect(results.filter((r) => r.paper_code.startsWith("4MA1"))).toHaveLength(0);
  });
});
