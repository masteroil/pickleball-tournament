import { mutate } from "../shared/service";
import { guideEvents } from "../shared/seed";
import { client, collection, load, save } from "./db";

/** Apply the published draw once to the existing El Nido Open, before scheduling. */
export async function updateDecemberDraw() {
  const tournamentId = "8c3bae5a73cff23a7d2c1d07e77d6ee9";
  await client.withSession(session => session.withTransaction(async () => {
    const root = await collection("tournaments").findOne({ tournamentId }, { session });
    if (!root || root.decemberDrawRevision === 2) return;
    const record = await load(tournamentId, session);
    if (!record || record.t.name !== "El Nido Pickleball Open 2026") return;
    const changed: string[] = [];
    for (const draw of guideEvents()) {
      const current = record.events.find(event => event.id === draw.id);
      if (!current) continue;
      if (root.decemberDrawApplied) {
        if (draw.id !== "nm") continue;
        const entry = current.teams.find(t => t.pool === 1 && t.players.join(" & ") === "Marcus Swanepoel & Fernando Montoro");
        if (!entry) continue;
        entry.players = ["Nicolas Ho", "Fernando Montoro"];
        entry.name = entry.players.join(" & ");
        current.revision++;
        changed.push(current.id);
        continue;
      }
      if (current.matches.length) continue;
      if (JSON.stringify(current.teams) === JSON.stringify(draw.teams) &&
          JSON.stringify(current.config.sizes) === JSON.stringify(draw.config.sizes)) continue;
      current.teams = draw.teams;
      current.config.sizes = draw.config.sizes;
      if (draw.id === "ms") {
        current.config.advance = draw.config.advance;
        current.config.wildcards = draw.config.wildcards;
      }
      current.orders = {};
      current.revision++;
      changed.push(current.id);
    }
    if (changed.length) await save(record, session, changed);
    await collection("tournaments").updateOne({ tournamentId }, { $set: { decemberDrawApplied: true, decemberDrawRevision: 2 } }, { session });
  }));
}

export async function registerLateMensSinglesPlayer() {
  const tournamentId = "8c3bae5a73cff23a7d2c1d07e77d6ee9";
  await client.withSession(session => session.withTransaction(async () => {
    const record = await load(tournamentId, session);
    const d = record?.events.find(event => event.id === "ms");
    if (!record || !d || record.t.name !== "El Nido Pickleball Open 2026") return;
    if (d.teams.some(t => t.players.includes("Pierre-Yves Benoit"))) return;
    if (!d.matches.length || d.matches.some(m => m.started || m.status !== "scheduled")) return;
    const audit = mutate(d, record.t, record.events.filter(x => x !== d),
      {uid: record.t.owner, role: "admin"},
      {kind:"regenerate", requestId:"late-pierre-yves-benoit", expected:d.revision,
        data:{entry:{pool:3, players:["Pierre-Yves Benoit"]}}}, Date.now());
    (record.history[d.id] ??= []).push(audit);
    await save(record, session, [d.id]);
  }));
}

export async function correctOfficialScoring() {
  const tournamentId = "8c3bae5a73cff23a7d2c1d07e77d6ee9";
  await client.withSession(session => session.withTransaction(async () => {
    const root = await collection("tournaments").findOne({tournamentId}, {session});
    if (!root || root.semifinalScoringApplied) return;
    const record = await load(tournamentId,session);
    if (!record) return;
    const changed: string[] = [];
    for (const preset of guideEvents()) {
      const d = record.events.find(e => e.id === preset.id);
      if (!d) continue;
      const {poolRules, quarterRules, semifinalRules} = preset.config;
      Object.assign(d.config,{poolRules, quarterRules, semifinalRules});
      const last = Math.max(-1,...d.matches.filter(m => m.phase === "playoff").map(m => m.round));
      for (const m of d.matches) {
        if (m.status !== "scheduled" || m.started) continue;
        m.rules = m.phase === "pool" ? poolRules : m.round === last ? d.config.playoffRules :
          m.round === last - 1 ? semifinalRules! : quarterRules!;
        m.version++;
      }
      d.revision++;
      changed.push(d.id);
    }
    await save(record,session,changed);
    await collection("tournaments").updateOne({tournamentId},{$set:{semifinalScoringApplied:true}},{session});
  }));
}
