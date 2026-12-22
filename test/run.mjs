// Tests der reinen Funktionen (src/transcript.ts) mit Node: Redebeiträge wie der Python-Kern (render._turns),
// Ersetzen des erzeugten Abschnitts ohne eigene Notizen anzutasten. Aufruf: npm test
import { build } from "esbuild";
import assert from "node:assert/strict";
import { readFileSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const out = join(mkdtempSync(join(tmpdir(), "lt-test-")), "transcript.mjs");
await build({ entryPoints: [join(here, "../src/transcript.ts")], outfile: out, format: "esm", bundle: true, logLevel: "error" });
const T = await import(pathToFileURL(out));

// 1. Redebeiträge = Python (Sollwerte erzeugt mit transcriber.render._turns, test/expected-turns.json)
const doc = JSON.parse(readFileSync(join(here, "beispiel.transcript.json"), "utf8"));
const expected = JSON.parse(readFileSync(join(here, "expected-turns.json"), "utf8"));
const got = T.turns(doc, "Unklar").map((u) => ({ ...u, start: +u.start.toFixed(3), end: +u.end.toFixed(3) }));
assert.deepEqual(got, expected);

// 2. Was mit einer vorhandenen Notiz geschieht (decide)
const block = (x) => `${T.START}\n${x}\n${T.END}`;
const alt = block("alt"), neu = block("neu"), h = T.fingerprint(alt);
const note = `Meine Notiz oben\n\n${alt}\n\nMeine Notiz unten\n`;
let d = T.decide(note, neu, h, false);                                       // unverändert → ersetzen, Rest bleibt
assert.equal(d.kind, "write");
assert.equal(d.content, `Meine Notiz oben\n\n${neu}\n\nMeine Notiz unten\n`);
assert.equal(note.slice(0, d.from) + d.insert + note.slice(d.to), d.content);  // Editor-Weg ergibt dasselbe
const hand = note.replace("alt", "alt, von Hand korrigiert");
assert.equal(T.decide(hand, neu, h, false).kind, "edited");                    // Handänderung → nicht überschreiben
assert.equal(T.decide(hand, neu, h, true).kind, "write");                      // „neu schreiben“ verwirft sie
assert.equal(T.decide(note.replace(T.END, ""), neu, h, false).kind, "no-markers");     // Ende-Markierung gelöscht
assert.equal(T.decide(note.replace(T.START, ""), neu, h, false).kind, "no-markers");   // Start-Markierung gelöscht
const ohne = "Nur eigener Text\n";
assert.equal(T.decide(ohne, neu, h, false).kind, "no-markers");               // nie ein zweites Transkript anhängen
d = T.decide(ohne, neu, h, true);
assert.equal(d.content, `Nur eigener Text\n\n${neu}\n`);                     // nur auf ausdrücklichen Befehl
assert.equal(T.decide(note, alt, h, false).kind, "unchanged");
assert.equal(T.decide(note, neu, undefined, false).kind, "write");             // Notiz ohne gemerkten Stand
assert.equal(T.fingerprint(alt), T.fingerprint(alt.replace(/\n/g, "  \r\n"))); // Leerraum/Zeilenenden zählen nicht

// 2b. Teilnehmer: eigene (vom Plugin gesetzte) veraltete fallen weg, von Hand eingetragene bleiben
assert.deepEqual(T.mergeParticipants(["[[A]]", "Eigener Eintrag"], ["[[A]]", "[[B]]"], ["[[A]]"]), ["[[A]]", "Eigener Eintrag", "[[B]]"]);
assert.equal(T.mergeParticipants(["[[A]]"], ["[[A]]"], ["[[A]]"]), null);                          // unverändert
assert.deepEqual(T.mergeParticipants(undefined, ["[[B]]"], []), ["[[B]]"]);
assert.deepEqual(T.mergeParticipants(["[[Tom]]"], ["[[Anna]]"], ["[[Tom]]"]), ["[[Anna]]"]);         // umbenannt: Tom weg
assert.deepEqual(T.mergeParticipants(["[[Tom]]", "[[Lisa]]"], ["[[Anna]]"], ["[[Tom]]"]), ["[[Lisa]]", "[[Anna]]"]); // Lisa von Hand
assert.equal(T.mergeParticipants(["[[Lisa]]"], [], ["[[Tom]]"]), null);                             // von Hand bleibt immer

// 3. Nur sicher zugeordnete Namen werden verlinkt
const named = T.knownNames(doc);
for (const c of doc.speakers) if (named.includes(c.name)) assert.ok(["sicher", "bestätigt"].includes(c.status));

// 4. Dateiname ohne Zeichen, die Obsidian ablehnt
assert.equal(T.noteName({ ...doc, source: "/x/Budget: Q4/Plan #1.m4a" }), "Plan 1");
assert.equal(T.noteName({ ...doc, source: "/x/2026-10-14 Budget: Q4 [final].m4a" }), "2026-10-14 Budget Q4 final");
console.log("ok – Redebeiträge, Notiz-Entscheidungen, Teilnehmer, Namen");

// 5. Aufnahmedatum: Kern (recorded) vor Dateiname vor Erstellzeitpunkt; Herkunft „transcript“ zählt nicht
const handy = { ...doc, source: "/x/Handy/Kk 20. Mai um 18_18.m4a", created: "2026-10-30 09:00" };
assert.equal(T.recordingDate(handy), "2026-10-30");                                                  // ältere Transkripte
assert.equal(T.recordingDate({ ...handy, recorded: "2026-05-20 18:18", recorded_from: "metadata" }), "2026-05-20");
assert.equal(T.recordingDate({ ...handy, source: "/x/2026-10-14 16-00 Runde.m4a", recorded: "2026-10-30 09:00", recorded_from: "transcript" }), "2026-10-14");
assert.equal(T.recordingDate({ ...handy, source: "/x/2026-10-14 16-00 Runde.m4a" }), "2026-10-14");

// 6. Kategorie: ergänzen, nie überschreiben
assert.deepEqual(T.withCategory(undefined), ["[[Meetings]]"]);
assert.deepEqual(T.withCategory(["[[Kunden]]"]), ["[[Kunden]]", "[[Meetings]]"]);
assert.deepEqual(T.withCategory("[[Kunden]]"), ["[[Kunden]]", "[[Meetings]]"]);
assert.equal(T.withCategory(["[[Meetings]]", "[[Kunden]]"]), null);
console.log("ok – Aufnahmedatum, Kategorie");

// 7. Notiz zum Kalendertermin: gleiches Datum, Titel ohne Sonderzeichen gleich, genau ein Treffer
const call = { ...doc, source: "/x/2026-10-19 10-00 Abstimmung.m4a", event: { title: "nestr <> dG" } };
const vault = ["Meetings/2026-10-19 nestr -- dG.md", "Meetings/2026-10-19 KI Staff.md", "Meetings/2026-10-20 nestr -- dG.md"];
assert.equal(T.meetingNote(call, vault), "Meetings/2026-10-19 nestr -- dG.md");
assert.equal(T.meetingNote({ ...call, source: "/x/2026-10-21 10-00 Abstimmung.m4a" }, vault), null);    // anderer Tag
assert.equal(T.meetingNote({ ...call, event: { title: "nestr" } }, vault), null);                       // nur Teil des Titels
assert.equal(T.meetingNote({ ...call, event: null }, vault), null);                                     // kein Termin
assert.equal(T.meetingNote(call, [...vault, "Archiv/2026-10-19 nestr dG.md"]), null);                   // nicht eindeutig
assert.equal(T.meetingNote({ ...call, event: { title: "???" } }, ["Meetings/2026-10-19 !.md"]), null);   // leerer Titel
console.log("ok – Kalendernotiz");

// 3. Zusammenfassung: eigener Abschnitt über dem Transkript, eigener Schutz (renderSummary, placeSummary)
const file = '<!-- transcriber-summary {"name": "Protokoll", "local": true, "model": "qwen"} -->\n## Kernpunkte\n- A\n\n## Aufgaben\n- [ ] Kim: B\n';
const L = { summary: "Zusammenfassung", local: "lokal", cloud: "Cloud" };
const sum = T.renderSummary(file, L);
assert.ok(sum.startsWith(T.SUM_START) && sum.endsWith(T.SUM_END));
assert.ok(sum.includes("**Zusammenfassung · Protokoll** (lokal · qwen)") && sum.includes("- [ ] Kim: B"));
assert.equal(T.renderSummary("eigene Notiz\n- x", L), null);                      // fremde .summary.md: nichts übernehmen
const withT = `Oben\n\n${neu}\n`;
d = T.placeSummary(withT, sum, undefined, false);                               // neu: vor das Transkript
assert.equal(d.content, `Oben\n\n${sum}\n\n${neu}\n`);
assert.equal(withT.slice(0, d.from) + d.insert + withT.slice(d.to), d.content);
const sh = T.fingerprint(sum);
assert.equal(T.placeSummary(d.content, sum, sh, false).kind, "unchanged");
const ticked = d.content.replace("- [ ] Kim: B", "- [x] Kim: B");               // Aufgabe abgehakt …
assert.equal(T.placeSummary(ticked, sum.replace("A", "A2"), sh, false).kind, "edited");   // … bleibt stehen
assert.equal(T.decide(ticked, block("neuer"), T.fingerprint(neu), false).kind, "write");   // Transkript läuft weiter
assert.equal(T.placeSummary(withT, sum, sh, false).kind, "no-markers");          // vom Nutzer gelöscht: nicht wieder
assert.equal(T.placeSummary("Nur Text\n", sum, undefined, false).kind, "no-markers");      // ohne Transkript-Abschnitt nie
console.log("ok");

// 8. Pfade mit Umlauten: NFC und NFD sind dieselbe Datei (sonst schreibt jeder Abgleich die Notiz zweimal neu)
const nfc = "/x/Test des Geräts.transcript.json".normalize("NFC"), nfd = nfc.normalize("NFD");
assert.notEqual(nfc, nfd);
assert.ok(T.samePath(nfc, nfd) && !T.samePath(nfc, "/x/Test des Gerats.transcript.json"));
assert.deepEqual(T.uniquePaths([nfd, "/x/a.transcript.json", nfc]), [nfd, "/x/a.transcript.json"]);
console.log("ok – Pfade mit Umlauten");
