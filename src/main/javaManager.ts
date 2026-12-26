import fs from 'node:fs';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { JavaInstallation, JavaMajor } from '../shared/types';
import { DownloadManager, USER_AGENT, verifyFileHash } from './downloader';
import { LauncherStore } from './store';

function probeJavaBinary(javaExe: string, source: 'system' | 'managed'): Promise<JavaInstallation | null> {
  return new Promise((resolve) => {
    if (!fs.existsSync(javaExe)) {
      resolve(null);
      return;
    }
    execFile(javaExe, ['-version'], { timeout: 6000, windowsHide: true }, (err, stdout, stderr) => {
      const out = `${stderr || ''}\n${stdout || ''}`.trim();
      if (err || !out) {
        resolve(null);
        return;
      }
      if (/Failed setting boot class path|Error occurred during initialization of VM/i.test(out)) {
        resolve(null);
        return;
      }
      const verMatch = out.match(/version\s+"([^"]+)"/i);
      if (!verMatch) {
        resolve(null);
        return;
      }
      const rawVersion = verMatch[1];
      let major = 8;
      if (rawVersion.startsWith('1.')) {
        major = parseInt(rawVersion.split('.')[1] || '8', 10);
      } else {
        major = parseInt(rawVersion.split('.')[0] || '17', 10);
      }
      const is64 = /64-Bit/i.test(out);
      const vendor = /Temurin|Adoptium/i.test(out)
        ? 'Eclipse Temurin'
        : /Zulu/i.test(out)
        ? 'Azul Zulu'
        : /Microsoft/i.test(out)
        ? 'Microsoft'
        : /Corretto/i.test(out)
        ? 'Amazon Corretto'
        : /Oracle|HotSpot/i.test(out)
        ? 'Oracle / OpenJDK'
        : 'OpenJDK';

      const javawCandidate = path.join(path.dirname(javaExe), process.platform === 'win32' ? 'javaw.exe' : 'java');
      resolve({
        path: path.resolve(javaExe),
        javawPath: fs.existsSync(javawCandidate) ? javawCandidate : path.resolve(javaExe),
        version: rawVersion,
        major,
        arch: is64 ? 'x64' : 'x86',
        vendor,
        source,
      });
    });
  });
}

function scanDirectoryForJava(baseDir: string, depth = 3): string[] {
  const results: string[] = [];
  if (!baseDir || !fs.existsSync(baseDir)) return results;

  const targetExe = process.platform === 'win32' ? 'java.exe' : 'java';

  const walk = (dir: string, currentDepth: number) => {
    if (currentDepth < 0) return;
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      const full = path.join(dir, entry.name);
      if (entry.isFile() && entry.name.toLowerCase() === targetExe && path.basename(dir).toLowerCase() === 'bin') {
        results.push(full);
      } else if (entry.isDirectory() && currentDepth > 0) {
        if (['node_modules', 'temp', 'cache', 'windows'].includes(entry.name.toLowerCase())) continue;
        walk(full, currentDepth - 1);
      }
    }
  };

  walk(baseDir, depth);
  return results;
}

function runExecFile(cmd: string, args: string[], timeoutMs = 180_000): Promise<void> {
  return new Promise((resolve, reject) => {
    execFile(cmd, args, { timeout: timeoutMs, windowsHide: true, maxBuffer: 8 * 1024 * 1024 }, (err, _stdout, stderr) => {
      if (err) {
        reject(new Error((stderr || err.message).trim()));
        return;
      }
      resolve();
    });
  });
}

