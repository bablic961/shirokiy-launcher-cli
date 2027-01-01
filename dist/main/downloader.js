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
const node_events_1 = require("node:events");
const node_child_process_1 = require("node:child_process");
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
function safeRemoveSync(filePath) {
    try {
        if (node_fs_1.default.existsSync(filePath))
            node_fs_1.default.rmSync(filePath, { force: true });
    }
    catch {
        // Ignore transient Windows EBUSY/EPERM cleanup lock
    }
}
async function safeReplaceFile(tmpPath, destPath) {
    let lastErr = null;
    for (let i = 0; i < 6; i++) {
        try {
            if (node_fs_1.default.existsSync(destPath)) {
                node_fs_1.default.rmSync(destPath, { force: true });
            }
            node_fs_1.default.renameSync(tmpPath, destPath);
            return;
        }
        catch (err) {
            lastErr = err;
            const code = err?.code;
            if (code === 'EXDEV' || code === 'EPERM' || code === 'EBUSY' || code === 'EACCES') {
                try {
                    node_fs_1.default.copyFileSync(tmpPath, destPath);
                    safeRemoveSync(tmpPath);
                    return;
                }
                catch (copyErr) {
                    lastErr = copyErr;
                }
            }
            await new Promise((r) => setTimeout(r, 150 * (i + 1)));
        }
    }
    const code = lastErr?.code;
    if (code === 'EBUSY' || code === 'EPERM' || code === 'EACCES') {
        throw new Error(`Файл «${node_path_1.default.basename(destPath)}» занят другим процессом (возможно, запущен Minecraft). Закройте игру и попробуйте снова.`);
    }
    throw lastErr instanceof Error ? lastErr : new Error(`Не удалось сохранить ${node_path_1.default.basename(destPath)}`);
}
function isValidZipHeader(filePath) {
    try {
        const fd = node_fs_1.default.openSync(filePath, 'r');
        try {
            const buf = Buffer.alloc(4);
            const bytesRead = node_fs_1.default.readSync(fd, buf, 0, 4, 0);
            if (bytesRead < 4)
                return false;
            // PK\x03\x04 (local file header) or PK\x05\x06 (empty zip)
            return buf[0] === 0x50 && buf[1] === 0x4b && (buf[2] === 0x03 || buf[2] === 0x05);
        }
        finally {
            node_fs_1.default.closeSync(fd);
        }
    }
    catch {
        return false;
    }
}
function downloadViaSystemCurl(url, tmpPath, headers, signal, onProgressBytes) {
    return new Promise((resolve, reject) => {
        const curlBin = process.platform === 'win32' ? 'curl.exe' : 'curl';
        const args = [
            '-4',
            '-sS',
            '-L',
            '--fail',
            '-C',
            '-',
            '--connect-timeout',
            '25',
            '--speed-time',
            '60',
            '--speed-limit',
            '512',
            '-A',
            exports.USER_AGENT,
        ];
        for (const [k, v] of Object.entries(headers || {})) {
            args.push('-H', `${k}: ${v}`);
        }
        args.push('-o', tmpPath, url);
        let lastSize = node_fs_1.default.existsSync(tmpPath) ? node_fs_1.default.statSync(tmpPath).size : 0;
        const poll = setInterval(() => {
            try {
                if (node_fs_1.default.existsSync(tmpPath)) {
                    const cur = node_fs_1.default.statSync(tmpPath).size;
                    if (cur > lastSize) {
                        onProgressBytes?.(cur - lastSize);
                        lastSize = cur;
                    }
                }
            }
            catch {
                // ignore stat errors while writing
            }
        }, 350);
        const child = (0, node_child_process_1.spawn)(curlBin, args, { windowsHide: true, stdio: ['ignore', 'ignore', 'pipe'] });
        const errChunks = [];
        child.stderr.on('data', (d) => errChunks.push(d));
        const cleanup = () => {
            clearInterval(poll);
            signal?.removeEventListener('abort', onAbort);
        };
        const onAbort = () => {
            cleanup();
            try {
                child.kill();
            }
            catch { /* ignore */ }
            reject(new Error('Загрузка отменена'));
        };
        signal?.addEventListener('abort', onAbort, { once: true });
        child.on('error', (err) => {
            cleanup();
            reject(err);
        });
        child.on('close', (code) => {
            try {
                if (node_fs_1.default.existsSync(tmpPath)) {
                    const cur = node_fs_1.default.statSync(tmpPath).size;
                    if (cur > lastSize)
                        onProgressBytes?.(cur - lastSize);
                }
            }
            catch {
                // ignore
            }
            cleanup();
            if (code === 0 && node_fs_1.default.existsSync(tmpPath) && node_fs_1.default.statSync(tmpPath).size > 0) {
                resolve();
            }
            else {
                reject(new Error(Buffer.concat(errChunks).toString('utf-8').trim() || `curl exit ${code}`));
            }
        });
    });
}
function normalizeDownloadUrl(rawUrl) {
    try {
        // Preserve already-encoded URLs, encode raw spaces/non-ASCII safely
        return new URL(rawUrl).toString();
    }
    catch {
        return encodeURI(rawUrl);
    }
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
        const idleTimeoutMs = options?.idleTimeoutMs ?? 45_000;
        const urls = Array.from(new Set([url, ...(options?.fallbackUrls || [])].filter(Boolean).map(normalizeDownloadUrl)));
        let lastErr = null;
        for (let uIdx = 0; uIdx < urls.length; uIdx++) {
            const targetUrl = urls[uIdx];
            const tmp = `${dest}.${process.pid}.${uIdx}.part`;
            safeRemoveSync(tmp);
            let maxAttempts = uIdx === 0 ? 6 : 3;
            let resumeBonusUsed = 0;
            for (let attempt = 0; attempt < maxAttempts; attempt++) {
                const attemptCtrl = new AbortController();
                let stallTimer = null;
                let timedOut = false;
                let out = null;
                let keepPartialForResume = false;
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
                    const existingOffset = node_fs_1.default.existsSync(tmp) ? node_fs_1.default.statSync(tmp).size : 0;
                    const reqHeaders = {
                        'User-Agent': exports.USER_AGENT,
                        Accept: '*/*',
                        ...(options?.headers || {}),
                    };
                    if (existingOffset > 0) {
                        reqHeaders.Range = `bytes=${existingOffset}-`;
                    }
                    resetStallTimer();
                    const res = await fetch(targetUrl, {
                        signal: attemptCtrl.signal,
                        headers: reqHeaders,
                        redirect: 'follow',
                    });
                    if (res.status === 429) {
                        const retryAfter = Number(res.headers.get('retry-after') || '0');
                        const waitMs = Math.min(10_000, Math.max(1500, retryAfter * 1000));
                        if (stallTimer)
                            clearTimeout(stallTimer);
                        keepPartialForResume = true;
                        await new Promise((r) => setTimeout(r, waitMs));
                        throw new Error(`HTTP 429 (лимит запросов) при скачивании ${node_path_1.default.basename(dest)}`);
                    }
                    if (res.status === 416 && existingOffset > 0) {
                        // Range not satisfiable — verify if already complete, otherwise restart cleanly
                        if (options?.sha1 || options?.sha256 || options?.sha512) {
                            if (await verifyFileHash(tmp, options.sha1, options.sha512, options.sha256)) {
                                await safeReplaceFile(tmp, dest);
                                return;
                            }
                        }
                        safeRemoveSync(tmp);
                        throw new Error(`Сброс докачки (HTTP 416): ${node_path_1.default.basename(dest)}`);
                    }
                    if (!res.ok) {
                        const err = new Error(`HTTP ${res.status} при скачивании ${node_path_1.default.basename(dest)}`);
                        if ((res.status === 403 || res.status === 404) && uIdx < urls.length - 1) {
                            lastErr = err;
                            break;
                        }
                        throw err;
                    }
                    const isPartial = res.status === 206 && existingOffset > 0;
                    const contentLenHeader = res.headers.get('content-length');
                    const contentLen = contentLenHeader ? Number(contentLenHeader) : null;
                    let expectedTotalBytes = null;
                    if (isPartial) {
                        const cr = res.headers.get('content-range') || '';
                        const m = cr.match(/\/(\d+)$/);
                        expectedTotalBytes = m ? Number(m[1]) : contentLen ? existingOffset + contentLen : null;
                    }
                    else {
                        expectedTotalBytes = contentLen;
                    }
                    if (!res.body) {
                        throw new Error(`Пустой ответ сервера при скачивании ${node_path_1.default.basename(dest)}`);
                    }
                    out = node_fs_1.default.createWriteStream(tmp, { flags: isPartial ? 'a' : 'w' });
                    const outStream = out;
                    let outErr = null;
                    outStream.on('error', (e) => {
                        outErr = e;
                    });
                    let receivedThisAttempt = 0;
                    const reader = res.body.getReader();
                    try {
                        while (true) {
                            if (outErr)
                                throw outErr;
                            const { done, value } = await reader.read();
                            if (done)
                                break;
                            if (value && value.byteLength > 0) {
                                resetStallTimer();
                                const buf = Buffer.from(value.buffer, value.byteOffset, value.byteLength);
                                if (!outStream.write(buf)) {
                                    await (0, node_events_1.once)(outStream, 'drain');
                                }
                                receivedThisAttempt += buf.length;
                                options?.onChunk?.(buf.length, expectedTotalBytes);
                            }
                        }
                    }
                    catch (readErr) {
                        if (receivedThisAttempt > 0)
                            keepPartialForResume = true;
                        throw readErr;
                    }
                    finally {
                        try {
                            reader.releaseLock();
                        }
                        catch {
                            // ignore
                        }
                    }
                    if (stallTimer)
                        clearTimeout(stallTimer);
                    outStream.end();
                    await (0, node_events_1.once)(outStream, 'close');
                    out = null;
                    if (outErr)
                        throw outErr;
                    const actualSize = node_fs_1.default.existsSync(tmp) ? node_fs_1.default.statSync(tmp).size : 0;
                    if (expectedTotalBytes && actualSize < expectedTotalBytes) {
                        // Stream closed early before full Content-Length! Keep .part and resume via HTTP Range!
                        keepPartialForResume = true;
                        if (receivedThisAttempt > 0 && resumeBonusUsed < 6) {
                            maxAttempts++;
                            resumeBonusUsed++;
                        }
                        throw new Error(`Загрузка прервалась на ${(actualSize / 1048576).toFixed(1)}/${(expectedTotalBytes / 1048576).toFixed(1)} МБ (${node_path_1.default.basename(dest)})`);
                    }
                    if (options?.sha1 || options?.sha256 || options?.sha512) {
                        const ok = await verifyFileHash(tmp, options.sha1, options.sha512, options.sha256);
                        if (!ok) {
                            safeRemoveSync(tmp);
                            throw new Error(`Контрольная сумма не совпала: ${node_path_1.default.basename(dest)}`);
                        }
                    }
                    else if (dest.toLowerCase().endsWith('.zip') && !isValidZipHeader(tmp)) {
                        safeRemoveSync(tmp);
                        throw new Error(`Сервер вернул повреждённый ZIP-архив для ${node_path_1.default.basename(dest)}`);
                    }
                    await safeReplaceFile(tmp, dest);
                    return;
                }
                catch (err) {
                    if (stallTimer)
                        clearTimeout(stallTimer);
                    if (out) {
                        try {
                            out.destroy();
                            await Promise.race([(0, node_events_1.once)(out, 'close'), new Promise((r) => setTimeout(r, 300))]);
                        }
                        catch {
                            // ignore
                        }
                        out = null;
                    }
                    if (!keepPartialForResume) {
                        safeRemoveSync(tmp);
                    }
                    if (options?.signal?.aborted) {
                        safeRemoveSync(tmp);
                        throw new Error('Загрузка отменена');
                    }
                    const errCause = err?.cause;
                    const netCode = errCause?.code || err?.code;
                    lastErr = timedOut
                        ? new Error(`Таймаут загрузки ${node_path_1.default.basename(dest)} (нет данных 45 с)`)
                        : netCode === 'EAI_AGAIN' || netCode === 'ENOTFOUND'
                            ? new Error(`Временный сбой DNS (${netCode}) при скачивании ${node_path_1.default.basename(dest)}`)
                            : netCode === 'ECONNRESET' || netCode === 'ETIMEDOUT' || netCode === 'UND_ERR_CONNECT_TIMEOUT'
                                ? new Error(`Обрыв соединения (${netCode}) при скачивании ${node_path_1.default.basename(dest)}`)
                                : err instanceof Error
                                    ? err
                                    : new Error(String(err));
                    if (attempt < maxAttempts - 1) {
                        const backoff = Math.min(4000, 700 * (attempt + 1));
                        await new Promise((r) => setTimeout(r, backoff));
                    }
                }
                finally {
                    if (stallTimer)
                        clearTimeout(stallTimer);
                    options?.signal?.removeEventListener('abort', onParentAbort);
                }
            }
            // If Node fetch failed due to TLS/truncation, resume & finish via OS native curl (-C - + Schannel)
            if (!options?.signal?.aborted) {
                for (let cTry = 0; cTry < 4; cTry++) {
                    try {
                        await downloadViaSystemCurl(targetUrl, tmp, options?.headers, options?.signal, (added) => {
                            options?.onChunk?.(added, null);
                        });
                        if (options?.sha1 || options?.sha256 || options?.sha512) {
                            const ok = await verifyFileHash(tmp, options.sha1, options.sha512, options.sha256);
                            if (!ok) {
                                safeRemoveSync(tmp);
                                throw new Error(`Контрольная сумма не совпала: ${node_path_1.default.basename(dest)}`);
                            }
                        }
                        else if (dest.toLowerCase().endsWith('.zip') && !isValidZipHeader(tmp)) {
                            safeRemoveSync(tmp);
                            throw new Error(`Сервер вернул повреждённый ZIP-архив для ${node_path_1.default.basename(dest)}`);
                        }
                        await safeReplaceFile(tmp, dest);
                        return;
                    }
                    catch (curlErr) {
                        if (options?.signal?.aborted) {
                            safeRemoveSync(tmp);
                            throw new Error('Загрузка отменена');
                        }
                        lastErr = curlErr instanceof Error ? curlErr : lastErr;
                        if (cTry < 3) {
                            await new Promise((r) => setTimeout(r, 1200 * (cTry + 1)));
                        }
                    }
                }
            }
            safeRemoveSync(tmp);
        }
        throw lastErr || new Error(`Не удалось скачать ${node_path_1.default.basename(dest)}`);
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
                        fallbackUrls: item.fallbackUrls,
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
