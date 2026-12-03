import { describe, it, expect } from "vitest";
import { demoDivision, demoTournament, guideEvents } from "../shared/seed";
import { apply, table, qualifiers, playoffs } from "../shared/engine";
import { mutate } from "../shared/service";
import {
  gameWinner,
  matchWinner,
  type Match,
  type Division,
  type Staff,
} from "../shared/model";
const admin: Staff = { uid: "admin", role: "admin" },
  ref: Staff = { uid: "referee", role: "referee" };
const act = (
  d: Division,
  m: Match,
  kind: string,
  data = {},
  actor = admin,
  expected = m.version,
) =>
  apply(
    d,
    demoTournament,
    actor,
    { kind, data, match: m.id, expected, requestId: crypto.randomUUID() },
    100,
  );
describe("scoring and confirmed results", () => {
  it("11–10 continues and 12–10 finishes", () => {
    const r = { target: 11, margin: 2, bestOf: 1 };
    expect(gameWinner([11, 10], r)).toBe(-1);
    expect(gameWinner([12, 10], r)).toBe(0);
  });
  it.each([3, 5])("clinches after a majority of %i games", (bestOf) => {
    const m = demoDivision().matches[0];
    m.rules = { target: 11, margin: 2, bestOf };
    m.games = Array.from({ length: Math.floor(bestOf / 2) }, () => [11, 5]);
    expect(matchWinner(m)).toBe("");
    m.games.push([12, 10]);
    expect(matchWinner(m)).toBe(m.a);
  });
  it.each(["singles","doubles"] as const)("tracks side-outs, scores and undo for %s", type => {
    const d = demoDivision();
    d.config.type = type;
    const m = d.matches[4];
    m.status = "scheduled";
    m.games = [[0,0]];
    act(d,m,"start",{side:1});
    expect(m.service).toEqual({side:1,dots:1});
    act(d,m,"rally",{side:1});
    expect(m.games).toEqual([[0,1]]);
    act(d,m,"rally",{side:0});
    expect(m.service).toEqual({side:0,dots:type === "singles" ? 1 : 2});
    expect(m.games).toEqual([[0,1]]);
    act(d,m,"rally",{side:1});
    expect(m.service).toEqual({side:type === "singles" ? 1 : 0,dots:1});
    act(d,m,"undo");
    expect(m.service).toEqual({side:0,dots:type === "singles" ? 1 : 2});
    expect(m.games).toEqual([[0,1]]);
  });
  it("requires assignment, a current version and a valid winner", () => {
    const d = demoDivision(),
      m = d.matches[4];
    expect(() =>
      act(d, m, "point", { side: 0 }, { uid: "other", role: "referee" }),
    ).toThrow("Permission");
    expect(() => act(d, m, "confirm", {}, ref)).toThrow("valid");
    expect(() => act(d, m, "point", { side: 0 }, ref, m.version - 1)).toThrow(
      "Conflict",
    );
    act(d, m, "point", { side: 1 }, ref);
    act(d, m, "undo", {}, ref);
    expect(m.games).toEqual([[8, 6]]);
  });
  it("recalculates after reopening, swapping winner and confirming", () => {
    const d = demoDivision(),
      m = d.matches[0];
    const wins = () => table(d, 0).find((r) => r.id === m.a)!.wins;
    const initial = wins();
    act(d, m, "reopen", { reason: "score sheet" });
    expect(wins()).toBe(initial - 1);
    act(d, m, "correct", { games: [[9, 15]], reason: "verified" });
    act(d, m, "confirm");
    expect(wins()).toBe(initial - 1);
    expect(() => act(d, m, "confirm")).toThrow();
    expect(d.review).toBe(true);
  });
  it("creates semis from confirmed results and advances only on confirmation", () => {
    const d = demoDivision();
    d.matches = d.matches.filter((m) => m.phase === "pool");
    for (const m of d.matches) {
      const a = m.a < m.b;
      m.games = [a ? [15, 8] : [8, 15]];
      m.status = "final";
      m.winner = a ? m.a : m.b;
    }
    const seeds = qualifiers(d);
    expect(seeds).toHaveLength(4);
    d.matches.push(...playoffs(d, 4));
    const semi = d.matches.at(-3)!,
      final = d.matches.at(-1)!;
    act(d, semi, "start");
    act(d, semi, "correct", {
      games: [
        [11, 8],
        [11, 7],
      ],
      reason: "sheet",
    });
    expect(final.a).toBe("");
    act(d, semi, "confirm");
    expect(final.a).toBe(semi.a);
  });
  it("moves new divisions to free slots across the tournament", () => {
    const other = demoDivision(),
      d = demoDivision();
    d.matches = [];
    mutate(
      d,
      demoTournament,
      [other],
      admin,
      { kind: "generate", requestId: "x", expected: 0 },
      0,
    );
    expect(Math.min(...d.matches.map((m) => m.slot))).toBeGreaterThan(
      Math.max(...other.matches.map((m) => m.slot)),
    );
  });
});

