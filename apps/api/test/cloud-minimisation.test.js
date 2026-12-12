import test from "node:test";
import assert from "node:assert/strict";
import { runAutomatic } from "../src/ai-client.js";
import { columnPromptText } from "../src/field-mapping.js";

test("cloud gets the minimised text; local attempts and the local fallback get the complete text", async () => {
  const seen = [];
  const json = async ({ provider, user }) => {
    seen.push({ provider, user });
    if (provider === "cloud") throw new Error("OpenRouter timed out");
    return { ok: true };
  };
  const out = await runAutomatic(json, {
    cloudAvailable: true,
    cloudConsent: true,
    cloudModel: "cloud-model",
    localModel: "local-model",
    localFallback: "local-small",
    user: "MINIMAL",
    localUser: "COMPLETE",
  });
  assert.deepEqual(seen, [
    { provider: "cloud", user: "MINIMAL" },
    { provider: "local", user: "COMPLETE" },
  ]);
  assert.equal(out.provider, "local");
});

test("without localUser every attempt receives the same user text", async () => {
  const seen = [];
  await runAutomatic(async ({ user }) => { seen.push(user); return {}; }, {
    cloudAvailable: true,
    cloudConsent: true,
    cloudModel: "cloud-model",
    localModel: "local-model",
    user: "SAME",
  });
  assert.deepEqual(seen, ["SAME"]);
});

test("cloud column text keeps headers and drops examples for private columns only", () => {
  const columns = ["ФИО", "Телефон", "Дата приёма", "Кафедра", "Публикации", "E-mail"];
  const samples = {
    "ФИО": "Иванов И.И.",
    "Телефон": "+7 777 000 00 00",
    "Дата приёма": "2019-09-01",
    "Кафедра": "Информатика",
    "Публикации": "12",
    "E-mail": "a@b.kz",
  };
  const cloud = columnPromptText(columns, samples, { minimise: true });
  const complete = columnPromptText(columns, samples);

  assert.match(cloud, /^ФИО \(example: Иванов И\.И\.\)$/m);
  assert.match(cloud, /^Публикации \(example: 12\)$/m);
  for (const header of ["Телефон", "Дата приёма", "Кафедра", "E-mail"]) {
    assert.match(cloud, new RegExp(`^${header}$`, "m"));
  }
  assert.doesNotMatch(cloud, /777|2019-09-01|Информатика|a@b\.kz/);

  assert.match(complete, /Телефон \(example: \+7 777 000 00 00\)/);
  assert.match(complete, /Кафедра \(example: Информатика\)/);
});

test("columns without samples are listed by header only", () => {
  assert.equal(columnPromptText(["Имя", "Телефон"], {}, { minimise: true }), "Имя\nТелефон");
});
