import fs from "fs";
import os from "os";
import path from "path";

let cachedRootDir: string | null = null;

function isWritableDir(dirPath: string): boolean {
  try {
    fs.mkdirSync(dirPath, { recursive: true });
    const probeFile = path.join(dirPath, `.probe_${process.pid}_${Date.now()}`);
    fs.writeFileSync(probeFile, "ok", "utf8");
    fs.unlinkSync(probeFile);
    return true;
  } catch {
    return false;
  }
}

export function getDurableDataRootDir(): string {
  const override = process.env.SITESCOUT_DATA_DIR || process.env.BACKUP_STORAGE_DIR;
  if (override && override.trim().length > 0) {
    const resolvedOverride = path.resolve(override.trim());
    fs.mkdirSync(resolvedOverride, { recursive: true });
    return resolvedOverride;
  }

  if (cachedRootDir && fs.existsSync(cachedRootDir)) {
    return cachedRootDir;
  }

  const localCandidate = path.resolve(process.cwd(), ".sitescout_data");
  if (isWritableDir(localCandidate)) {
    cachedRootDir = localCandidate;
    return cachedRootDir;
  }

  const tmpFallback = path.resolve(os.tmpdir(), "sitescout_data");
  fs.mkdirSync(tmpFallback, { recursive: true });
  cachedRootDir = tmpFallback;
  return cachedRootDir;
}

export function sanitizeSafeSegment(segment: string): string {
  const cleaned = String(segment || "").trim();
  if (
    !cleaned ||
    cleaned.includes("..") ||
    cleaned.includes("/") ||
    cleaned.includes("\\") ||
    cleaned.includes("\0") ||
    !/^[A-Za-z0-9._-]+$/.test(cleaned)
  ) {
    throw new Error(`Invalid storage identifier: '${segment}'`);
  }
  return cleaned;
}

function resolveConfinedPath(subdir: string, filename?: string): { dirPath: string; filePath?: string } {
  const root = getDurableDataRootDir();
  const safeSubdir = sanitizeSafeSegment(subdir);
  const dirPath = path.resolve(root, safeSubdir);
  if (!dirPath.startsWith(root + path.sep)) {
    throw new Error("Path traversal blocked in durableStore subdirectory resolution.");
  }
  fs.mkdirSync(dirPath, { recursive: true });

  if (!filename) {
    return { dirPath };
  }

  const safeFile = sanitizeSafeSegment(filename);
  const filePath = path.resolve(dirPath, safeFile);
  if (!filePath.startsWith(dirPath + path.sep)) {
    throw new Error("Path traversal blocked in durableStore file resolution.");
  }

  return { dirPath, filePath };
}

export function writeAtomicJson(subdir: string, filename: string, payload: unknown): string {
  const { filePath } = resolveConfinedPath(subdir, filename);
  if (!filePath) throw new Error("Missing target filePath");

  const serialized = JSON.stringify(payload, null, 2);
  const tmpPath = `${filePath}.${process.pid}.${Date.now()}.${Math.random().toString(36).slice(2, 6)}.tmp`;
  fs.writeFileSync(tmpPath, serialized, "utf8");
  fs.renameSync(tmpPath, filePath);
  return filePath;
}

export function readAtomicJson<T>(subdir: string, filename: string): T | null {
  try {
    const { filePath } = resolveConfinedPath(subdir, filename);
    if (!filePath || !fs.existsSync(filePath)) return null;
    const raw = fs.readFileSync(filePath, "utf8");
    if (!raw) return null;
    return JSON.parse(raw) as T;
  } catch {
    return null;
  }
}

export function deleteDurableFile(subdir: string, filename: string): boolean {
  try {
    const { filePath } = resolveConfinedPath(subdir, filename);
    if (filePath && fs.existsSync(filePath)) {
      fs.unlinkSync(filePath);
      return true;
    }
    return false;
  } catch {
    return false;
  }
}

export function listDurableJsonFiles<T>(subdir: string): T[] {
  try {
    const { dirPath } = resolveConfinedPath(subdir);
    const entries = fs.readdirSync(dirPath);
    const out: T[] = [];
    for (const entry of entries) {
      if (!entry.endsWith(".json")) continue;
      const fullPath = path.resolve(dirPath, entry);
      if (!fullPath.startsWith(dirPath + path.sep)) continue;
      try {
        const raw = fs.readFileSync(fullPath, "utf8");
        if (raw) {
          out.push(JSON.parse(raw) as T);
        }
      } catch {
        // Skip unreadable/corrupt leftover files
      }
    }
    return out;
  } catch {
    return [];
  }
}

export function clearDurableSubdir(subdir: string): number {
  try {
    const { dirPath } = resolveConfinedPath(subdir);
    const entries = fs.readdirSync(dirPath);
    let count = 0;
    for (const entry of entries) {
      const fullPath = path.resolve(dirPath, entry);
      if (!fullPath.startsWith(dirPath + path.sep)) continue;
      try {
        fs.unlinkSync(fullPath);
        count++;
      } catch {
        // ignore
      }
    }
    return count;
  } catch {
    return 0;
  }
}
