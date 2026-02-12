import { useEffect, useMemo, useState } from "react";
import { invoke, convertFileSrc } from "@tauri-apps/api/core";
import { confirm } from "@tauri-apps/plugin-dialog";
import { getInputDir, getOutputDir, getLabels, getMode } from "../lib/store";

type Item = { id: number; rel_path: string };
type Page = { items: Item[]; total: number };
type Target = "plate" | "not_plate" | "unknown";

export default function Batch() {
  const inputDir = useMemo(() => getInputDir(), []);
  const outputDir = useMemo(() => getOutputDir(), []);

  const [labels, setLabels] = useState(() => getLabels());
  const [mode, setMode] = useState(() => getMode());

  const [page, setPage] = useState(0);
  const [pageSize, setPageSize] = useState(200);
  const [items, setItems] = useState<Item[]>([]);
  const [total, setTotal] = useState(0);
  const [selected, setSelected] = useState<Set<number>>(new Set());
  const [msg, setMsg] = useState("");
  const [busy, setBusy] = useState(false);

  const load = async () => {
    if (!outputDir) return;
    const res = await invoke<Page>("get_items", {
      outputDir,
      status: "unlabeled",
      page,
      pageSize,
    });
    setItems(res.items);
    setTotal(res.total);
    setSelected(new Set());
  };

  useEffect(() => {
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [page, pageSize]);

  useEffect(() => {
    const onUpd = () => {
      setLabels(getLabels());
      setMode(getMode());
      setMsg("設定を更新しました");
      setTimeout(() => setMsg(""), 800);
    };
    window.addEventListener("np-settings-updated", onUpd);
    return () => window.removeEventListener("np-settings-updated", onUpd);
  }, []);

  const toggle = (id: number) => {
    setSelected((prev) => {
      const n = new Set(prev);
      n.has(id) ? n.delete(id) : n.add(id);
      return n;
    });
  };

  const toggleSelectAllOnPage = () => {
    if (busy) return;
    setSelected((prev) => {
      const allSelected = items.length > 0 && items.every((it) => prev.has(it.id));
      if (allSelected) return new Set();
      return new Set(items.map((it) => it.id));
    });
  };

  const labelOf = (t: Target) =>
    t === "plate" ? labels.plate : t === "not_plate" ? labels.not_plate : labels.unknown;

  const bulkMove = async (target: Target) => {
    if (!inputDir || !outputDir || selected.size === 0 || busy) return;

    const label = labelOf(target);

    let ok = false;
    try {
      ok = await confirm(
        `${selected.size}枚を「${label}」へ${mode === "copy" ? "コピー" : "移動"}します。ほんとうによろしいですか？`,
        { title: "確認", kind: "warning" }
      );
    } catch (e) {
      setMsg(`confirm error: ${String(e)}`);
      return;
    }
    if (!ok) return;

    setBusy(true);
    setMsg("処理中...");
    try {
      const movedIds = new Set(selected);
      const movedCount = movedIds.size;
      await invoke<number>("move_items", {
        args: {
          inputDir,
          outputDir,
          itemIds: Array.from(movedIds),
          target,
          mode,
        },
      });
      setMsg("");
      // Keep current page fixed and do not refill from the next pagination page.
      setItems((prev) => prev.filter((it) => !movedIds.has(it.id)));
      setTotal((prev) => Math.max(0, prev - movedCount));
      setSelected(new Set());
    } catch (e) {
      setMsg(String(e));
    } finally {
      setBusy(false);
    }
  };

  const back = async () => {
    if (!inputDir || !outputDir || busy) return;
    setBusy(true);
    setMsg("戻しています...");
    try {
      await invoke<boolean>("undo_last", { args: { inputDir, outputDir } });
      setMsg("");
      await load();
    } catch (e) {
      setMsg(String(e));
    } finally {
      setBusy(false);
    }
  };

  if (!inputDir || !outputDir) {
    return <div style={{ padding: 16 }}>Homeで input/output を設定してください。</div>;
  }

  const card: React.CSSProperties = {
    border: "1px solid #e6e6e6",
    borderRadius: 12,
    padding: 12,
    background: "#fff",
  };

  const btn: React.CSSProperties = {
    padding: "10px 12px",
    borderRadius: 10,
    border: "1px solid #ddd",
    background: "#f7f7f7",
    cursor: busy ? "not-allowed" : "pointer",
    opacity: busy ? 0.7 : 1,
  };

  const selectBox: React.CSSProperties = {
    padding: "10px 12px",
    borderRadius: 10,
    border: "1px solid #ddd",
    background: "#fff",
    cursor: busy ? "not-allowed" : "pointer",
    opacity: busy ? 0.7 : 1,
  };

  const pageSizeOptions = [200, 300, 400, 500, 600, 700, 800, 900, 1000];
  const lastPage = Math.max(0, Math.ceil(total / pageSize) - 1);
  const allOnPageSelected = items.length > 0 && items.every((it) => selected.has(it.id));

  const paginationItems = useMemo<(number | string)[]>(() => {
    if (lastPage <= 8) {
      return Array.from({ length: lastPage + 1 }, (_, i) => i);
    }

    const pages: (number | string)[] = [0];
    const start = Math.max(1, page - 1);
    const end = Math.min(lastPage - 1, page + 1);

    if (start > 1) pages.push("left-ellipsis");
    for (let p = start; p <= end; p += 1) pages.push(p);
    if (end < lastPage - 1) pages.push("right-ellipsis");
    pages.push(lastPage);

    return pages;
  }, [lastPage, page]);

  useEffect(() => {
    if (page > lastPage) setPage(lastPage);
  }, [lastPage, page]);

  return (
    <div style={{ padding: 16, maxWidth: 980, margin: "0 auto" }}>
      <div style={{ display: "flex", alignItems: "baseline", gap: 10 }}>
        <h2 style={{ margin: "8px 0 10px" }}>Batch Mode</h2>
        <div style={{ color: "#666", fontSize: 13 }}>
          Mode: <b>{mode}</b>
        </div>
      </div>

      <div style={{ marginBottom: 10, color: "#555" }}>
        Remaining (unlabeled): <b>{total}</b> / This page: <b>{items.length}</b> / Selected: <b>{selected.size}</b>
      </div>

      <div style={{ marginBottom: 10, display: "flex", alignItems: "center", gap: 8 }}>
        <span style={{ color: "#555", fontSize: 13 }}>1ページあたり</span>
        <select
          style={selectBox}
          value={pageSize}
          disabled={busy}
          onChange={(e) => {
            setPageSize(Number(e.target.value));
            setPage(0);
          }}
        >
          {pageSizeOptions.map((size) => (
            <option key={size} value={size}>
              {size}
            </option>
          ))}
        </select>
      </div>

      <div style={{ ...card, display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
        <button style={btn} onClick={toggleSelectAllOnPage} disabled={items.length === 0 || busy}>
          {allOnPageSelected ? "このページを全選択解除" : "このページを全選択"}
        </button>
        <button style={btn} onClick={() => bulkMove("plate")} disabled={selected.size === 0 || busy}>
          {labels.plate}
        </button>
        <button style={btn} onClick={() => bulkMove("not_plate")} disabled={selected.size === 0 || busy}>
          {labels.not_plate}
        </button>
        <button style={btn} onClick={() => bulkMove("unknown")} disabled={selected.size === 0 || busy}>
          {labels.unknown}
        </button>
        <button style={btn} onClick={back} disabled={busy}>
          戻る
        </button>

        <div style={{ marginLeft: "auto", color: "#555", fontSize: 13 }}>{msg}</div>
      </div>

      <div style={{ height: 12 }} />

      <div style={{ ...card, height: 560, overflow: "auto", padding: 12 }}>
        <div style={{ display: "grid", gridTemplateColumns: "repeat(5, minmax(0, 1fr))", gap: 10 }}>
          {items.map((it) => {
            const absPath = `${inputDir}\\${it.rel_path.replaceAll("/", "\\")}`;
            const src = convertFileSrc(absPath);
            const checked = selected.has(it.id);

            return (
              <div
                key={it.id}
                onClick={() => !busy && toggle(it.id)}
                style={{
                  cursor: busy ? "default" : "pointer",
                  border: checked ? "1px solid #bcd3ff" : "1px solid #eee",
                  borderRadius: 10,
                  background: checked ? "#f3f7ff" : "#fff",
                  padding: 8,
                  display: "flex",
                  justifyContent: "center",
                }}
              >
                <div style={{ position: "relative", width: 120, height: 80 }}>
                  <input
                    type="checkbox"
                    checked={checked}
                    disabled={busy}
                    onClick={(e) => e.stopPropagation()}
                    onChange={() => toggle(it.id)}
                    style={{ position: "absolute", top: 4, left: 4, zIndex: 1 }}
                  />
                  <div
                    style={{
                      width: 120,
                      height: 80,
                      border: "1px solid #eee",
                      borderRadius: 10,
                      background: "#fafafa",
                      overflow: "hidden",
                    }}
                  >
                    <img
                      loading="lazy"
                      decoding="async"
                      src={src}
                      alt={it.rel_path}
                      style={{ width: "100%", height: "100%", objectFit: "contain", display: "block" }}
                    />
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      </div>

      <div style={{ ...card, marginTop: 12, display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
        <button style={btn} onClick={() => setPage((p) => Math.max(0, p - 1))} disabled={page === 0 || busy}>
          Prev
        </button>
        {paginationItems.map((p, idx) =>
          typeof p === "number" ? (
            <button
              key={p}
              style={{
                ...btn,
                minWidth: 40,
                background: p === page ? "#e9eefc" : btn.background,
                border: p === page ? "1px solid #bcd3ff" : "1px solid #ddd",
              }}
              onClick={() => setPage(p)}
              disabled={busy}
            >
              {p}
            </button>
          ) : (
            <span key={`${p}-${idx}`} style={{ color: "#888", padding: "0 4px" }}>
              ...
            </span>
          )
        )}
        <button style={btn} onClick={() => setPage((p) => Math.min(lastPage, p + 1))} disabled={page >= lastPage || busy}>
          Next
        </button>
        <div style={{ color: "#555", fontSize: 13 }}>
          page: <b>{page}</b> / <b>{lastPage}</b>
        </div>
      </div>
    </div>
  );
}
