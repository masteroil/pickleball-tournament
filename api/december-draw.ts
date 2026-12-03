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
