// A plugin written for this hub's own contract, as a package: one folder, with its plugin.json at the top.
//
// This is what the store hands out for the plugins in its plugins/ folder, and what a person can make of
// their own with tar. Reading one runs none of it. Once added it is a plugin like any that came with the
// hub: checked the same way, started in the same sandbox, holding only what a superuser allows.

import { checkManifest } from "../../contract/mod.ts";
import type { PackageContents, PackedFile } from "../../core/packages.ts";

export const packages = {
  called: "a Skillfully plugin package",
  read(files: PackedFile[]): PackageContents | undefined {
    const written = files.find((f) => f.path === "plugin.json");
    if (!written) return undefined;
    let said: unknown;
    try {
      said = JSON.parse(new TextDecoder().decode(written.data));
    } catch {
      throw new Error("its plugin.json is not JSON");
    }
    // Another runtime's package may carry a plugin.json too. That one is for that runtime to read.
    const names = said as { runtime?: unknown } | null;
    if (!names || typeof names !== "object" || names.runtime !== "deno") return undefined;
    const checked = checkManifest(said);
    if (!checked.ok) throw new Error(`its plugin.json is not one this hub accepts: ${checked.problem}`);
    const manifest = checked.value;
    if (manifest.kind !== "driver") {
      throw new Error("it is not a driver. Only drivers can be added as packages so far");
    }
    const { id, name, ...rest } = manifest;
    return {
      about: {
        id,
        name,
        version: manifest.version,
        license: manifest.license ?? "",
        description: manifest.description ?? "",
        // What it is for, in its own words: a plugin written for this hub names itself.
        makes: name,
      },
      idStart: id,
      manifest: rest,
      // The manifest is written again by the hub, with the id and the name it is given here.
      files: files.filter((f) => f.path !== "plugin.json"),
    };
  },
};
