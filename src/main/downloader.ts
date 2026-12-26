import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { Readable } from 'node:stream';
import { DownloadTaskProgress } from '../shared/types';

export interface DownloadFileItem {
  url: string;
  dest: string;
  sha1?: string;
  sha512?: string;
  size?: number;
}

export type ProgressCallback = (progress: DownloadTaskProgress) => void;

export const USER_AGENT = 'ShirokiyLauncher/1.0.0 (Minecraft Desktop Launcher)';

export function computeFileHash(filePath: string, algo: 'sha1' | 'sha256' | 'sha512'): Promise<string> {
  return new Promise((resolve, reject) => {
    const hash = crypto.createHash(algo);
    const stream = fs.createReadStream(filePath);
    stream.on('data', (chunk) => hash.update(chunk));
    stream.on('end', () => resolve(hash.digest('hex').toLowerCase()));
    stream.on('error', reject);
  });
}

export async function verifyFileHash(
  filePath: string,
  sha1?: string,
  sha512?: string,
  sha256?: string
): Promise<boolean> {
  if (!fs.existsSync(filePath)) return false;
  if (sha512) {
    const actual = await computeFileHash(filePath, 'sha512');
    return actual === sha512.toLowerCase();
  }
  if (sha256) {
    const actual = await computeFileHash(filePath, 'sha256');
    return actual === sha256.toLowerCase();
  }
  if (sha1) {
    const actual = await computeFileHash(filePath, 'sha1');
    return actual === sha1.toLowerCase();
  }
  return fs.statSync(filePath).size > 0;
}

export class DownloadManager {
  private controllers = new Map<string, AbortController>();
  private onProgress: ProgressCallback;

  constructor(onProgress: ProgressCallback) {
    this.onProgress = onProgress;
  }

  public createTask(taskId: string): AbortController {
    const ctrl = new AbortController();
    this.controllers.set(taskId, ctrl);
    return ctrl;
  }

  public cancelTask(taskId: string): void {
    const ctrl = this.controllers.get(taskId);
    if (ctrl) {
      ctrl.abort();
      this.controllers.delete(taskId);
    }
  }

  public finishTask(taskId: string): void {
    this.controllers.delete(taskId);
  }

  public emit(progress: DownloadTaskProgress): void {
    this.onProgress(progress);
  }

  public async downloadSingle(
    url: string,
    dest: string,
    options?: {
      sha1?: string;
      sha256?: string;
      sha512?: string;
      signal?: AbortSignal;
      onChunk?: (bytes: number, totalBytes: number | null) => void;
      headers?: Record<string, string>;
      idleTimeoutMs?: number;
    }
  ): Promise<void> {
    if (options?.sha1 || options?.sha256 || options?.sha512) {
      if (await verifyFileHash(dest, options.sha1, options.sha512, options.sha256)) {
        return;
      }
    }

    fs.mkdirSync(path.dirname(dest), { recursive: true });
    const tmp = `${dest}.part`;
    const idleTimeoutMs = options?.idleTimeoutMs ?? 45_000;

    let lastErr: Error | null = null;
    for (let attempt = 0; attempt < 5; attempt++) {
      const attemptCtrl = new AbortController();
      let stallTimer: NodeJS.Timeout | null = null;
      let timedOut = false;

      const resetStallTimer = () => {
        if (stallTimer) clearTimeout(stallTimer);
        stallTimer = setTimeout(() => {
          timedOut = true;
          attemptCtrl.abort();
        }, idleTimeoutMs);
      };

      const onParentAbort = () => attemptCtrl.abort();
      options?.signal?.addEventListener('abort', onParentAbort, { once: true });

      try {
        resetStallTimer();
        const res = await fetch(url, {
          signal: attemptCtrl.signal,
          headers: {
            'User-Agent': USER_AGENT,
            ...(options?.headers || {}),
          },
          redirect: 'follow',
        });
        if (!res.ok) {
          throw new Error(`HTTP ${res.status} при скачивании ${url}`);
        }
        const totalHeader = res.headers.get('content-length');
        const totalBytes = totalHeader ? Number(totalHeader) : null;
        if (!res.body) {
          throw new Error(`Пустой ответ от ${url}`);
        }

        const out = fs.createWriteStream(tmp);
        const nodeStream = Readable.fromWeb(res.body as unknown as import('node:stream/web').ReadableStream);
        await new Promise<void>((resolve, reject) => {
          const onAbort = () => {
            nodeStream.destroy(new Error(timedOut ? 'Таймаут загрузки (нет данных 45 с)' : 'Загрузка отменена'));
          };
          attemptCtrl.signal.addEventListener('abort', onAbort, { once: true });

          nodeStream.on('data', (chunk: Buffer) => {
            resetStallTimer();
            options?.onChunk?.(chunk.length, totalBytes);
          });
          nodeStream.on('error', (err) => {
            attemptCtrl.signal.removeEventListener('abort', onAbort);
            out.destroy();
            reject(err);
          });
          out.on('error', (err) => {
            attemptCtrl.signal.removeEventListener('abort', onAbort);
            reject(err);
          });
          out.on('finish', () => {
            attemptCtrl.signal.removeEventListener('abort', onAbort);
            resolve();
          });
          nodeStream.pipe(out);
        });

        if (stallTimer) clearTimeout(stallTimer);

        if (options?.sha1 || options?.sha256 || options?.sha512) {
          const ok = await verifyFileHash(tmp, options.sha1, options.sha512, options.sha256);
          if (!ok) {
            fs.rmSync(tmp, { force: true });
            throw new Error(`Контрольная сумма не совпала: ${path.basename(dest)}`);
          }
        }
        if (fs.existsSync(dest)) {
          fs.rmSync(dest, { force: true });
        }
        fs.renameSync(tmp, dest);
        return;
      } catch (err) {
        if (stallTimer) clearTimeout(stallTimer);
        fs.rmSync(tmp, { force: true });
        if (options?.signal?.aborted) {
          throw new Error('Загрузка отменена');
        }
        lastErr = err instanceof Error ? err : new Error(String(err));
        if (attempt < 4) {
          await new Promise((r) => setTimeout(r, 500 * (attempt + 1)));
        }
      } finally {
        if (stallTimer) clearTimeout(stallTimer);
        options?.signal?.removeEventListener('abort', onParentAbort);
      }
    }
    throw lastErr || new Error(`Не удалось скачать ${url}`);
  }

