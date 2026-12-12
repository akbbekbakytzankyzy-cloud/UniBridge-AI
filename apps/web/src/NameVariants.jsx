import React, { useEffect, useState } from "react";
import { api } from "./api.js";
import { useI18n } from "./i18n.jsx";

// Spellings of the teacher's own name kept on the profile. The list helps find
// publications; nothing is merged or changed automatically.
export default function NameVariants({ onChanged = () => {} }) {
  const { t } = useI18n();
  const [variants, setVariants] = useState([]);
  const [value, setValue] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function load() {
    try {
      setVariants((await api("/faculty/name-variants")).variants);
    } catch (e) {
      setError(e.message);
    }
  }
  useEffect(() => {
    load();
  }, []);

  async function add(e) {
    e.preventDefault();
    const text = value.trim();
    if (!text) return;
    setBusy(true);
    setError("");
    try {
      await api("/faculty/name-variants", { variant: text });
      setValue("");
      await load();
      onChanged();
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  async function remove(id) {
    setBusy(true);
    setError("");
    try {
      await api("/faculty/name-variants/" + id, undefined, "DELETE");
      await load();
      onChanged();
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="panel">
      <h2>{t("Spellings of my name")}</h2>
      <p className="muted">
        {t("Add every spelling you use: Latin, Cyrillic, transliterations. It helps find your publications. Nothing is merged automatically.")}
      </p>
      {error && <p className="error" role="alert">{error}</p>}
      {variants.length === 0 ? (
        <p className="muted">{t("No spellings saved yet.")}</p>
      ) : (
        <ul>
          {variants.map((v) => (
            <li key={v.id}>
              {v.variant}{" "}
              <button type="button" className="text-button" disabled={busy} onClick={() => remove(v.id)}>
                {t("Remove")}
              </button>
            </li>
          ))}
        </ul>
      )}
      <form onSubmit={add} className="name-variant-form">
        <label>
          {t("New spelling")}
          <input value={value} maxLength={200} onChange={(e) => setValue(e.target.value)} disabled={busy} />
        </label>
        <button type="submit" className="secondary" disabled={busy || !value.trim()}>
          {t("Add spelling")}
        </button>
      </form>
    </section>
  );
}
