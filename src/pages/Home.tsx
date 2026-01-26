import { useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { open } from "@tauri-apps/plugin-dialog";
import {
  getInputDir, getOutputDir, setInputDir, setOutputDir,
  getMode, setMode, getLabels, setLabels,
  getOutputFolders, setOutputFolders,
  getHotkeys, setHotkeys,
  Mode, Labels, OutputFolders, Hotkeys
} from "../lib/store";

function sanitizeFolderName(s: string) {
  const t = (s ?? "").trim();
  // Windows 的に危険なものを最小限ブロック（\ / : * ? " < > |）
  if (!t) return { ok: false as const, msg: "フォルダ名が空です" };
  if (/[\\\/:\*\?"<>|]/.test(t)) return { ok: false as const, msg: "フォルダ名に使用できない文字が含まれています（\\ / : * ? \" < > |）" };
  if (t === ".np_annotator") return { ok: false as const, msg: ".np_annotator は予約名です" };
  return { ok: true as const, value: t };
}

export default function Home() {
  const [inputDir, setInputDirState] = useState(() => getInputDir());
  const [outputDir, setOutputDirState] = useState(() => getOutputDir());
  const [mode, setModeState] = useState<Mode>(() => getMode());
  const [labels, setLabelsState] = useState<Labels>(() => getLabels());
  const [folders, setFoldersState] = useState<OutputFolders>(() => getOutputFolders());
  const [hotkeys, setHotkeysState] = useState<Hotkeys>(() => getHotkeys());
  const [msg, setMsg] = useState("");

  const pickDir = async (setter: (v: string) => void) => {
    const dir = await open({ directory: true, multiple: false });
    if (typeof dir === "string") setter(dir);
  };

  const validateFolders = (): { ok: true; value: OutputFolders } | { ok: false; msg: string } => {
    const a = sanitizeFolderName(folders.plate);
    if (!a.ok) return { ok: false, msg: `plate: ${a.msg}` };
    const b = sanitizeFolderName(folders.not_plate);
    if (!b.ok) return { ok: false, msg: `not_plate: ${b.msg}` };
    const c = sanitizeFolderName(folders.unknown);
    if (!c.ok) return { ok: false, msg: `unknown: ${c.msg}` };

    // 重複チェック
    const set = new Set([a.value, b.value, c.value]);
    if (set.size !== 3) return { ok: false, msg: "出力フォルダ名が重複しています（3つとも別名にしてください）" };

    return { ok: true, value: { plate: a.value, not_plate: b.value, unknown: c.value } };
  };

  // 1) 準備：保存 + Rust側設定保存 + スキャン
  const prepare = async () => {
    if (!inputDir || !outputDir) return;

    const vf = validateFolders();
    if (!vf.ok) {
      setMsg(vf.msg);
      return;
    }

    setMsg("scanning...");
    try {
      // localStorageへ保存（次回起動時も復元）
      setInputDir(inputDir);
      setOutputDir(outputDir);
      setMode(mode);
      setLabels(labels);
      setOutputFolders(vf.value);
      setHotkeys(hotkeys);

      // Rust側へ folders を保存（camelCaseに変換して渡すのが重要）
      await invoke<void>("save_settings", {
        args: {
          outputDir,
          folders: {
            plate: vf.value.plate,
            notPlate: vf.value.not_plate, // ★ここが重要（missing notPlate を潰す）
            unknown: vf.value.unknown,
          },
        },
      });

      // 作業中画面へ反映（Single/Batch 側が購読）
      window.dispatchEvent(new Event("np-settings-updated"));

      // スキャン（DBへ登録）
      const inserted = await invoke<number>("scan_index", {
        args: { inputDir, outputDir },
      });

      setMsg(`準備完了：新規登録 ${inserted} 件`);
    } catch (e) {
      setMsg(String(e));
    }
  };

  // 2) 設定確定（作業中反映）：ホットキーのみ即時反映（Rust呼び出し無し）
  const applyHotkeysOnly = () => {
    if (!inputDir || !outputDir) return;
    try {
      setHotkeys(hotkeys);
      window.dispatchEvent(new Event("np-settings-updated"));
      setMsg("ホットキーを反映しました（作業中に有効）");
    } catch (e) {
      setMsg(String(e));
    }
  };

  const card: React.CSSProperties = {
    border: "1px solid #e6e6e6",
    borderRadius: 12,
    padding: 16,
    background: "#fff",
  };

  const labelStyle: React.CSSProperties = { fontSize: 13, color: "#555", marginBottom: 6 };
  const inputStyle: React.CSSProperties = {
    width: "100%",
    padding: "10px 12px",
    border: "1px solid #ddd",
    borderRadius: 10,
    outline: "none",
  };

  const btn: React.CSSProperties = {
    padding: "10px 12px",
    borderRadius: 10,
    border: "1px solid #ddd",
    background: "#f7f7f7",
    cursor: "pointer",
  };

  return (
    <div style={{ padding: 16, maxWidth: 920, margin: "0 auto" }}>
      <h2 style={{ margin: "8px 0 14px" }}>Home</h2>

      <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 12 }}>
        <div style={card}>
          <div style={labelStyle}>入力フォルダ（元データ）</div>
          <div style={{ display: "flex", gap: 8 }}>
            <input style={inputStyle} value={inputDir} readOnly />
            <button style={btn} onClick={() => pickDir(setInputDirState)}>選択</button>
          </div>
        </div>

        <div style={card}>
          <div style={labelStyle}>出力フォルダ（分類結果 + DB）</div>
          <div style={{ display: "flex", gap: 8 }}>
            <input style={inputStyle} value={outputDir} readOnly />
            <button style={btn} onClick={() => pickDir(setOutputDirState)}>選択</button>
          </div>
        </div>
      </div>

      <div style={{ height: 12 }} />

      <div style={card}>
        <div style={{ display: "grid", gridTemplateColumns: "1fr", gap: 14 }}>
          {/* mode */}
          <div>
            <div style={labelStyle}>動作モード</div>
            <div style={{ display: "flex", gap: 14, flexWrap: "wrap" }}>
              <label style={{ display: "flex", gap: 6, alignItems: "center" }}>
                <input type="radio" checked={mode === "move"} onChange={() => setModeState("move")} />
                move（移動）
              </label>
              <label style={{ display: "flex", gap: 6, alignItems: "center" }}>
                <input type="radio" checked={mode === "copy"} onChange={() => setModeState("copy")} />
                copy（コピー）
              </label>
            </div>
          </div>

          {/* labels */}
          <div>
            <div style={labelStyle}>分類ボタンの表示名（UI 表示のみ）</div>
            <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr 1fr", gap: 8 }}>
              <input
                style={inputStyle}
                value={labels.plate}
                onChange={(e) => setLabelsState({ ...labels, plate: e.target.value })}
              />
              <input
                style={inputStyle}
                value={labels.not_plate}
                onChange={(e) => setLabelsState({ ...labels, not_plate: e.target.value })}
              />
              <input
                style={inputStyle}
                value={labels.unknown}
                onChange={(e) => setLabelsState({ ...labels, unknown: e.target.value })}
              />
            </div>
          </div>

          {/* output folders */}
          <div>
            <div style={labelStyle}>出力フォルダ名（実際に作成されるフォルダ名）</div>
            <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr 1fr", gap: 8 }}>
              <input
                style={inputStyle}
                value={folders.plate}
                onChange={(e) => setFoldersState({ ...folders, plate: e.target.value })}
                placeholder="plate"
              />
              <input
                style={inputStyle}
                value={folders.not_plate}
                onChange={(e) => setFoldersState({ ...folders, not_plate: e.target.value })}
                placeholder="not_plate"
              />
              <input
                style={inputStyle}
                value={folders.unknown}
                onChange={(e) => setFoldersState({ ...folders, unknown: e.target.value })}
                placeholder="unknown"
              />
            </div>
            <div style={{ marginTop: 6, color: "#666", fontSize: 12 }}>
              例：positive / negative / unsure など。3つは必ず別名にしてください。
            </div>
          </div>

          {/* hotkeys */}
          <div>
            <div style={labelStyle}>Single のキー割り当て（作業中に変更可）</div>
            <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr 1fr 1fr", gap: 8 }}>
              <input
                style={inputStyle}
                value={hotkeys.plate}
                onChange={(e) => setHotkeysState({ ...hotkeys, plate: e.target.value })}
                placeholder="1"
              />
              <input
                style={inputStyle}
                value={hotkeys.not_plate}
                onChange={(e) => setHotkeysState({ ...hotkeys, not_plate: e.target.value })}
                placeholder="2"
              />
              <input
                style={inputStyle}
                value={hotkeys.unknown}
                onChange={(e) => setHotkeysState({ ...hotkeys, unknown: e.target.value })}
                placeholder="3"
              />
              <input
                style={inputStyle}
                value={hotkeys.back}
                onChange={(e) => setHotkeysState({ ...hotkeys, back: e.target.value })}
                placeholder="Backspace"
              />
            </div>
            <div style={{ marginTop: 6, color: "#666", fontSize: 12 }}>
              Backspace はブラウザ挙動を抑制して「戻る」に割り当てています。
            </div>
          </div>

          <div style={{ color: "#666", fontSize: 13, lineHeight: 1.6 }}>
            「準備（保存＋スキャン）」は、入力フォルダを走査して画像一覧をDBに登録します。<br />
            「キー確定（作業中反映）」は、ホットキーだけを即時反映します（出力フォルダ等は固定運用が安全です）。
          </div>

          <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
            <button
              style={{ ...btn, background: "#1f2937", color: "#fff", borderColor: "#1f2937" }}
              onClick={prepare}
              disabled={!inputDir || !outputDir}
            >
              準備（保存＋スキャン）
            </button>

            <button
              style={{ ...btn, background: "#0b5", color: "#fff", borderColor: "#0b5" }}
              onClick={applyHotkeysOnly}
              disabled={!inputDir || !outputDir}
            >
              キー確定（作業中反映）
            </button>

            <div style={{ color: "#555" }}>{msg}</div>
          </div>
        </div>
      </div>
    </div>
  );
}