  public async downloadBatch(
    taskId: string,
    title: string,
    phase: string,
    items: DownloadFileItem[],
    concurrency = 8
  ): Promise<void> {
    if (items.length === 0) return;

    const existingCtrl = this.controllers.get(taskId);
    const ctrl = existingCtrl || this.createTask(taskId);
    const ownedCtrl = !existingCtrl;

    let totalBytes = items.reduce((acc, it) => acc + (it.size || 0), 0);
    let downloadedBytes = 0;
    let completedFiles = 0;
    let lastReportTime = 0;
    let windowBytes = 0;
    let windowStart = Date.now();
    let currentSpeed = 0;

    const report = (force = false, status: DownloadTaskProgress['status'] = 'active', error?: string) => {
      const now = Date.now();
      if (!force && now - lastReportTime < 120) return;
      const elapsed = (now - windowStart) / 1000;
      if (elapsed >= 0.4) {
        currentSpeed = windowBytes / elapsed;
        windowBytes = 0;
        windowStart = now;
      }
      lastReportTime = now;
      this.emit({
        taskId,
        title,
        phase,
        downloadedBytes,
        totalBytes: Math.max(totalBytes, downloadedBytes),
        completedFiles,
        totalFiles: items.length,
        speedBytesPerSec: status === 'active' ? currentSpeed : 0,
        status,
        error,
      });
    };

    report(true);

    let index = 0;
    const workers: Promise<void>[] = [];
    let firstError: Error | null = null;

    const runWorker = async () => {
      while (true) {
        if (ctrl.signal.aborted || firstError) return;
        const i = index++;
        if (i >= items.length) return;
        const item = items[i];
        try {
          const alreadyValid = await verifyFileHash(item.dest, item.sha1, item.sha512);
          if (alreadyValid) {
            const sz = item.size || (fs.existsSync(item.dest) ? fs.statSync(item.dest).size : 0);
            downloadedBytes += sz;
            completedFiles++;
            report();
            continue;
          }
          await this.downloadSingle(item.url, item.dest, {
            sha1: item.sha1,
            sha512: item.sha512,
            signal: ctrl.signal,
            onChunk: (bytes, remoteTotal) => {
              downloadedBytes += bytes;
              windowBytes += bytes;
              if (!item.size && remoteTotal) {
                totalBytes += remoteTotal;
                item.size = remoteTotal;
              }
              report();
            },
          });
          completedFiles++;
          report();
        } catch (err) {
          firstError = err instanceof Error ? err : new Error(String(err));
          ctrl.abort();
          return;
        }
      }
    };

    const count = Math.min(Math.max(1, concurrency), items.length);
    for (let w = 0; w < count; w++) {
      workers.push(runWorker());
    }
    await Promise.all(workers);

    if (firstError) {
      const err: Error = firstError;
      const cancelled = err.message.includes('отменена');
      report(true, cancelled ? 'cancelled' : 'error', err.message);
      if (ownedCtrl) this.finishTask(taskId);
      throw err;
    }

    report(true, 'done');
    if (ownedCtrl) this.finishTask(taskId);
  }
}
