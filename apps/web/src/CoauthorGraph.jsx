import React, { useEffect, useRef, useState } from "react";
import { api } from "./api.js";
import { useI18n } from "./i18n.jsx";

// Co-author graph of the teacher's own publication list. vis-network is loaded
// only when the graph is opened, so the publications page stays light.
// Clicking a co-author (a dot or a name below) calls onSelectPerson with that
// node, so the page can filter the publication list to their works.
export default function CoauthorGraph({ onSelectPerson }) {
  const { t } = useI18n();
  const container = useRef(null);
  const [open, setOpen] = useState(false);
  const [graph, setGraph] = useState(null);
  const [error, setError] = useState("");
  // The graph draws once; read the latest callback through a ref.
  const selectRef = useRef(onSelectPerson);
  selectRef.current = onSelectPerson;

  // Fetch once; reopening reuses the loaded data.
  useEffect(() => {
    if (!open || graph) return undefined;
    let cancelled = false;
    api("/faculty/coauthors")
      .then((data) => {
        if (!cancelled) setGraph(data);
      })
      .catch((err) => {
        if (!cancelled) setError(err.message);
      });
    return () => {
      cancelled = true;
    };
  }, [open, graph]);

  // Draw once the data and the container are both on the page.
  useEffect(() => {
    if (!open || !graph || !graph.nodes.length || !container.current) return undefined;
    let network = null;
    let cancelled = false;
    import("vis-network/standalone")
      .then(({ Network, DataSet }) => {
        if (cancelled || !container.current) return;
        const nodes = new DataSet(
          graph.nodes.map((n) => ({ id: n.id, label: n.label, value: n.count, title: `${n.label}: ${n.count}` })),
        );
        const edges = new DataSet(
          graph.edges.map((e) => ({ from: e.from, to: e.to, value: e.weight, title: `${e.weight}` })),
        );
        network = new Network(
          container.current,
          { nodes, edges },
          {
            nodes: { shape: "dot", scaling: { min: 6, max: 26 }, font: { size: 13 } },
            edges: { color: { color: "#9aa7c2", highlight: "#2b5bd7" }, scaling: { min: 1, max: 6 } },
            physics: { stabilization: { iterations: 150 } },
            interaction: { hover: true },
          },
        );
        network.on("click", (params) => {
          const node = graph.nodes.find((n) => n.id === params.nodes[0]);
          if (node && selectRef.current) selectRef.current(node);
        });
      })
      .catch((err) => {
        if (!cancelled) setError(err.message);
      });
    return () => {
      cancelled = true;
      if (network) network.destroy();
    };
  }, [open, graph]);

  return (
    <section className="panel">
      <h2>{t("Co-author graph")}</h2>
      <p className="muted">
        {t("Co-authors from your publication list. Lines show shared works.")}
      </p>
      <button type="button" className="secondary" onClick={() => setOpen((v) => !v)}>
        {open ? t("Hide co-author graph") : t("Show co-author graph")}
      </button>
      {error && <p className="error" role="alert">{error}</p>}
      {open && graph && graph.nodes.length === 0 && (
        <p className="muted">{t("Add publications with author names to see the graph.")}</p>
      )}
      {open && graph && graph.nodes.length > 0 && (
        <>
          <p className="muted">
            {graph.nodes.length} {t("co-authors")} · {graph.edges.length} {t("links")}
          </p>
          <div
            ref={container}
            role="img"
            aria-label={t("Co-author graph")}
            style={{ height: 420, border: "1px solid var(--line, #d9dee9)", borderRadius: 8 }}
          />
          <div className="nav-row">
            <span className="muted">{t("Select a co-author to see their works:")}</span>
            {graph.nodes.map((n) => (
              <button
                key={n.id}
                type="button"
                className="text-button nav-link"
                onClick={() => onSelectPerson?.(n)}
              >
                {n.label} ({n.count})
              </button>
            ))}
          </div>
        </>
      )}
    </section>
  );
}
