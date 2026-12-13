// Sign the note about a version, in the release step and nowhere else.
//   HUB_SIGNING_KEY=<the private key> deno run --allow-read=dist --allow-write=dist --allow-env=HUB_SIGNING_KEY tools/sign_release.ts
//
// It reads dist/latest.json and writes dist/latest.json.sig. The key comes from the environment, is used,
// and is never written, printed or passed on. With no key it says so and signs nothing (code 3). A key
// that cannot sign, or whose signature no hub would accept, stops the release (code 4): publishing a
// version every hub then refuses would look like an update that never comes.
import { sign, verify } from "../core/signing.ts";
import { HUB_KEYS } from "../core/update.ts";

const key = Deno.env.get("HUB_SIGNING_KEY")?.trim();
if (!key) {
  console.log("There is no HUB_SIGNING_KEY, so this version was not signed and will not be published.");
  Deno.exit(3);
}
const note = await Deno.readFile("dist/latest.json");
// What went wrong with a key is never printed: the words of the fault could carry a part of the key.
const signature = await sign(note, [key]).catch(() => null);
if (!signature) {
  console.error("HUB_SIGNING_KEY is not a key this can sign with. Make one with tools/new_key.ts.");
  Deno.exit(4);
}
if (!(await verify(note, signature, HUB_KEYS))) {
  console.error(
    "HUB_SIGNING_KEY is not the private half of a key in HUB_KEYS (core/update.ts), so no hub would " +
      "accept this version. Nothing was signed.",
  );
  Deno.exit(4);
}
await Deno.writeTextFile("dist/latest.json.sig", signature);
console.log("Signed dist/latest.json, and a hub would accept it.");
