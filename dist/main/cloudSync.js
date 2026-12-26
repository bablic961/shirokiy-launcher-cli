"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.CloudSyncManager = void 0;
exports.decodeSyncCode = decodeSyncCode;
const node_fs_1 = __importDefault(require("node:fs"));
const node_path_1 = __importDefault(require("node:path"));
const node_os_1 = __importDefault(require("node:os"));
const node_net_1 = __importDefault(require("node:net"));
const node_crypto_1 = __importDefault(require("node:crypto"));
const node_child_process_1 = require("node:child_process");
const adm_zip_1 = __importDefault(require("adm-zip"));
const downloader_1 = require("./downloader");
const DEFAULT_SYNC_REPO = 'shirokiy-cloud-saves';
const SYNC_PREFIX = 'SHIROKIY-SYNC-';
function getLocalLanIp() {
    const nets = node_os_1.default.networkInterfaces();
    for (const name of Object.keys(nets)) {
        for (const iface of nets[name] || []) {
            if (iface.family === 'IPv4' && !iface.internal) {
                return iface.address;
            }
        }
    }
    return '127.0.0.1';
}
function checksum4(str) {
    let sum = 0;
    for (let i = 0; i < str.length; i++) {
        sum = (sum * 31 + str.charCodeAt(i)) % 1296;
    }
    return sum.toString(36).toUpperCase().padStart(2, '0');
}
function encodeBoreSyncCode(port) {
    const body = `B${port.toString(36).toUpperCase().padStart(4, '0')}`;
    return `${SYNC_PREFIX}${body}${checksum4(body)}`;
}
function encodeLanSyncCode(ip, port) {
    const parts = ip.split('.').map((n) => parseInt(n, 10) || 0);
    const ipHex = parts.map((p) => p.toString(16).padStart(2, '0')).join('').toUpperCase();
    const portHex = port.toString(16).padStart(4, '0').toUpperCase();
    return `${SYNC_PREFIX}L${ipHex}${portHex}`;
}
function decodeSyncCode(code, defaultBoreHost = 'bore.pub') {
    const clean = code.trim().toUpperCase().replace(/^SHIROKIY-SYNC-/, '');
    if (clean.startsWith('B') && clean.length >= 6) {
        const body = clean.slice(0, -2);
        const check = clean.slice(-2);
        if (checksum4(body) !== check) {
            throw new Error('Неверная контрольная сумма кода синхронизации.');
        }
        const port = parseInt(body.slice(1), 36);
        if (!Number.isFinite(port) || port <= 0 || port > 65535) {
            throw new Error('Некорректный порт в коде синхронизации.');
        }
        return { host: defaultBoreHost, port, type: 'bore' };
    }
    if (clean.startsWith('L') && clean.length === 13) {
        const hex = clean.slice(1);
        const octets = [
            parseInt(hex.slice(0, 2), 16),
            parseInt(hex.slice(2, 4), 16),
            parseInt(hex.slice(4, 6), 16),
            parseInt(hex.slice(6, 8), 16),
        ];
        const port = parseInt(hex.slice(8, 12), 16);
        if (octets.some((o) => Number.isNaN(o)) || !Number.isFinite(port) || port <= 0) {
            throw new Error('Некорректный LAN-код синхронизации.');
        }
        return { host: octets.join('.'), port, type: 'lan' };
    }
    throw new Error('Формат кода должен быть SHIROKIY-SYNC-XXXX.');
}
function slugifyWorld(name) {
    const hash = node_crypto_1.default.createHash('sha1').update(name, 'utf-8').digest('hex').slice(0, 6);
    const ascii = name
        .toLowerCase()
        .replace(/[^a-z0-9_-]+/g, '-')
        .replace(/^-+|-+$/g, '')
        .slice(0, 28);
    return ascii ? `${ascii}-${hash}` : `world-${hash}`;
}
function dirSizeAndMtime(dir) {
    let sizeBytes = 0;
    let mtimeMs = 0;
    const walk = (d) => {
        let entries;
        try {
            entries = node_fs_1.default.readdirSync(d, { withFileTypes: true });
        }
        catch {
            return;
        }
        for (const ent of entries) {
            const full = node_path_1.default.join(d, ent.name);
            if (ent.isDirectory()) {
                walk(full);
            }
            else if (ent.isFile()) {
                try {
                    const st = node_fs_1.default.statSync(full);
                    sizeBytes += st.size;
                    if (st.mtimeMs > mtimeMs)
                        mtimeMs = st.mtimeMs;
                }
                catch {
                    // Ignore locked/vanished file
                }
            }
        }
    };
    walk(dir);
    return { sizeBytes, mtimeMs };
}
function sanitizeWorldFolderName(name) {
    const cleaned = node_path_1.default.basename(name).replace(/[<>:"/\\|?*\x00-\x1f]/g, '_').trim();
    if (!cleaned || cleaned === '.' || cleaned === '..') {
        throw new Error('Некорректное имя папки мира.');
    }
    return cleaned;
}
class CloudSyncManager {
    store;
    mcCore;
    constructor(store, mcCore) {
        this.store = store;
        this.mcCore = mcCore;
    }
    listLocalWorlds(instanceId) {
        const inst = this.mcCore.getInstance(instanceId);
        if (!inst)
            throw new Error('Сборка не найдена.');
        const savesDir = node_path_1.default.join(inst.dir, 'saves');
        if (!node_fs_1.default.existsSync(savesDir))
            return [];
        const out = [];
        for (const ent of node_fs_1.default.readdirSync(savesDir, { withFileTypes: true })) {
            if (!ent.isDirectory())
                continue;
            const worldDir = node_path_1.default.join(savesDir, ent.name);
            if (!node_fs_1.default.existsSync(node_path_1.default.join(worldDir, 'level.dat')))
                continue;
            const { sizeBytes, mtimeMs } = dirSizeAndMtime(worldDir);
            out.push({
                name: ent.name,
                dir: worldDir,
                sizeBytes,
                updatedAt: new Date(mtimeMs || Date.now()).toISOString(),
            });
        }
        return out.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
    }
    resolveGitHubToken() {
        const saved = this.store.getSettings().githubSyncToken?.trim();
        if (saved)
            return saved;
        const envTok = process.env.GITHUB_TOKEN?.trim() || process.env.GH_TOKEN?.trim();
        if (envTok)
            return envTok;
        try {
            const tok = (0, node_child_process_1.execFileSync)('gh', ['auth', 'token'], {
                encoding: 'utf-8',
                timeout: 3000,
                stdio: ['ignore', 'pipe', 'ignore'],
            }).trim();
            return tok || null;
        }
        catch {
            return null;
        }
    }
    getRepoName() {
        const raw = this.store.getSettings().githubSyncRepo?.trim();
        return raw || DEFAULT_SYNC_REPO;
    }
    async zipWorld(worldDir) {
        if (!node_fs_1.default.existsSync(worldDir) || !node_fs_1.default.existsSync(node_path_1.default.join(worldDir, 'level.dat'))) {
            throw new Error(`В папке «${worldDir}» не найден мир Minecraft (level.dat).`);
        }
        const tmpDir = node_path_1.default.join(node_os_1.default.tmpdir(), 'shirokiy-world-sync');
        node_fs_1.default.mkdirSync(tmpDir, { recursive: true });
        const zipPath = node_path_1.default.join(tmpDir, `world-${Date.now()}-${Math.random().toString(16).slice(2, 8)}.zip`);
        const zip = new adm_zip_1.default();
        const addDir = (curDir, relPrefix) => {
            for (const ent of node_fs_1.default.readdirSync(curDir, { withFileTypes: true })) {
                if (ent.name === 'session.lock')
                    continue;
                const full = node_path_1.default.join(curDir, ent.name);
                const rel = relPrefix ? `${relPrefix}/${ent.name}` : ent.name;
                if (ent.isDirectory()) {
                    addDir(full, rel);
                }
                else if (ent.isFile()) {
                    zip.addLocalFile(full, relPrefix || undefined);
                }
            }
        };
        addDir(worldDir, '');
        zip.writeZip(zipPath);
        const sizeBytes = node_fs_1.default.statSync(zipPath).size;
        const sha256 = await (0, downloader_1.computeFileHash)(zipPath, 'sha256');
        return { zipPath, sizeBytes, sha256 };
    }
    extractWorldIntoInstance(zipPath, targetInstanceId, worldName) {
        const inst = this.mcCore.getInstance(targetInstanceId);
        if (!inst)
            throw new Error('Целевая сборка не найдена.');
        const safeName = sanitizeWorldFolderName(worldName);
        const savesDir = node_path_1.default.join(inst.dir, 'saves');
        node_fs_1.default.mkdirSync(savesDir, { recursive: true });
        const destDir = node_path_1.default.join(savesDir, safeName);
        if (node_fs_1.default.existsSync(destDir)) {
            const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
            const backupDir = node_path_1.default.join(savesDir, `${safeName}.backup-${stamp}`);
            node_fs_1.default.renameSync(destDir, backupDir);
        }
        node_fs_1.default.mkdirSync(destDir, { recursive: true });
        const zip = new adm_zip_1.default(zipPath);
        zip.extractAllTo(destDir, true);
        return destDir;
    }
    async ghJson(url, token, init) {
        const headers = {
            Accept: 'application/vnd.github+json',
            Authorization: `Bearer ${token}`,
            'User-Agent': downloader_1.USER_AGENT,
            'X-GitHub-Api-Version': '2022-11-28',
            ...(init?.headers || {}),
        };
        const res = await fetch(url, { ...init, headers });
        const text = await res.text();
        let parsed = {};
        if (text) {
            try {
                parsed = JSON.parse(text);
            }
            catch {
                parsed = { message: text };
            }
        }
        return { status: res.status, data: parsed };
    }
    async ensurePrivateSyncRepo(token) {
        const userRes = await this.ghJson('https://api.github.com/user', token);
        if (userRes.status !== 200 || !userRes.data.login) {
            throw new Error(`Не удалось авторизоваться в GitHub API: ${userRes.data.message || userRes.status}`);
        }
        const login = userRes.data.login;
        const repo = this.getRepoName();
        const check = await this.ghJson(`https://api.github.com/repos/${encodeURIComponent(login)}/${encodeURIComponent(repo)}`, token);
        if (check.status === 200) {
            return { login, repo };
        }
        if (check.status !== 404) {
            throw new Error(`Ошибка проверки репозитория ${login}/${repo}: ${check.data.message || check.status}`);
        }
        const created = await this.ghJson('https://api.github.com/user/repos', token, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                name: repo,
                private: true,
                auto_init: true,
                description: 'Shirokiy Launcher private cloud world saves (free tier)',
            }),
        });
        if (created.status !== 201) {
            throw new Error(`Не удалось создать приватный репозиторий ${repo}: ${created.data.message || created.status}`);
        }
        return { login, repo };
    }
    async listGitHubWorlds() {
        const token = this.resolveGitHubToken();
        if (!token) {
            throw new Error('GitHub токен не найден. Войдите через gh auth login или сохраните токен (scope: repo) в Настройках синхронизации.');
        }
        const userRes = await this.ghJson('https://api.github.com/user', token);
        if (userRes.status !== 200 || !userRes.data.login) {
            throw new Error('Недействительный GitHub токен.');
        }
        const repo = this.getRepoName();
        const relRes = await this.ghJson(`https://api.github.com/repos/${encodeURIComponent(userRes.data.login)}/${encodeURIComponent(repo)}/releases?per_page=50`, token);
        if (relRes.status === 404)
            return [];
        if (relRes.status !== 200 || !Array.isArray(relRes.data))
            return [];
        const records = [];
        for (const rel of relRes.data) {
            if (!rel.tag_name.startsWith('world-'))
                continue;
            const asset = (rel.assets || []).find((a) => a.name === 'world.zip');
            if (!asset)
                continue;
            let meta = {};
            if (rel.body) {
                try {
                    meta = JSON.parse(rel.body);
                }
                catch {
                    // Fallback to tag metadata
                }
            }
            records.push({
                slug: rel.tag_name.replace(/^world-/, ''),
                worldName: meta.worldName || rel.tag_name.replace(/^world-/, ''),
                instanceName: meta.instanceName || 'Unknown',
                mcVersion: meta.mcVersion || 'Unknown',
                sizeBytes: meta.sizeBytes || asset.size,
                sha256: meta.sha256 || '',
                updatedAt: meta.updatedAt || rel.published_at || '',
                downloadUrl: asset.url,
                tagName: rel.tag_name,
            });
        }
        return records.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
    }
    async pushWorldToGitHub(instanceId, worldName) {
        const token = this.resolveGitHubToken();
        if (!token) {
            throw new Error('GitHub токен не найден. Войдите через gh auth login или сохраните токен (scope: repo) в меню облачной синхронизации.');
        }
        const inst = this.mcCore.getInstance(instanceId);
        if (!inst)
            throw new Error('Сборка не найдена.');
        const worldDir = node_path_1.default.join(inst.dir, 'saves', worldName);
        const { zipPath, sizeBytes, sha256 } = await this.zipWorld(worldDir);
        try {
            const { login, repo } = await this.ensurePrivateSyncRepo(token);
            const slug = slugifyWorld(worldName);
            const tagName = `world-${slug}`;
            const updatedAt = new Date().toISOString();
            const meta = {
                slug,
                worldName,
                instanceName: inst.name,
                mcVersion: inst.mcVersion,
                sizeBytes,
                sha256,
                updatedAt,
                tagName,
            };
            const existing = await this.ghJson(`https://api.github.com/repos/${encodeURIComponent(login)}/${encodeURIComponent(repo)}/releases/tags/${encodeURIComponent(tagName)}`, token);
            let releaseId;
            let uploadUrlTemplate;
            if (existing.status === 200 && existing.data.id && existing.data.upload_url) {
                releaseId = existing.data.id;
                uploadUrlTemplate = existing.data.upload_url;
                for (const a of existing.data.assets || []) {
                    if (a.name === 'world.zip') {
                        await fetch(`https://api.github.com/repos/${encodeURIComponent(login)}/${encodeURIComponent(repo)}/releases/assets/${a.id}`, {
                            method: 'DELETE',
                            headers: {
                                Authorization: `Bearer ${token}`,
                                'User-Agent': downloader_1.USER_AGENT,
                            },
                        });
                    }
                }
                await this.ghJson(`https://api.github.com/repos/${encodeURIComponent(login)}/${encodeURIComponent(repo)}/releases/${releaseId}`, token, {
                    method: 'PATCH',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({
                        name: worldName,
                        body: JSON.stringify(meta),
                    }),
                });
            }
            else {
                const created = await this.ghJson(`https://api.github.com/repos/${encodeURIComponent(login)}/${encodeURIComponent(repo)}/releases`, token, {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({
                        tag_name: tagName,
                        name: worldName,
                        body: JSON.stringify(meta),
                    }),
                });
                if (created.status !== 201 || !created.data.id || !created.data.upload_url) {
                    throw new Error(`Не удалось создать облачный снимок: ${created.data.message || created.status}`);
                }
                releaseId = created.data.id;
                uploadUrlTemplate = created.data.upload_url;
            }
            const uploadUrl = uploadUrlTemplate.replace(/\{.*$/, '') + '?name=world.zip';
            const zipBuf = node_fs_1.default.readFileSync(zipPath);
            const upRes = await fetch(uploadUrl, {
                method: 'POST',
                headers: {
                    Authorization: `Bearer ${token}`,
                    'Content-Type': 'application/zip',
                    'Content-Length': String(zipBuf.length),
                    'User-Agent': downloader_1.USER_AGENT,
                },
                body: zipBuf,
            });
            if (!upRes.ok) {
                throw new Error(`Ошибка загрузки world.zip на GitHub (${upRes.status}).`);
            }
            const uploaded = (await upRes.json());
            meta.downloadUrl = uploaded.url;
            void releaseId;
            return meta;
        }
        finally {
            node_fs_1.default.rmSync(zipPath, { force: true });
        }
    }
    async pullWorldFromGitHub(tagName, targetInstanceId) {
        const token = this.resolveGitHubToken();
        if (!token)
            throw new Error('GitHub токен не найден.');
        const records = await this.listGitHubWorlds();
        const record = records.find((r) => r.tagName === tagName || r.slug === tagName);
        if (!record || !record.downloadUrl) {
            throw new Error(`Облачный мир «${tagName}» не найден.`);
        }
        const res = await fetch(record.downloadUrl, {
            headers: {
                Accept: 'application/octet-stream',
                Authorization: `Bearer ${token}`,
                'User-Agent': downloader_1.USER_AGENT,
            },
            redirect: 'follow',
        });
        if (!res.ok) {
            throw new Error(`Не удалось скачать мир с GitHub (${res.status}).`);
        }
        const tmpDir = node_path_1.default.join(node_os_1.default.tmpdir(), 'shirokiy-world-sync');
        node_fs_1.default.mkdirSync(tmpDir, { recursive: true });
        const zipPath = node_path_1.default.join(tmpDir, `pull-${Date.now()}.zip`);
        try {
            const buf = Buffer.from(await res.arrayBuffer());
            node_fs_1.default.writeFileSync(zipPath, buf);
            if (record.sha256) {
                const actual = await (0, downloader_1.computeFileHash)(zipPath, 'sha256');
                if (actual.toLowerCase() !== record.sha256.toLowerCase()) {
                    throw new Error('Контрольная сумма SHA-256 не совпала — архив повреждён.');
                }
            }
            const worldDir = this.extractWorldIntoInstance(zipPath, targetInstanceId, record.worldName);
            return { worldDir, record };
        }
        finally {
            node_fs_1.default.rmSync(zipPath, { force: true });
        }
    }
    async shareWorldP2P(instanceId, worldName, options) {
        const inst = this.mcCore.getInstance(instanceId);
        if (!inst)
            throw new Error('Сборка не найдена.');
        const worldDir = node_path_1.default.join(inst.dir, 'saves', worldName);
        const { zipPath, sizeBytes, sha256 } = await this.zipWorld(worldDir);
        const sockets = new Set();
        const server = node_net_1.default.createServer((sock) => {
            sockets.add(sock);
            sock.on('close', () => sockets.delete(sock));
            sock.on('error', () => sock.destroy());
            const header = {
                magic: 'SHIROKIY_WORLD_V1',
                worldName,
                sizeBytes,
                sha256,
            };
            sock.write(JSON.stringify(header) + '\n');
            const stream = node_fs_1.default.createReadStream(zipPath);
            stream.on('error', () => sock.destroy());
            stream.pipe(sock);
        });
        const localPort = await new Promise((resolve, reject) => {
            server.on('error', reject);
            server.listen(0, options?.localOnly ? '127.0.0.1' : '0.0.0.0', () => {
                const addr = server.address();
                if (!addr || typeof addr === 'string') {
                    reject(new Error('Не удалось открыть локальный порт для передачи мира.'));
                    return;
                }
                resolve(addr.port);
            });
        });
        let boreCtrl = null;
        let tunnelType = options?.localOnly ? 'local' : 'lan';
        let syncCode = encodeLanSyncCode(options?.localOnly ? '127.0.0.1' : getLocalLanIp(), localPort);
        let publicPort;
        if (!options?.localOnly) {
            const settings = this.store.getSettings();
            const boreHost = settings.boreServer || 'bore.pub';
            const borePort = settings.borePort || 7835;
            try {
                const opened = await this.openBoreTunnel(boreHost, borePort, localPort, sockets);
                boreCtrl = opened.ctrl;
                publicPort = opened.publicPort;
                tunnelType = 'bore';
                syncCode = encodeBoreSyncCode(opened.publicPort);
            }
            catch {
                // Graceful LAN fallback
                tunnelType = 'lan';
                syncCode = encodeLanSyncCode(getLocalLanIp(), localPort);
            }
        }
        let stopped = false;
        const stop = () => {
            if (stopped)
                return;
            stopped = true;
            for (const s of sockets)
                s.destroy();
            sockets.clear();
            boreCtrl?.destroy();
            server.close();
            node_fs_1.default.rmSync(zipPath, { force: true });
        };
        return { syncCode, tunnelType, localPort, publicPort, worldName, sizeBytes, sha256, stop };
    }
    openBoreTunnel(boreHost, borePort, localPort, sockets) {
        return new Promise((resolve, reject) => {
            let resolved = false;
            let buf = '';
            const ctrl = node_net_1.default.connect({ host: boreHost, port: borePort });
            const timeout = setTimeout(() => {
                if (!resolved) {
                    ctrl.destroy();
                    reject(new Error('Таймаут P2P-релея bore.pub'));
                }
            }, 6000);
            ctrl.on('error', (err) => {
                clearTimeout(timeout);
                if (!resolved)
                    reject(err);
            });
            ctrl.on('connect', () => {
                ctrl.write(JSON.stringify({ Hello: 0 }) + '\n');
            });
            ctrl.on('data', (chunk) => {
                buf += chunk.toString('utf-8');
                let idx;
                while ((idx = buf.indexOf('\n')) !== -1) {
                    const line = buf.slice(0, idx).trim();
                    buf = buf.slice(idx + 1);
                    if (!line)
                        continue;
                    try {
                        const msg = JSON.parse(line);
                        if (msg.Error && !resolved) {
                            clearTimeout(timeout);
                            reject(new Error(msg.Error));
                            return;
                        }
                        if (typeof msg.Hello === 'number' && !resolved) {
                            resolved = true;
                            clearTimeout(timeout);
                            resolve({ ctrl, publicPort: msg.Hello });
                        }
                        else if (msg.Connection) {
                            const remote = node_net_1.default.connect({ host: boreHost, port: borePort });
                            const local = node_net_1.default.connect({ host: '127.0.0.1', port: localPort });
                            sockets.add(remote);
                            sockets.add(local);
                            const done = () => {
                                sockets.delete(remote);
                                sockets.delete(local);
                                remote.destroy();
                                local.destroy();
                            };
                            remote.on('error', done);
                            local.on('error', done);
                            remote.on('close', done);
                            local.on('close', done);
                            remote.on('connect', () => {
                                remote.write(JSON.stringify({ Accept: msg.Connection }) + '\n');
                                remote.pipe(local);
                                local.pipe(remote);
                            });
                        }
                    }
                    catch {
                        // Ignore malformed line
                    }
                }
            });
            ctrl.on('close', () => {
                clearTimeout(timeout);
                if (!resolved)
                    reject(new Error('Соединение с P2P-релеем закрыто.'));
            });
        });
    }
    async receiveWorldP2P(syncCode, targetInstanceId) {
        const boreHost = this.store.getSettings().boreServer || 'bore.pub';
        const target = decodeSyncCode(syncCode, boreHost);
        const tmpDir = node_path_1.default.join(node_os_1.default.tmpdir(), 'shirokiy-world-sync');
        node_fs_1.default.mkdirSync(tmpDir, { recursive: true });
        const zipPath = node_path_1.default.join(tmpDir, `recv-${Date.now()}-${Math.random().toString(16).slice(2, 8)}.zip`);
        try {
            const header = await new Promise((resolve, reject) => {
                const sock = node_net_1.default.connect({ host: target.host, port: target.port });
                let headerBuf = Buffer.alloc(0);
                let headerParsed = null;
                let received = 0;
                let out = null;
                let settled = false;
                const fail = (err) => {
                    if (settled)
                        return;
                    settled = true;
                    clearTimeout(timer);
                    out?.destroy();
                    sock.destroy();
                    reject(err);
                };
                const timer = setTimeout(() => fail(new Error('Таймаут получения мира (30 сек).')), 30_000);
                sock.on('error', (err) => fail(new Error(`Не удалось подключиться к ${target.host}:${target.port}: ${err.message}`)));
                sock.on('data', (chunk) => {
                    if (!headerParsed) {
                        headerBuf = Buffer.concat([headerBuf, chunk]);
                        const nl = headerBuf.indexOf(0x0a);
                        if (nl === -1) {
                            if (headerBuf.length > 16384)
                                fail(new Error('Некорректный заголовок передачи мира.'));
                            return;
                        }
                        try {
                            const parsed = JSON.parse(headerBuf.subarray(0, nl).toString('utf-8'));
                            if (parsed.magic !== 'SHIROKIY_WORLD_V1' || !parsed.worldName || !Number.isFinite(parsed.sizeBytes)) {
                                throw new Error('Неверный формат заголовка мира.');
                            }
                            headerParsed = parsed;
                            out = node_fs_1.default.createWriteStream(zipPath);
                            const rest = headerBuf.subarray(nl + 1);
                            if (rest.length > 0) {
                                received += rest.length;
                                out.write(rest);
                            }
                        }
                        catch (err) {
                            fail(err instanceof Error ? err : new Error(String(err)));
                        }
                    }
                    else if (out) {
                        received += chunk.length;
                        out.write(chunk);
                    }
                    if (headerParsed && received >= headerParsed.sizeBytes && !settled) {
                        settled = true;
                        clearTimeout(timer);
                        const doneHeader = headerParsed;
                        out?.end(() => {
                            sock.destroy();
                            resolve(doneHeader);
                        });
                    }
                });
                sock.on('end', () => {
                    if (settled)
                        return;
                    if (!headerParsed) {
                        fail(new Error('Источник закрыл соединение до отправки заголовка.'));
                    }
                    else if (received < headerParsed.sizeBytes) {
                        fail(new Error(`Передача оборвалась (${received}/${headerParsed.sizeBytes} байт).`));
                    }
                });
            });
            const actualSha = await (0, downloader_1.computeFileHash)(zipPath, 'sha256');
            if (actualSha.toLowerCase() !== header.sha256.toLowerCase()) {
                throw new Error('Контрольная сумма SHA-256 не совпала — передача повреждена.');
            }
            const worldDir = this.extractWorldIntoInstance(zipPath, targetInstanceId, header.worldName);
            return { worldName: header.worldName, worldDir, sizeBytes: header.sizeBytes, sha256: actualSha };
        }
        finally {
            node_fs_1.default.rmSync(zipPath, { force: true });
        }
    }
}
exports.CloudSyncManager = CloudSyncManager;