describe("regenerating a division draw", () => {
  it("adds the late player's games while retaining existing court and umpire assignments", () => {
    const d = guideEvents().find(event => event.id === "ms")!;
    const run = (kind: string, data = {}, actor = admin) =>
      mutate(d, demoTournament, [], actor, {kind, data, expected: d.revision, requestId: crypto.randomUUID()}, 100);
    run("generate");
    d.matches[0].ref = "umpire";
    const existing = structuredClone(d.matches);
    const pool = 3;
    const opponents = d.teams.filter(team => team.pool === pool);
    const entry = {pool, players: ["Late entrant"]};
    expect(() => run("regenerate", {entry}, ref)).toThrow("Permission");
    run("regenerate", {entry});
    const player = d.teams.find(team => team.name === "Late entrant")!;
    const added = d.matches.filter(m => m.a === player.id || m.b === player.id);
    expect(added.map(m => m.a === player.id ? m.b : m.a).sort()).toEqual(opponents.map(t => t.id).sort());
    expect(new Set(added.map(m => m.slot)).size).toBe(added.length);
    for (const match of existing) expect(d.matches.find(m => m.id === match.id)).toEqual(match);
    expect(() => run("regenerate", {entry})).toThrow("already registered");
    run("regenerate");
    expect(d.matches).toHaveLength(existing.length + opponents.length);
    d.matches[0].status = "live";
    expect(() => run("regenerate")).toThrow("before this division starts");
  });
});

describe("parallel division play and court QR scoring", () => {
  it("starts another division on a free court and limits QR scoring to its court", () => {
    const entries = guideEvents();
    const men = entries.find(d => d.id === "bm")!;
    const women = entries.find(d => d.id === "bw")!;
    for (const d of [men, women]) mutate(d, demoTournament, [], admin,
      {kind:"generate", expected:d.revision, requestId:crypto.randomUUID()}, 100);
    const run = (d: Division, other: Division, actor: Staff, kind: string, data = {}) => {
      const m = d.matches[0];
      return mutate(d, demoTournament, [other], actor,
        {kind, data, match:m.id, expected:m.version, requestId:crypto.randomUUID()}, 102);
    };
    const scheduled = women.matches[0];
    const otherFixture = men.matches[0];
    scheduled.slot = otherFixture.slot;
    mutate(women, demoTournament, [men], admin,
      {kind:"assign", data:{court:otherFixture.court,ref:""}, match:scheduled.id, expected:scheduled.version, requestId:"without-time"}, 99);
    expect(scheduled.court).toBe(otherFixture.court);
    mutate(women, {...demoTournament, paused:true}, [men], admin,
      {kind:"queueCourt", data:{court:2}, match:scheduled.id, expected:scheduled.version, requestId:"pick-next"}, 100);
    expect(scheduled).toMatchObject({queuedAt:100,court:2,status:"scheduled"});
    run(men,women,admin,"start",{court:0});
    expect(() => run(structuredClone(women),men,admin,"start",{court:0})).toThrow("conflict");
    run(women,men,admin,"start",{court:2});
    const qr: Staff = {role:"referee",uid:"visitor",court:2};
    run(women,men,qr,"rally",{side:0});
    expect(women.matches[0].games).toEqual([[1,0]]);
    expect(men.matches[0].status).toBe("live");
    expect(() => run(men,women,qr,"rally",{side:0})).toThrow("Permission");
    expect(() => run(women,men,qr,"assign",{court:1})).toThrow("Permission");
  });
});
