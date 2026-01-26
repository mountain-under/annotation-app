// src/lib/store.ts

const KEY_INPUT = "np.inputDir";
const KEY_OUTPUT = "np.outputDir";
const KEY_MODE = "np.mode"; // "move" | "copy"
const KEY_LABELS = "np.labels"; // JSON
const KEY_HOTKEYS = "np.hotkeys"; // JSON
const KEY_OUTPUT_FOLDERS = "np.outputFolders"; // JSON

export type Mode = "move" | "copy";

export type Labels = {
  plate: string;
  not_plate: string;
  unknown: string;
};

export type Hotkeys = {
  plate: string;      // 例 "1"
  not_plate: string;  // 例 "2"
  unknown: string;    // 例 "3"
  back: string;       // 例 "Backspace"
};

export type OutputFolders = {
  plate: string;
  not_plate: string;
  unknown: string;
};

const DEFAULT_LABELS: Labels = {
  plate: "ナンバープレート",
  not_plate: "ナンバープレートではない",
  unknown: "わからない",
};

const DEFAULT_HOTKEYS: Hotkeys = {
  plate: "1",
  not_plate: "2",
  unknown: "3",
  back: "Backspace",
};

const DEFAULT_OUTPUT_FOLDERS: OutputFolders = {
  plate: "plate",
  not_plate: "not_plate",
  unknown: "unknown",
};

// -------- input/output --------
export const getInputDir = () => localStorage.getItem(KEY_INPUT) ?? "";
export const setInputDir = (v: string) => localStorage.setItem(KEY_INPUT, v);

export const getOutputDir = () => localStorage.getItem(KEY_OUTPUT) ?? "";
export const setOutputDir = (v: string) => localStorage.setItem(KEY_OUTPUT, v);

// -------- mode --------
export const getMode = (): Mode => (localStorage.getItem(KEY_MODE) as Mode) ?? "move";
export const setMode = (v: Mode) => localStorage.setItem(KEY_MODE, v);

// -------- labels --------
export const getLabels = (): Labels => {
  try {
    const raw = localStorage.getItem(KEY_LABELS);
    if (!raw) return DEFAULT_LABELS;
    const p = JSON.parse(raw);
    return {
      plate: typeof p.plate === "string" ? p.plate : DEFAULT_LABELS.plate,
      not_plate: typeof p.not_plate === "string" ? p.not_plate : DEFAULT_LABELS.not_plate,
      unknown: typeof p.unknown === "string" ? p.unknown : DEFAULT_LABELS.unknown,
    };
  } catch {
    return DEFAULT_LABELS;
  }
};

export const setLabels = (v: Labels) => {
  localStorage.setItem(KEY_LABELS, JSON.stringify(v));
};

// -------- hotkeys --------
export const getHotkeys = (): Hotkeys => {
  try {
    const raw = localStorage.getItem(KEY_HOTKEYS);
    if (!raw) return DEFAULT_HOTKEYS;
    const p = JSON.parse(raw);
    return {
      plate: typeof p.plate === "string" ? p.plate : DEFAULT_HOTKEYS.plate,
      not_plate: typeof p.not_plate === "string" ? p.not_plate : DEFAULT_HOTKEYS.not_plate,
      unknown: typeof p.unknown === "string" ? p.unknown : DEFAULT_HOTKEYS.unknown,
      back: typeof p.back === "string" ? p.back : DEFAULT_HOTKEYS.back,
    };
  } catch {
    return DEFAULT_HOTKEYS;
  }
};

export const setHotkeys = (v: Hotkeys) => {
  localStorage.setItem(KEY_HOTKEYS, JSON.stringify(v));
};

// -------- output folders --------
export const getOutputFolders = (): OutputFolders => {
  try {
    const raw = localStorage.getItem(KEY_OUTPUT_FOLDERS);
    if (!raw) return DEFAULT_OUTPUT_FOLDERS;
    const p = JSON.parse(raw);
    return {
      plate: typeof p.plate === "string" ? p.plate : DEFAULT_OUTPUT_FOLDERS.plate,
      not_plate: typeof p.not_plate === "string" ? p.not_plate : DEFAULT_OUTPUT_FOLDERS.not_plate,
      unknown: typeof p.unknown === "string" ? p.unknown : DEFAULT_OUTPUT_FOLDERS.unknown,
    };
  } catch {
    return DEFAULT_OUTPUT_FOLDERS;
  }
};

export const setOutputFolders = (v: OutputFolders) => {
  localStorage.setItem(KEY_OUTPUT_FOLDERS, JSON.stringify(v));
};
