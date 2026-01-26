#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use anyhow::Result;
use chrono::Utc;
use image::imageops::FilterType;
use image::GenericImageView;
use rusqlite::{params, Connection, OptionalExtension};
use serde::{Deserialize, Serialize};
use sha1::{Digest, Sha1};
use std::fs;
use std::path::{Path, PathBuf};
use walkdir::WalkDir;

/* =========================
   DB models
   ========================= */

#[derive(Serialize)]
struct Item {
  id: i64,
  rel_path: String, // input_dir からの相対（/区切りで保存）
}

#[derive(Serialize)]
struct Page {
  items: Vec<Item>,
  total: i64,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct ScanArgs {
  input_dir: String,
  output_dir: String,
}

/* =========================
   Paths
   ========================= */

fn annot_dir(output_dir: &Path) -> PathBuf {
  output_dir.join(".np_annotator")
}
fn db_path(output_dir: &Path) -> PathBuf {
  annot_dir(output_dir).join("index.sqlite")
}
fn thumbs_dir(output_dir: &Path) -> PathBuf {
  annot_dir(output_dir).join("thumbs")
}

/* =========================
   Settings (output folder names)
   - Rust側も camelCase に揃える（notPlate）
   - 互換のため not_plate を alias で受ける
   ========================= */

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct FolderNames {
  plate: String,

  // 旧JSON（not_plate）互換
  #[serde(alias = "not_plate")]
  not_plate_compat: Option<String>,

  // 新JSON（notPlate）
  #[serde(default)]
  not_plate: String, // ここは内部用の一時受け（後で正規化する）
  unknown: String,
}

impl FolderNames {
  fn normalize(mut self) -> NormalizedFolderNames {
    // 優先順位: notPlate (not_plate) > not_plate (alias) > default
    let not_plate = if !self.not_plate.trim().is_empty() {
      self.not_plate
    } else if let Some(v) = self.not_plate_compat.take() {
      v
    } else {
      "not_plate".to_string()
    };

    NormalizedFolderNames {
      plate: if self.plate.trim().is_empty() { "plate".to_string() } else { self.plate },
      not_plate,
      unknown: if self.unknown.trim().is_empty() { "unknown".to_string() } else { self.unknown },
    }
  }
}

// 実際にアプリ内で使うのは常にこの形（snake_case フィールド名だが、JSONとは無関係）
#[derive(Debug, Clone, Serialize, Deserialize)]
struct NormalizedFolderNames {
  plate: String,
  not_plate: String,
  unknown: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct Settings {
  folders: FolderNames,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
struct NormalizedSettings {
  folders: NormalizedFolderNames,
}

fn settings_path(output_dir: &Path) -> PathBuf {
  annot_dir(output_dir).join("settings.json")
}

fn default_settings() -> NormalizedSettings {
  NormalizedSettings {
    folders: NormalizedFolderNames {
      plate: "plate".to_string(),
      not_plate: "not_plate".to_string(),
      unknown: "unknown".to_string(),
    },
  }
}

fn read_settings(output_dir: &Path) -> NormalizedSettings {
  let p = settings_path(output_dir);

  match fs::read_to_string(&p) {
    Ok(s) => match serde_json::from_str::<Settings>(&s) {
      Ok(v) => NormalizedSettings {
        folders: v.folders.normalize(),
      },
      Err(e) => {
        eprintln!("settings.json parse error: {} ({})", e, p.display());
        default_settings()
      }
    },
    Err(_) => default_settings(),
  }
}

fn write_settings(output_dir: &Path, settings: &NormalizedSettings) -> Result<()> {
  fs::create_dir_all(annot_dir(output_dir))?;
  let p = settings_path(output_dir);

  // JSONは camelCase で出したいので、出力用の形を作る
  #[derive(Serialize)]
  #[serde(rename_all = "camelCase")]
  struct SettingsOut<'a> {
    folders: FolderOut<'a>,
  }
  #[derive(Serialize)]
  #[serde(rename_all = "camelCase")]
  struct FolderOut<'a> {
    plate: &'a str,
    not_plate: &'a str, // serialize の rename_all で notPlate になる
    unknown: &'a str,
  }

  let out = SettingsOut {
    folders: FolderOut {
      plate: settings.folders.plate.as_str(),
      not_plate: settings.folders.not_plate.as_str(),
      unknown: settings.folders.unknown.as_str(),
    },
  };

