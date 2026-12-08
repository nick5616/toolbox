// Downloads Glam's QA photos (SPEC §11.4) into .dev/glam-qa/ — never into the repo.
// Public-domain official NASA portraits (works of the US federal government) from Wikimedia Commons, pinned by
// sha256. Used only for in-app QA and GlamLab sheets, which stay in .dev/ too.
// Usage: node scripts/glam-qa-fixtures.mjs   (Wikimedia rate-limits bursts: the script waits between files)
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";

const OUT = path.resolve(import.meta.dirname, "../../.dev/glam-qa");
const C = "https://upload.wikimedia.org/wikipedia/commons/";
const PHOTOS = [
  { name: "watkins", url: C + "2/25/Astronaut_Jessica_Watkins_poses_for_an_official_portrait_in_a_blue_flight_suit_%28jsc2026e035015_alt%29.jpg", sha256: "35b78b9571f420c80d0b33bd3d2ee2f3b4f5de47e8f4beb82ed743b56351a27e" },
  { name: "bolden", url: C + "c/c3/Charles_Bolden_astronaut_photo.jpg", sha256: "876562af6b170efa812b7a50785aa5c89fcb209b27f46bc0635559edc2c505bd" },
  { name: "koch", url: C + "3/3f/Christina_M._Hammock_portrait.jpg", sha256: "926c4ddf6e0817830612f55c186b9cca4c2289f78d6481b7cf03986a123d1698" },
  { name: "kelly", url: C + "d/dc/Mark_E._Kelly.jpg", sha256: "4d2f927d02439785f91471ba854981cd70020f9dac6b89112d658ae36ba2ee39" },
  { name: "williams", url: C + "c/cb/Sunita_Williams.jpg", sha256: "59727ab6ece336a58fa22153f931d0124bf0570107c492208787a1d9ab9568ff" },
  { name: "sts135", url: C + "1/19/STS-135_Official_Crew_Photo.jpg", sha256: "d7c69f624e79f411089cc7dd2f3a3eb78ff30ab9b41f5f822d4569b7645020bc" },
];

fs.mkdirSync(OUT, { recursive: true });
const sha = (b) => crypto.createHash("sha256").update(b).digest("hex");
for (const p of PHOTOS) {
  const file = path.join(OUT, `${p.name}.jpg`);
  if (fs.existsSync(file) && sha(fs.readFileSync(file)) === p.sha256) continue;
  for (let attempt = 1; ; attempt++) {
    const res = await fetch(p.url, { headers: { "User-Agent": "toolbox-dev-qa/1.0 (local QA fixtures)" } });
    if (res.ok) {
      const bytes = Buffer.from(await res.arrayBuffer());
      if (sha(bytes) !== p.sha256) throw new Error(`${p.name}: unexpected sha256`);
      fs.writeFileSync(file, bytes);
      console.log("ok", p.name);
      break;
    }
    if (attempt >= 5) throw new Error(`${p.name}: HTTP ${res.status}`);
    await new Promise((r) => setTimeout(r, 30_000 * attempt));
  }
  await new Promise((r) => setTimeout(r, 5_000));
}
console.log("QA photos in", OUT);
