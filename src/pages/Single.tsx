import { useEffect, useMemo, useState } from "react";
import { invoke, convertFileSrc } from "@tauri-apps/api/core";
import { getInputDir, getOutputDir, getLabels, getMode, getHotkeys } from "../lib/store";

type Item = { id: number; rel_path: string };
type Page = { items: Item[]; total: number };

type Target = "plate" | "not_plate" | "unknown";

export default function Single() {
  const inputDir = useMemo(() => getInputDir(), []);
  const outputDir = useMemo(() => getOutputDir(), []);

  // 設定は「作業中にも変えられる」ので state に保持し、イベントで再読込
  const [labels, setLabels] = useState(() => getLabels());
  const [mode, setMode] = useState(() => getMode());
  const [hotkeys, setHotkeys] = useState(() => getHotkeys());

  const [page] = useState(0);
  const [pageSize] = useState(1);
  const [items, setItems] = useState<Item[]>([]);
  const [total, setTotal] = useState(0);
  const [msg, setMsg] = useState("");
  const [busy, setBusy] = useState(false);

  const cur = items[0];

  const absPath = useMemo(() => {
    if (!cur || !inputDir) return null;
    const relWin = cur.rel_path.replaceAll("/", "\\");
    return `${inputDir}\\${relWin}`;
  }, [cur, inputDir]);

  const imgSrc = useMemo(() => (absPath ? convertFileSrc(absPath) : null), [absPath]);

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
  };

  useEffect(() => {
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Home の「設定確定」ボタンで投げるイベントを拾って再読込
  useEffect(() => {
    const onUpd = () => {
      setLabels(getLabels());
      setMode(getMode());
      setHotkeys(getHotkeys());
      setMsg("設定を更新しました");
      setTimeout(() => setMsg(""), 800);
    };
    window.addEventListener("np-settings-updated", onUpd);
    return () => window.removeEventListener("np-settings-updated", onUpd);
  }, []);

  const move = async (target: Target) => {
    if (!inputDir || !outputDir || !cur || busy) return;
    setBusy(true);
    setMsg("処理中...");
    try {
      await invoke<number>("move_items", {
        args: { inputDir, outputDir, itemIds: [cur.id], target, mode },
      });
      setMsg("");
      await load();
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

  // キー入力：設定でカスタム可能
  useEffect(() => {
    const norm = (s: string) => (s ?? "").trim().toLowerCase();

    const onKey = (e: KeyboardEvent) => {
      if (busy) return;

      const key = (e.key ?? "").toLowerCase();

      // back は Backspace を想定。カスタムしても一致すればOK
      if (norm(hotkeys.back) && key === norm(hotkeys.back)) {
        e.preventDefault(); // Backspace は戻る挙動（ブラウザ履歴等）を抑制
        back();
        return;
      }

      if (norm(hotkeys.plate) && key === norm(hotkeys.plate)) return void move("plate");
      if (norm(hotkeys.not_plate) && key === norm(hotkeys.not_plate)) return void move("not_plate");
      if (norm(hotkeys.unknown) && key === norm(hotkeys.unknown)) return void move("unknown");
    };

    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [busy, hotkeys, cur, inputDir, outputDir, mode]);

  if (!inputDir || !outputDir) {
    return <div style={{ padding: 16 }}>Homeで input/output フォルダを設定してください。</div>;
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

  const hk = (s: string) => (s?.trim() ? `(${s.trim()})` : "");

  return (
    <div
      style={{
        padding: 16,
        height: "calc(100vh - 32px)",
        display: "flex",
        flexDirection: "column",
        maxWidth: 980,
        margin: "0 auto",
      }}
    >
      <div style={{ display: "flex", alignItems: "baseline", gap: 10 }}>
        <h2 style={{ margin: "8px 0 10px" }}>Single Mode</h2>
        <div style={{ color: "#666", fontSize: 13 }}>
          Mode: <b>{mode}</b>
        </div>
      </div>

      <div style={{ marginBottom: 10, color: "#555" }}>
        Remaining (unlabeled): <b>{total}</b>
      </div>

      {/* 画像領域（flex:1） */}
      <div style={{ ...card, flex: 1, display: "flex", flexDirection: "column", overflow: "hidden" }}>
        <div style={{ wordBreak: "break-all", color: "#444", fontSize: 13 }}>
          {cur ? cur.rel_path : "unlabeled が空です"}
        </div>

        <div
          style={{
            marginTop: 10,
            flex: 1,
            borderRadius: 10,
            border: "1px solid #eee",
            background: "#fafafa",
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            overflow: "hidden",
          }}
        >
          {cur && imgSrc ? (
            <img
              src={imgSrc}
              alt={cur.rel_path}
              style={{ maxWidth: "100%", maxHeight: "100%", objectFit: "contain", display: "block" }}
              onError={() => setMsg(`image load failed: ${absPath ?? "(null)"}`)}
            />
          ) : (
            <div style={{ color: "#777", fontSize: 13 }}>画像がありません</div>
          )}
        </div>
      </div>

      {/* 操作バー（固定） */}
      <div style={{ ...card, marginTop: 12, display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
        <button style={btn} onClick={() => move("plate")} disabled={!cur || busy}>
          {labels.plate} {hk(hotkeys.plate)}
        </button>
        <button style={btn} onClick={() => move("not_plate")} disabled={!cur || busy}>
          {labels.not_plate} {hk(hotkeys.not_plate)}
        </button>
        <button style={btn} onClick={() => move("unknown")} disabled={!cur || busy}>
          {labels.unknown} {hk(hotkeys.unknown)}
        </button>
        <button style={btn} onClick={back} disabled={busy}>
          戻る {hk(hotkeys.back)}
        </button>

        <div style={{ marginLeft: "auto", color: "#555", fontSize: 13 }}>{msg}</div>
      </div>
    </div>
  );
}