export async function extractZipNative(archivePath: string, targetDir: string): Promise<void> {
  fs.rmSync(targetDir, { recursive: true, force: true });
  fs.mkdirSync(targetDir, { recursive: true });

  if (process.platform === 'win32') {
    // 1. Primary: built-in Windows bsdtar (fast, streaming, handles 100MB+ lib/modules reliably)
    try {
      await runExecFile('tar.exe', ['-xf', archivePath, '-C', targetDir], 180_000);
      return;
    } catch (tarErr) {
      // 2. Fallback: PowerShell Expand-Archive
      fs.rmSync(targetDir, { recursive: true, force: true });
      fs.mkdirSync(targetDir, { recursive: true });
      const psZip = archivePath.replace(/'/g, "''");
      const psDest = targetDir.replace(/'/g, "''");
      try {
        await runExecFile(
          'powershell.exe',
          [
            '-NoProfile',
            '-NonInteractive',
            '-Command',
            `Expand-Archive -LiteralPath '${psZip}' -DestinationPath '${psDest}' -Force`,
          ],
          240_000
        );
        return;
      } catch (psErr) {
        throw new Error(
          `Ошибка распаковки архива Java (tar: ${(tarErr as Error).message}; powershell: ${(psErr as Error).message})`
        );
      }
    }
  }

  // Linux / macOS
  const lower = archivePath.toLowerCase();
  if (lower.endsWith('.tar.gz') || lower.endsWith('.tgz')) {
    await runExecFile('tar', ['-xzf', archivePath, '-C', targetDir], 180_000);
    return;
  }

  try {
    await runExecFile('unzip', ['-oq', archivePath, '-d', targetDir], 180_000);
    return;
  } catch (unzipErr) {
    fs.rmSync(targetDir, { recursive: true, force: true });
    fs.mkdirSync(targetDir, { recursive: true });
    try {
      await runExecFile('tar', ['-xf', archivePath, '-C', targetDir], 180_000);
      return;
    } catch (tarErr) {
      throw new Error(
        `Ошибка распаковки архива Java (unzip: ${(unzipErr as Error).message}; tar: ${(tarErr as Error).message})`
      );
    }
  }
}

export function requiredJavaMajorForMc(mcVersion: string, manifestJavaMajor?: number): JavaMajor {
  if (typeof manifestJavaMajor === 'number' && Number.isFinite(manifestJavaMajor)) {
    if (manifestJavaMajor <= 8) return 8;
    if (manifestJavaMajor <= 17) return 17;
    if (manifestJavaMajor <= 21) return 21;
    return 25;
  }

  const clean = mcVersion.replace(/^[^0-9]*/, '');
  const parts = clean.split('.').map((p) => parseInt(p, 10));
  const major = parts[0] || 1;
  const minor = parts[1] || 20;
  const patch = parts[2] || 0;

  if (major >= 26) return 25;
  if (major === 1 && minor <= 16) return 8;
  if (major === 1 && minor === 17) return 17;
  if (major === 1 && minor <= 19) return 17;
  if (major === 1 && minor === 20 && patch <= 4) return 17;
  return 21;
}

export class JavaManager {
  private store: LauncherStore;
  private downloader: DownloadManager;

  constructor(store: LauncherStore, downloader: DownloadManager) {
    this.store = store;
    this.downloader = downloader;
  }

  public async detectAll(): Promise<JavaInstallation[]> {
    const candidates = new Map<string, 'system' | 'managed'>();
    const runtimesDir = path.join(this.store.getSettings().dataDir, 'runtimes');

    for (const exe of scanDirectoryForJava(runtimesDir, 4)) {
      candidates.set(path.resolve(exe).toLowerCase(), 'managed');
    }

    const searchRoots = (
      process.platform === 'win32'
        ? [
            process.env.JAVA_HOME || '',
            'C:\\Program Files\\Java',
            'C:\\Program Files\\Eclipse Adoptium',
            'C:\\Program Files\\Microsoft',
            'C:\\Program Files\\Zulu',
            'C:\\Program Files\\BellSoft',
            'C:\\Program Files\\Amazon Corretto',
            'C:\\Program Files (x86)\\Java',
            path.join(process.env.LOCALAPPDATA || '', 'Programs', 'Eclipse Adoptium'),
          ]
        : [
            process.env.JAVA_HOME || '',
            '/usr/lib/jvm',
            '/Library/Java/JavaVirtualMachines',
            '/opt/homebrew/opt',
            '/usr/local/opt',
          ]
    ).filter(Boolean);

    for (const root of searchRoots) {
      for (const exe of scanDirectoryForJava(root, 3)) {
        const key = path.resolve(exe).toLowerCase();
        if (!candidates.has(key)) candidates.set(key, 'system');
      }
    }

    const pathEnv = process.env.PATH || '';
    const exeName = process.platform === 'win32' ? 'java.exe' : 'java';
    for (const dir of pathEnv.split(path.delimiter)) {
      if (!dir) continue;
      const full = path.join(dir, exeName);
      if (fs.existsSync(full)) {
        const key = path.resolve(full).toLowerCase();
        if (!candidates.has(key)) candidates.set(key, 'system');
      }
    }

    const probed = await Promise.all(
      Array.from(candidates.entries()).map(([exe, source]) => probeJavaBinary(exe, source))
    );

    const unique = new Map<string, JavaInstallation>();
    for (const info of probed) {
      if (!info) continue;
      const key = `${info.major}-${info.path.toLowerCase()}`;
      if (!unique.has(key)) unique.set(key, info);
    }

    return Array.from(unique.values()).sort((a, b) => {
      if (a.major !== b.major) return b.major - a.major;
      return a.source === 'managed' ? -1 : 1;
    });
  }

  public async installPortableJava(major: JavaMajor): Promise<JavaInstallation> {
    const taskId = `java-install-${major}`;
    const ctrl = this.downloader.createTask(taskId);
    const dataDir = this.store.getSettings().dataDir;
    const runtimesDir = path.join(dataDir, 'runtimes');
    const targetDir = path.join(runtimesDir, `temurin-${major}`);
    const adoptOs = process.platform === 'win32' ? 'windows' : process.platform === 'darwin' ? 'mac' : 'linux';
    const adoptArch = process.arch === 'arm64' ? 'aarch64' : 'x64';
    const archiveExt = process.platform === 'win32' ? 'zip' : 'tar.gz';
    const zipPath = path.join(dataDir, 'cache', `temurin-${major}-${adoptOs}-${adoptArch}.${archiveExt}`);

    let url = `https://api.adoptium.net/v3/binary/latest/${major}/ga/${adoptOs}/${adoptArch}/jre/hotspot/normal/eclipse`;
    let expectedSha256: string | undefined;
    let total = 50 * 1024 * 1024;

    try {
      const metaRes = await fetch(
        `https://api.adoptium.net/v3/assets/latest/${major}/hotspot?architecture=${adoptArch}&image_type=jre&os=${adoptOs}&vendor=eclipse`,
        { headers: { 'User-Agent': USER_AGENT } }
      );
      if (metaRes.ok) {
        const assets = (await metaRes.json()) as {
          binary?: { package?: { link?: string; checksum?: string; size?: number } };
        }[];
        const pkg = assets[0]?.binary?.package;
        if (pkg?.link) url = pkg.link;
        if (pkg?.checksum) expectedSha256 = pkg.checksum;
        if (pkg?.size) total = pkg.size;
      }
    } catch {
      // Fallback to Adoptium redirect URL
    }

    let downloaded = 0;
    let windowBytes = 0;
    let windowStart = Date.now();
    let speed = 0;
    let lastEmit = 0;

    try {
      const cachedValid = expectedSha256
        ? await verifyFileHash(zipPath, undefined, undefined, expectedSha256)
        : false;

      if (!cachedValid) {
        fs.rmSync(zipPath, { force: true });
        this.downloader.emit({
          taskId,
          title: `Java ${major} (Eclipse Temurin)`,
          phase: 'Скачивание архива JRE...',
          downloadedBytes: 0,
          totalBytes: total,
          completedFiles: 0,
          totalFiles: 1,
          speedBytesPerSec: 0,
          status: 'active',
        });

        await this.downloader.downloadSingle(url, zipPath, {
          sha256: expectedSha256,
          signal: ctrl.signal,
          onChunk: (bytes, remoteTotal) => {
            downloaded += bytes;
            windowBytes += bytes;
            if (remoteTotal) total = remoteTotal;
            const now = Date.now();
            if (now - lastEmit >= 120) {
              const elapsed = (now - windowStart) / 1000;
              if (elapsed >= 0.4) {
                speed = windowBytes / elapsed;
                windowBytes = 0;
                windowStart = now;
              }
              lastEmit = now;
              this.downloader.emit({
                taskId,
                title: `Java ${major} (Eclipse Temurin)`,
                phase: 'Скачивание архива JRE...',
                downloadedBytes: downloaded,
                totalBytes: Math.max(total, downloaded),
                completedFiles: 0,
                totalFiles: 1,
                speedBytesPerSec: speed,
                status: 'active',
              });
            }
          },
        });
      }

      this.downloader.emit({
        taskId,
        title: `Java ${major} (Eclipse Temurin)`,
        phase: 'Распаковка JRE (tar)...',
        downloadedBytes: total,
        totalBytes: total,
        completedFiles: 0,
        totalFiles: 1,
        speedBytesPerSec: 0,
        status: 'active',
      });

      await extractZipNative(zipPath, targetDir);

      const found = scanDirectoryForJava(targetDir, 4);
      if (found.length === 0) {
        throw new Error(`В распакованном архиве Java ${major} не найден java.exe`);
      }

      const info = await probeJavaBinary(found[0], 'managed');
      if (!info) {
        throw new Error(`Распакованная Java ${major} не прошла проверку (java -version).`);
      }

      fs.rmSync(zipPath, { force: true });

      this.downloader.emit({
        taskId,
        title: `Java ${major} (Eclipse Temurin)`,
        phase: 'Готово',
        downloadedBytes: total,
        totalBytes: total,
        completedFiles: 1,
        totalFiles: 1,
        speedBytesPerSec: 0,
        status: 'done',
      });
      return info;
    } catch (err) {
      fs.rmSync(targetDir, { recursive: true, force: true });
      fs.rmSync(zipPath, { force: true });
      const msg = err instanceof Error ? err.message : String(err);
      this.downloader.emit({
        taskId,
        title: `Java ${major} (Eclipse Temurin)`,
        phase: msg,
        downloadedBytes: downloaded,
        totalBytes: total,
        completedFiles: 0,
        totalFiles: 1,
        speedBytesPerSec: 0,
        status: ctrl.signal.aborted ? 'cancelled' : 'error',
        error: msg,
      });
      throw err;
    } finally {
      this.downloader.finishTask(taskId);
    }
  }

  public async ensureJavaForMc(
    mcVersion: string,
    overridePath?: string,
    manifestJavaMajor?: number
  ): Promise<JavaInstallation> {
    if (overridePath && fs.existsSync(overridePath)) {
      const probed = await probeJavaBinary(overridePath, 'system');
      if (probed) return probed;
    }

    const needed = requiredJavaMajorForMc(mcVersion, manifestJavaMajor);
    const list = await this.detectAll();

    const exact = list.find((j) => j.major === needed && j.arch === 'x64') || list.find((j) => j.major === needed);
    if (exact) return exact;

    return this.installPortableJava(needed);
  }
}