  let json = serde_json::to_string_pretty(&out)?;
  fs::write(p, json)?;
  Ok(())
}

fn folder_for_status<'a>(settings: &'a NormalizedSettings, status: &str) -> Option<&'a str> {
  match status {
    "plate" => Some(settings.folders.plate.as_str()),
    "not_plate" => Some(settings.folders.not_plate.as_str()),
    "unknown" => Some(settings.folders.unknown.as_str()),
    _ => None,
  }
}

/* =========================
   FS init
   ========================= */

fn ensure_output_dirs(output_dir: &Path) -> Result<()> {
  let settings = read_settings(output_dir);

  fs::create_dir_all(output_dir.join(&settings.folders.plate))?;
  fs::create_dir_all(output_dir.join(&settings.folders.not_plate))?;
  fs::create_dir_all(output_dir.join(&settings.folders.unknown))?;

  fs::create_dir_all(thumbs_dir(output_dir))?;
  fs::create_dir_all(annot_dir(output_dir))?;
  Ok(())
}

fn open_db(output_dir: &Path) -> Result<Connection> {
  ensure_output_dirs(output_dir)?;
  let conn = Connection::open(db_path(output_dir))?;

  conn.execute_batch(
    r#"
    PRAGMA journal_mode=WAL;
    PRAGMA synchronous=NORMAL;

    CREATE TABLE IF NOT EXISTS items (
      id        INTEGER PRIMARY KEY AUTOINCREMENT,
      rel_path  TEXT NOT NULL UNIQUE,
      status    TEXT NOT NULL DEFAULT 'unlabeled'  -- unlabeled/plate/not_plate/unknown
    );

    CREATE TABLE IF NOT EXISTS ops (
      id           INTEGER PRIMARY KEY AUTOINCREMENT,
      at_unix      INTEGER NOT NULL,
      from_stat    TEXT NOT NULL,
      to_stat      TEXT NOT NULL,
      rel_path     TEXT NOT NULL,
      action       TEXT NOT NULL DEFAULT 'move',
      dst_rel_path TEXT NOT NULL DEFAULT ''
    );

    CREATE INDEX IF NOT EXISTS idx_items_status_id ON items(status, id);
    "#,
  )?;

  // 旧DB向けマイグレーション（失敗は無視）
  let _ = conn.execute("ALTER TABLE ops ADD COLUMN action TEXT NOT NULL DEFAULT 'move'", []);
  let _ = conn.execute("ALTER TABLE ops ADD COLUMN dst_rel_path TEXT NOT NULL DEFAULT ''", []);

  Ok(conn)
}

fn is_image_file(p: &Path) -> bool {
  match p.extension().and_then(|s| s.to_str()).map(|s| s.to_ascii_lowercase()) {
    Some(ext) if ext == "jpg" || ext == "jpeg" || ext == "png" => true,
    _ => false,
  }
}

