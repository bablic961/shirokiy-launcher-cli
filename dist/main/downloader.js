"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.DownloadManager = exports.USER_AGENT = void 0;
exports.computeFileHash = computeFileHash;
exports.verifyFileHash = verifyFileHash;
const node_fs_1 = __importDefault(require("node:fs"));
const node_path_1 = __importDefault(require("node:path"));
const node_crypto_1 = __importDefault(require("node:crypto"));
const node_stream_1 = require("node:stream");
exports.USER_AGENT = 'ShirokiyLauncher/1.0.0 (Minecraft Desktop Launcher)';
function computeFileHash(filePath, algo) {
    return new Promise((resolve, reject) => {
        const hash = node_crypto_1.default.createHash(algo);
        const stream = node_fs_1.default.createReadStream(filePath);
        stream.on('data', (chunk) => hash.update(chunk));
        stream.on('end', () => resolve(hash.digest('hex').toLowerCase()));
        stream.on('error', reject);
    });
}
async function verifyFileHash(filePath, sha1, sha512, sha256) {
    if (!node_fs_1.default.existsSync(filePath))
        return false;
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
    return node_fs_1.default.statSync(filePath).size > 0;
}
class DownloadManager {
    controllers = new Map();
    onProgress;
    constructor(onProgress) {
        this.onProgress = onProgress;
    }
    createTask(taskId) {
        const ctrl = new AbortController();
        this.controllers.set(taskId, ctrl);
        return ctrl;
    }
    cancelTask(taskId) {
        const ctrl = this.controllers.get(taskId);
        if (ctrl) {
            ctrl.abort();
            this.controllers.delete(taskId);
        }
    }
    finishTask(taskId) {
        this.controllers.delete(taskId);
    }
    emit(progress) {
        this.onProgress(progress);
    }
    async downloadSingle(url, dest, options) {
        if (options?.sha1 || options?.sha256 || options?.sha512) {
            if (await verifyFileHash(dest, options.sha1, options.sha512, options.sha256)) {
                return;
            }
        }
        node_fs_1.default.mkdirSync(node_path_1.default.dirname(dest), { recursive: true });
        const tmp = `${dest}.part`;
        const idleTimeoutMs = options?.idleTimeoutMs ?? 45_000;
        let lastErr = null;
        for (let attempt = 0; attempt < 5; attempt++) {
            const attemptCtrl = new AbortController();
            let stallTimer = null;
            let timedOut = false;
            const resetStallTimer = () => {
                if (stallTimer)
                    clearTimeout(stallTimer);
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
                        'User-Agent': exports.USER_AGENT,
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
                const out = node_fs_1.default.createWriteStream(tmp);
                const nodeStream = node_stream_1.Readable.fromWeb(res.body);
                await new Promise((resolve, reject) => {
                    const onAbort = () => {
                        nodeStream.destroy(new Error(timedOut ? 'Таймаут загрузки (нет данных 45 с)' : 'Загрузка отменена'));
                    };
                    attemptCtrl.signal.addEventListener('abort', onAbort, { once: true });
                    nodeStream.on('data', (chunk) => {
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
                if (stallTimer)
                    clearTimeout(stallTimer);
                if (options?.sha1 || options?.sha256 || options?.sha512) {
                    const ok = await verifyFileHash(tmp, options.sha1, options.sha512, options.sha256);
                    if (!ok) {
                        node_fs_1.default.rmSync(tmp, { force: true });
                        throw new Error(`Контрольная сумма не совпала: ${node_path_1.default.basename(dest)}`);
                    }
                }
                if (node_fs_1.default.existsSync(dest)) {
                    node_fs_1.default.rmSync(dest, { force: true });
                }
                node_fs_1.default.renameSync(tmp, dest);
                return;
            }
            catch (err) {
                if (stallTimer)
                    clearTimeout(stallTimer);
                node_fs_1.default.rmSync(tmp, { force: true });
                if (options?.signal?.aborted) {
                    throw new Error('Загрузка отменена');
                }
                lastErr = err instanceof Error ? err : new Error(String(err));
                if (attempt < 4) {
                    await new Promise((r) => setTimeout(r, 500 * (attempt + 1)));
                }
            }
            finally {
                if (stallTimer)
                    clearTimeout(stallTimer);
                options?.signal?.removeEventListener('abort', onParentAbort);
            }
        }
        throw lastErr || new Error(`Не удалось скачать ${url}`);
    }
    async downloadBatch(taskId, title, phase, items, concurrency = 8) {
        if (items.length === 0)
            return;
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
        const report = (force = false, status = 'active', error) => {
            const now = Date.now();
            if (!force && now - lastReportTime < 120)
                return;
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
        const workers = [];
        let firstError = null;
        const runWorker = async () => {
            while (true) {
                if (ctrl.signal.aborted || firstError)
                    return;
                const i = index++;
                if (i >= items.length)
                    return;
                const item = items[i];
                try {
                    const alreadyValid = await verifyFileHash(item.dest, item.sha1, item.sha512);
                    if (alreadyValid) {
                        const sz = item.size || (node_fs_1.default.existsSync(item.dest) ? node_fs_1.default.statSync(item.dest).size : 0);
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
                }
                catch (err) {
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
            const err = firstError;
            const cancelled = err.message.includes('отменена');
            report(true, cancelled ? 'cancelled' : 'error', err.message);
            if (ownedCtrl)
                this.finishTask(taskId);
            throw err;
        }
        report(true, 'done');
        if (ownedCtrl)
            this.finishTask(taskId);
    }
}
exports.DownloadManager = DownloadManager;
