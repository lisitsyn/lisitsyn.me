import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync } from "node:fs";
import { facesFrom } from "../assets/js/world/faces.js";
import { packFaces, packedModule } from "../tools/pack_models.mjs";

const JS = new URL("../assets/js/", import.meta.url);

test("faces come back from the packed texts as they were, short numbers and long, list by list", () => {
  const lists = [
    [[0, 0, 0, 0, 1.25, -0.01, 0, 1.25, 384, -384], [63, 1.25, 384, -384, 0, 0, 0, 0.22, 0.23, -0.23, 20.25, -20.25, 9999.99]],
    [[7, 1.25, -0.01, 0, 0, 0, 0, 0, 0, 0.01]],
  ];
  const next = facesFrom(...packFaces(lists));
  lists.forEach((faces) => { assert.deepEqual(next(faces.length), faces); });
});

test("every file of models is the same packed as written", async () => {
  const files = readdirSync(JS, { recursive: true }).filter((name) => name.endsWith("models.js"));
  assert.ok(files.length > 10);
  for (const file of files) {
    const [[name, models]] = Object.entries(await import(new URL(file, JS)));
    const code = packedModule(name, models);
    assert.match(code, /next\(\d+\)/, `${file}: has no faces packed`);
    const body = code.replace(/^import .*\n/, "").replace("export const", "const");
    const back = new Function("facesFrom", `${body}return ${name};`)(facesFrom);
    /* JSON has no -0, which comes back as 0. */
    assert.deepEqual(back, JSON.parse(JSON.stringify(models)), file);
  }
});