/* =========================
   Settings command (Home の 準備ボタンから呼ぶ)
   - JSON入力は camelCase（notPlate）を期待
   - 互換として not_plate も alias で受ける
   ========================= */

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct SaveSettingsArgs {
  output_dir: String,

  // Home から { plate, notPlate, unknown } が来る想定
  // ただし alias で not_plate も受けられるようにしている
  folders: SaveFoldersIn,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
struct SaveFoldersIn {
  plate: String,

  // notPlate を受ける
  #[serde(default)]
  not_plate: String,

  // 旧 not_plate を受ける（念のため）
  #[serde(alias = "not_plate")]
  #[serde(default)]
  not_plate_alias: String,

  unknown: String,
}

impl SaveFoldersIn {
  fn normalize(self) -> NormalizedFolderNames {
    let not_plate = if !self.not_plate.trim().is_empty() {
      self.not_plate
    } else if !self.not_plate_alias.trim().is_empty() {
      self.not_plate_alias
    } else {
      "not_plate".to_string()
    };

    NormalizedFolderNames {
      plate: if self.plate.trim().is_empty() { "plate".to_string() } else { self.plate },
      not_plate,
      unknown: if self.unknown.trim().is_empty() { "unknown".to_string() } else { self.unknown },
    }
  }
}

#[tauri::command]
fn save_settings(args: SaveSettingsArgs) -> Result<(), String> {
  let output_dir = PathBuf::from(args.output_dir);
  if !output_dir.exists() {
    fs::create_dir_all(&output_dir).map_err(|e| e.to_string())?;
  }

  let settings = NormalizedSettings {
    folders: args.folders.normalize(),
  };

  write_settings(&output_dir, &settings).map_err(|e| e.to_string())?;
  ensure_output_dirs(&output_dir).map_err(|e| e.to_string())?;
  Ok(())
}

/* =========================
   Thumbnail (optional)
   ========================= */

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct ThumbArgs {
  input_dir: String,
  output_dir: String,
  rel_path: String,
  max_size: Option<u32>, // 省略時 256
}

fn thumb_file(output_dir: &Path, rel_path: &str) -> PathBuf {
  let mut hasher = Sha1::new();
  hasher.update(rel_path.as_bytes());
  let hex_hash = hex::encode(hasher.finalize());

  let sub = &hex_hash[0..2];
  thumbs_dir(output_dir).join(sub).join(format!("{}.png", hex_hash))
}

fn ensure_thumb_exists(input_dir: &Path, output_dir: &Path, rel_path: &str, max_size: u32) -> Result<PathBuf> {
  let thumb = thumb_file(output_dir, rel_path);
  if thumb.exists() {
    return Ok(thumb);
  }
  if let Some(parent) = thumb.parent() {
    fs::create_dir_all(parent)?;
  }

  let src = input_dir.join(rel_path.replace('/', "\\"));
  if !src.exists() {
    anyhow::bail!("source image not found: {}", src.display());
  }

  let img = image::open(&src)?;
  let (w, h) = img.dimensions();
  let max_dim = max_size.max(32);

  let (nw, nh) = if w >= h {
    let nw = max_dim;
    let nh = (h as f32 * (max_dim as f32 / w as f32)).round().max(1.0) as u32;
    (nw, nh)
  } else {
    let nh = max_dim;
    let nw = (w as f32 * (max_dim as f32 / h as f32)).round().max(1.0) as u32;
    (nw, nh)
  };

  let resized = img.resize(nw, nh, FilterType::Triangle);

  let tmp = thumb.with_extension("png.tmp");
  resized.save_with_format(&tmp, image::ImageFormat::Png)?;
  fs::rename(&tmp, &thumb)?;

  Ok(thumb)
}

#[tauri::command]
fn get_thumb(args: ThumbArgs) -> Result<String, String> {
  let input_dir = PathBuf::from(args.input_dir);
  let output_dir = PathBuf::from(args.output_dir);
  let max_size = args.max_size.unwrap_or(256);

  let _ = open_db(&output_dir).map_err(|e| e.to_string())?;
  let thumb = ensure_thumb_exists(&input_dir, &output_dir, &args.rel_path, max_size).map_err(|e| e.to_string())?;

  Ok(thumb.to_string_lossy().to_string())
}

/* =========================
   Scan
   ========================= */

fn should_exclude_dir(path: &Path, output_dir: &Path) -> bool {
  if path.starts_with(output_dir) {
    return true;
  }

  let settings = read_settings(output_dir);
  let name = path.file_name().and_then(|s| s.to_str()).unwrap_or("").to_ascii_lowercase();

  let plate = settings.folders.plate.to_ascii_lowercase();
  let not_plate = settings.folders.not_plate.to_ascii_lowercase();
  let unknown = settings.folders.unknown.to_ascii_lowercase();

  matches!(name.as_str(), ".np_annotator" | "$recycle.bin" | "system volume information")
    || name == plate
    || name == not_plate
    || name == unknown
}

#[tauri::command]
fn scan_index(args: ScanArgs) -> Result<i64, String> {
  let input_dir = PathBuf::from(args.input_dir);
  let output_dir = PathBuf::from(args.output_dir);

  if !input_dir.exists() {
    return Err("input_dir が存在しません".into());
  }
  if !output_dir.exists() {
    fs::create_dir_all(&output_dir).map_err(|e| e.to_string())?;
  }

  let mut conn = open_db(&output_dir).map_err(|e| e.to_string())?;
  let tx = conn.transaction().map_err(|e| e.to_string())?;
  let mut inserted: i64 = 0;

  for entry in WalkDir::new(&input_dir)
    .follow_links(false)
    .into_iter()
    .filter_map(|e| e.ok())
  {
    let p = entry.path();

    if entry.file_type().is_dir() {
      if should_exclude_dir(p, &output_dir) {
        continue;
      }
      continue;
    }

    if !entry.file_type().is_file() || !is_image_file(p) {
      continue;
    }

    let rel = p
      .strip_prefix(&input_dir)
      .map_err(|e| e.to_string())?
      .to_string_lossy()
      .replace('\\', "/");

    let changed = tx
      .execute(
        "INSERT OR IGNORE INTO items(rel_path, status) VALUES (?1, 'unlabeled')",
        params![rel],
      )
      .map_err(|e| e.to_string())?;

    if changed > 0 {
      inserted += 1;
    }
  }

  tx.commit().map_err(|e| e.to_string())?;
  Ok(inserted)
}

#[tauri::command]
fn get_items(output_dir: String, status: String, page: i64, page_size: i64) -> Result<Page, String> {
  let output_dir = PathBuf::from(output_dir);
  let conn = open_db(&output_dir).map_err(|e| e.to_string())?;

  let total: i64 = conn
    .query_row("SELECT COUNT(*) FROM items WHERE status = ?1", params![status], |r| r.get(0))
    .map_err(|e| e.to_string())?;

  let offset = page * page_size;
  let mut stmt = conn
    .prepare("SELECT id, rel_path FROM items WHERE status = ?1 ORDER BY id LIMIT ?2 OFFSET ?3")
    .map_err(|e| e.to_string())?;

  let rows = stmt
    .query_map(params![status, page_size, offset], |r| {
      Ok(Item {
        id: r.get(0)?,
        rel_path: r.get(1)?,
      })
    })
    .map_err(|e| e.to_string())?;

  let mut items = Vec::new();
  for row in rows {
    items.push(row.map_err(|e| e.to_string())?);
  }

  Ok(Page { items, total })
}

/* =========================
   Move/Copy + Undo
   ========================= */

fn safe_move(src: &Path, dst: &Path) -> Result<()> {
  if let Some(parent) = dst.parent() {
    fs::create_dir_all(parent)?;
  }
  if fs::rename(src, dst).is_ok() {
    return Ok(());
  }
  fs::copy(src, dst)?;
  fs::remove_file(src)?;
  Ok(())
}

fn safe_copy(src: &Path, dst: &Path) -> Result<()> {
  if let Some(parent) = dst.parent() {
    fs::create_dir_all(parent)?;
  }
  fs::copy(src, dst)?;
  Ok(())
}

fn unique_path(mut dst: PathBuf) -> PathBuf {
  if !dst.exists() {
    return dst;
  }
  let stem = dst.file_stem().and_then(|s| s.to_str()).unwrap_or("file").to_string();
  let ext = dst.extension().and_then(|s| s.to_str()).unwrap_or("").to_string();
  let parent = dst.parent().unwrap().to_path_buf();

  for i in 1..10000 {
    let name = if ext.is_empty() {
      format!("{}_{}", stem, format!("{:04}", i))
    } else {
      format!("{}_{}.{}", stem, format!("{:04}", i), ext)
    };
    let candidate = parent.join(name);
    if !candidate.exists() {
      dst = candidate;
      break;
    }
  }
  dst
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct MoveArgs {
  input_dir: String,
  output_dir: String,
  item_ids: Vec<i64>,
  target: String,        // plate/not_plate/unknown
  mode: Option<String>,  // "move" | "copy"（省略時 move）
}

#[tauri::command]
fn move_items(args: MoveArgs) -> Result<i64, String> {
  let input_dir = PathBuf::from(args.input_dir);
  let output_dir = PathBuf::from(args.output_dir);

  let mut conn = open_db(&output_dir).map_err(|e| e.to_string())?;
  let tx = conn.transaction().map_err(|e| e.to_string())?;
  let mut moved = 0i64;

  let settings = read_settings(&output_dir);

  for id in args.item_ids {
    let (rel_path, from_status): (String, String) = tx
      .query_row(
        "SELECT rel_path, status FROM items WHERE id = ?1",
        params![id],
        |r| Ok((r.get(0)?, r.get(1)?)),
      )
      .map_err(|e| e.to_string())?;

    if from_status == args.target {
      continue;
    }

    let mode = args.mode.clone().unwrap_or_else(|| "move".to_string());

    // src
    let src = match from_status.as_str() {
      "unlabeled" => input_dir.join(rel_path.replace('/', "\\")),
      "plate" | "not_plate" | "unknown" => {
        let folder = folder_for_status(&settings, from_status.as_str()).unwrap();
        output_dir.join(folder).join(rel_path.replace('/', "\\"))
      }
      _ => input_dir.join(rel_path.replace('/', "\\")),
    };

    // dst base
    let base = match args.target.as_str() {
      "plate" | "not_plate" | "unknown" => {
        let folder = folder_for_status(&settings, args.target.as_str()).unwrap();
        output_dir.join(folder)
      }
      _ => return Err("target が不正です（plate/not_plate/unknown）".into()),
    };

    let mut dst = base.join(rel_path.replace('/', "\\"));
    dst = unique_path(dst);

    if mode == "copy" {
      safe_copy(&src, &dst).map_err(|e| e.to_string())?;
    } else {
      safe_move(&src, &dst).map_err(|e| e.to_string())?;
    }

    tx.execute("UPDATE items SET status = ?1 WHERE id = ?2", params![args.target, id])
      .map_err(|e| e.to_string())?;

    let dst_rel_path = dst
      .strip_prefix(&base)
      .unwrap()
      .to_string_lossy()
      .replace('\\', "/");

    let now = Utc::now().timestamp();
    tx.execute(
      "INSERT INTO ops(at_unix, from_stat, to_stat, rel_path, action, dst_rel_path) VALUES (?1, ?2, ?3, ?4, ?5, ?6)",
      params![now, from_status, args.target, rel_path, mode, dst_rel_path],
    )
    .map_err(|e| e.to_string())?;

    moved += 1;
  }

  tx.commit().map_err(|e| e.to_string())?;
  Ok(moved)
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct UndoArgs {
  input_dir: String,
  output_dir: String,
}

#[tauri::command]
fn undo_last(args: UndoArgs) -> Result<bool, String> {
  let input_dir = PathBuf::from(args.input_dir);
  let output_dir = PathBuf::from(args.output_dir);

  let mut conn = open_db(&output_dir).map_err(|e| e.to_string())?;
  let tx = conn.transaction().map_err(|e| e.to_string())?;

  let row: Option<(i64, String, String, String, String, String)> = tx
    .query_row(
      "SELECT id, from_stat, to_stat, rel_path, action, dst_rel_path FROM ops ORDER BY id DESC LIMIT 1",
      [],
      |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?, r.get(4)?, r.get(5)?)),
    )
    .optional()
    .map_err(|e| e.to_string())?;

  let Some((op_id, from_stat, to_stat, rel_path, action, dst_rel_path)) = row else {
    return Ok(false);
  };

  let settings = read_settings(&output_dir);

  let to_base = match to_stat.as_str() {
    "plate" | "not_plate" | "unknown" => {
      let folder = folder_for_status(&settings, to_stat.as_str()).unwrap();
      output_dir.join(folder)
    }
    "unlabeled" => input_dir.clone(),
    _ => input_dir.clone(),
  };

  let from_base = match from_stat.as_str() {
    "plate" | "not_plate" | "unknown" => {
      let folder = folder_for_status(&settings, from_stat.as_str()).unwrap();
      output_dir.join(folder)
    }
    "unlabeled" => input_dir.clone(),
    _ => input_dir.clone(),
  };

  let src = to_base.join(dst_rel_path.replace('/', "\\"));

  if action == "copy" {
    if src.exists() {
      fs::remove_file(&src).map_err(|e| e.to_string())?;
    }
  } else {
    let dst = unique_path(from_base.join(rel_path.replace('/', "\\")));
    safe_move(&src, &dst).map_err(|e| e.to_string())?;
  }

  tx.execute("UPDATE items SET status = ?1 WHERE rel_path = ?2", params![from_stat, rel_path])
    .map_err(|e| e.to_string())?;

  tx.execute("DELETE FROM ops WHERE id = ?1", params![op_id])
    .map_err(|e| e.to_string())?;

  tx.commit().map_err(|e| e.to_string())?;
  Ok(true)
}

/* =========================
   main
   ========================= */

fn main() {
  tauri::Builder::default()
    .plugin(tauri_plugin_dialog::init())
    .invoke_handler(tauri::generate_handler![
      scan_index,
      get_items,
      move_items,
      undo_last,
      get_thumb,
      save_settings
    ])
    .run(tauri::generate_context!())
    .expect("error while running tauri application");
}
