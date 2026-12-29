const test = require("node:test");
const assert = require("node:assert");
const { voegBerichtenSamen } = require("../ai/wire");

const nu = new Date("2026-12-29T09:00:00Z");
const stuk = (id, url, woorden, extra = {}) => ({
  id, url, woorden, bronId: "ibabs-collegeberichten", kop: "Kennisgeving herinrichting Dam",
  tijd: "2026-12-27T23:00:00.000Z", eerstGezienOp: "2026-12-28T10:00:00.000Z", ...extra,
});
const kaal = stuk("a-v1", "https://x.test/Reports/Item/1", 7);
const vol = stuk("b-v1", "https://x.test/Document/View/2", 116);
const ids = (l) => l.map((r) => r.id).sort();

test("een kaal iBabs-bericht verdwijnt als het volledige stuk er ook is, ook als het al bewaard stond", () => {
  assert.deepStrictEqual(ids(voegBerichtenSamen([kaal], [vol], nu)), ["b-v1"]);
  assert.deepStrictEqual(ids(voegBerichtenSamen([vol], [kaal], nu)), ["b-v1"]);
});

test("zonder volledig stuk, met een andere titel of met echte tekst blijft het bericht staan", () => {
  assert.deepStrictEqual(ids(voegBerichtenSamen([], [kaal], nu)), ["a-v1"]);
  assert.deepStrictEqual(ids(voegBerichtenSamen([vol], [{ ...kaal, kop: "Iets anders" }], nu)), ["a-v1", "b-v1"]);
  assert.deepStrictEqual(ids(voegBerichtenSamen([vol], [{ ...kaal, woorden: 80 }], nu)), ["a-v1", "b-v1"]);
});
