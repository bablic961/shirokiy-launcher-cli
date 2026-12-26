"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.SkinServer = void 0;
const node_http_1 = __importDefault(require("node:http"));
const node_fs_1 = __importDefault(require("node:fs"));
const node_path_1 = __importDefault(require("node:path"));
const node_crypto_1 = __importDefault(require("node:crypto"));
const downloader_1 = require("./downloader");
function stripUuid(uuid) {
    return uuid.replace(/-/g, '').toLowerCase();
}
function loadOrCreateKeyPair(skinsDir) {
    const keyFile = node_path_1.default.join(skinsDir, 'yggdrasil-key.json');
    if (node_fs_1.default.existsSync(keyFile)) {
        try {
            const parsed = JSON.parse(node_fs_1.default.readFileSync(keyFile, 'utf-8'));
            if (parsed.publicKeyPem && parsed.privateKeyPem)
                return parsed;
        }
        catch {
            // Regenerate below
        }
    }
    const { publicKey, privateKey } = node_crypto_1.default.generateKeyPairSync('rsa', {
        modulusLength: 2048,
        publicKeyEncoding: { type: 'spki', format: 'pem' },
        privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
    });
    const cache = { publicKeyPem: publicKey, privateKeyPem: privateKey };
    node_fs_1.default.mkdirSync(skinsDir, { recursive: true });
    node_fs_1.default.writeFileSync(keyFile, JSON.stringify(cache, null, 2), 'utf-8');
    return cache;
}
class SkinServer {
    store;
    server = null;
    port = 0;
    keys;
    skinsDir;
    constructor(store) {
        this.store = store;
        this.skinsDir = node_path_1.default.join(store.getSettings().dataDir, 'skins');
        node_fs_1.default.mkdirSync(this.skinsDir, { recursive: true });
        this.keys = loadOrCreateKeyPair(this.skinsDir);
    }
    getBaseUrl() {
        if (!this.port)
            return '';
        return `http://127.0.0.1:${this.port}`;
    }
    async start() {
        if (this.server && this.port > 0) {
            return this.getBaseUrl();
        }
        return new Promise((resolve, reject) => {
            const srv = node_http_1.default.createServer((req, res) => {
                void this.handleRequest(req, res).catch((err) => {
                    if (!res.headersSent) {
                        res.writeHead(500, { 'Content-Type': 'application/json' });
                    }
                    res.end(JSON.stringify({ error: 'InternalError', errorMessage: String(err) }));
                });
            });
            srv.on('error', reject);
            srv.listen(0, '127.0.0.1', () => {
                const addr = srv.address();
                if (!addr || typeof addr === 'string') {
                    reject(new Error('Не удалось запустить локальный сервер скинов.'));
                    return;
                }
                this.server = srv;
                this.port = addr.port;
                resolve(this.getBaseUrl());
            });
        });
    }
    stop() {
        if (this.server) {
            this.server.close();
            this.server = null;
            this.port = 0;
        }
    }
    signBase64(value) {
        const signer = node_crypto_1.default.createSign('SHA1');
        signer.update(value, 'utf-8');
        signer.end();
        return signer.sign(this.keys.privateKeyPem, 'base64');
    }
    buildProfilePayload(account, unsigned) {
        const id = stripUuid(account.uuid);
        const texturesObj = {};
        const baseUrl = this.getBaseUrl();
        if (account.skin?.localPath && node_fs_1.default.existsSync(account.skin.localPath)) {
            const fileKey = node_path_1.default.basename(account.skin.localPath);
            texturesObj.SKIN = {
                url: `${baseUrl}/textures/${encodeURIComponent(fileKey)}`,
                ...(account.skin.model === 'slim' ? { metadata: { model: 'slim' } } : {}),
            };
        }
        if (account.skin?.capePath && node_fs_1.default.existsSync(account.skin.capePath)) {
            const capeKey = node_path_1.default.basename(account.skin.capePath);
            texturesObj.CAPE = {
                url: `${baseUrl}/textures/${encodeURIComponent(capeKey)}`,
            };
        }
        const encodedTextures = Buffer.from(JSON.stringify({
            timestamp: Date.now(),
            profileId: id,
            profileName: account.username,
            textures: texturesObj,
        }), 'utf-8').toString('base64');
        const prop = {
            name: 'textures',
            value: encodedTextures,
        };
        if (!unsigned) {
            prop.signature = this.signBase64(encodedTextures);
        }
        return {
            id,
            name: account.username,
            properties: [prop],
        };
    }
    async readBody(req) {
        const chunks = [];
        for await (const chunk of req) {
            chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
        }
        return Buffer.concat(chunks).toString('utf-8');
    }
    async fetchRemoteTexturesByName(username) {
        // 1. Try Ely.by first (works for pirated/offline skins!)
        try {
            const elyRes = await fetch(`https://skinsystem.ely.by/textures/${encodeURIComponent(username)}`, {
                headers: { 'User-Agent': downloader_1.USER_AGENT },
            });
            if (elyRes.ok) {
                const data = (await elyRes.json());
                if (data?.SKIN?.url) {
                    return data;
                }
            }
        }
        catch {
            // Fallback to Mojang
        }
        // 2. Fallback to Mojang official profile textures
        try {
            const profRes = await fetch(`https://api.mojang.com/users/profiles/minecraft/${encodeURIComponent(username)}`, {
                headers: { 'User-Agent': downloader_1.USER_AGENT },
            });
            if (!profRes.ok)
                return null;
            const prof = (await profRes.json());
            const sessRes = await fetch(`https://sessionserver.mojang.com/session/minecraft/profile/${prof.id}`, {
                headers: { 'User-Agent': downloader_1.USER_AGENT },
            });
            if (!sessRes.ok)
                return null;
            const sess = (await sessRes.json());
            const texProp = sess.properties?.find((p) => p.name === 'textures');
            if (!texProp)
                return null;
            const decoded = JSON.parse(Buffer.from(texProp.value, 'base64').toString('utf-8'));
            return decoded.textures || null;
        }
        catch {
            return null;
        }
    }
    async handleRequest(req, res) {
        const rawUrl = req.url || '/';
        const parsed = new URL(rawUrl, 'http://127.0.0.1');
        const pathname = parsed.pathname;
        // 1. Yggdrasil root metadata (required by authlib-injector)
        if (pathname === '/' || pathname === '') {
            res.writeHead(200, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({
                meta: {
                    serverName: 'Shirokiy Skin Service',
                    implementationName: 'shirokiy-yggdrasil',
                    implementationVersion: '1.0.0',
                },
                skinDomains: ['127.0.0.1', 'localhost', 'ely.by', 'textures.minecraft.net'],
                signaturePublickey: this.keys.publicKeyPem,
            }));
            return;
        }
        // 2. Serve local skin/cape PNG textures
        if (pathname.startsWith('/textures/')) {
            const fileName = node_path_1.default.basename(decodeURIComponent(pathname.slice('/textures/'.length)));
            const full = node_path_1.default.join(this.skinsDir, fileName);
            if (node_fs_1.default.existsSync(full) && node_fs_1.default.statSync(full).isFile()) {
                res.writeHead(200, { 'Content-Type': 'image/png', 'Cache-Control': 'no-cache' });
                node_fs_1.default.createReadStream(full).pipe(res);
                return;
            }
            res.writeHead(404);
            res.end();
            return;
        }
        // 3. Session profile lookup by UUID
        const profileMatch = pathname.match(/^\/sessionserver\/session\/minecraft\/profile\/([0-9a-f-]+)$/i);
        if (profileMatch) {
            const targetUuid = stripUuid(profileMatch[1]);
            const unsigned = parsed.searchParams.get('unsigned') === 'true';
            const acc = this.store.getAccounts().find((a) => stripUuid(a.uuid) === targetUuid);
            if (acc) {
                res.writeHead(200, { 'Content-Type': 'application/json' });
                res.end(JSON.stringify(this.buildProfilePayload(acc, unsigned)));
                return;
            }
            res.writeHead(204);
            res.end();
            return;
        }
        // 4. Bulk name → profile lookup
        if (pathname === '/api/profiles/minecraft' && req.method === 'POST') {
            const body = await this.readBody(req);
            let names = [];
            try {
                names = JSON.parse(body);
            }
            catch {
                names = [];
            }
            const accounts = this.store.getAccounts();
            const out = names
                .map((n) => accounts.find((a) => a.username.toLowerCase() === String(n).toLowerCase()))
                .filter((a) => Boolean(a))
                .map((a) => ({ id: stripUuid(a.uuid), name: a.username }));
            res.writeHead(200, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify(out));
            return;
        }
        // 5. hasJoined passthrough for LAN/offline skin sharing
        if (pathname === '/sessionserver/session/minecraft/hasJoined') {
            const username = parsed.searchParams.get('username') || '';
            const localAcc = this.store.getAccounts().find((a) => a.username.toLowerCase() === username.toLowerCase());
            if (localAcc) {
                res.writeHead(200, { 'Content-Type': 'application/json' });
                res.end(JSON.stringify(this.buildProfilePayload(localAcc, false)));
                return;
            }
            // Proxy unknown offline usernames through Ely.by / Mojang so other players' skins appear!
            const remoteTex = await this.fetchRemoteTexturesByName(username);
            if (remoteTex) {
                const fakeId = node_crypto_1.default.createHash('md5').update(`OfflinePlayer:${username}`, 'utf-8').digest('hex');
                const encoded = Buffer.from(JSON.stringify({ timestamp: Date.now(), profileId: fakeId, profileName: username, textures: remoteTex }), 'utf-8').toString('base64');
                res.writeHead(200, { 'Content-Type': 'application/json' });
                res.end(JSON.stringify({
                    id: fakeId,
                    name: username,
                    properties: [{ name: 'textures', value: encoded, signature: this.signBase64(encoded) }],
                }));
                return;
            }
            res.writeHead(204);
            res.end();
            return;
        }
        // 6. join endpoint (allow offline sessions cleanly)
        if (pathname === '/sessionserver/session/minecraft/join' && req.method === 'POST') {
            res.writeHead(204);
            res.end();
            return;
        }
        // 7. Authlib-injector pre-check fallback for offline token refresh
        if (pathname.startsWith('/authserver/')) {
            res.writeHead(204);
            res.end();
            return;
        }
        res.writeHead(404, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'NotFound', errorMessage: `Unknown path: ${pathname}` }));
    }
    pngToDataUrl(filePath) {
        const buf = node_fs_1.default.readFileSync(filePath);
        return `data:image/png;base64,${buf.toString('base64')}`;
    }
    saveAccountSkin(accountId, updater) {
        const accounts = this.store.getAccounts();
        const idx = accounts.findIndex((a) => a.id === accountId);
        if (idx === -1)
            throw new Error('Аккаунт не найден.');
        const nextSkin = updater(accounts[idx].skin);
        accounts[idx] = { ...accounts[idx], skin: nextSkin };
        this.store.saveAccounts(accounts);
        return accounts[idx];
    }
    setSkinFromFile(accountId, sourceFile, model) {
        if (!node_fs_1.default.existsSync(sourceFile))
            throw new Error('Файл скина не найден.');
        const buf = node_fs_1.default.readFileSync(sourceFile);
        // Validate PNG signature
        const pngSig = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
        if (buf.length < 24 || !buf.subarray(0, 8).equals(pngSig)) {
            throw new Error('Выберите корректный PNG-файл скина (64×64 или 64×32).');
        }
        const safeId = accountId.replace(/[^a-z0-9_-]/gi, '_');
        const dest = node_path_1.default.join(this.skinsDir, `skin-${safeId}-${Date.now()}.png`);
        node_fs_1.default.writeFileSync(dest, buf);
        const dataUrl = `data:image/png;base64,${buf.toString('base64')}`;
        return this.saveAccountSkin(accountId, (prev) => ({
            model,
            localPath: dest,
            capePath: prev?.capePath,
            source: 'local',
            previewDataUrl: dataUrl,
            updatedAt: new Date().toISOString(),
        }));
    }
    setSkinFromDataUrl(accountId, dataUrl, model) {
        const match = dataUrl.match(/^data:image\/png;base64,([A-Za-z0-9+/=]+)$/);
        if (!match) {
            throw new Error('Некорректный формат PNG из редактора скинов.');
        }
        const buf = Buffer.from(match[1], 'base64');
        const safeId = accountId.replace(/[^a-z0-9_-]/gi, '_');
        const dest = node_path_1.default.join(this.skinsDir, `skin-${safeId}-${Date.now()}.png`);
        node_fs_1.default.writeFileSync(dest, buf);
        return this.saveAccountSkin(accountId, (prev) => ({
            model,
            localPath: dest,
            capePath: prev?.capePath,
            source: 'local',
            previewDataUrl: dataUrl,
            updatedAt: new Date().toISOString(),
        }));
    }
    setCapeFromFile(accountId, sourceFile) {
        if (!node_fs_1.default.existsSync(sourceFile))
            throw new Error('Файл плаща не найден.');
        const buf = node_fs_1.default.readFileSync(sourceFile);
        const pngSig = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
        if (buf.length < 24 || !buf.subarray(0, 8).equals(pngSig)) {
            throw new Error('Выберите корректный PNG-файл плаща.');
        }
        const safeId = accountId.replace(/[^a-z0-9_-]/gi, '_');
        const dest = node_path_1.default.join(this.skinsDir, `cape-${safeId}-${Date.now()}.png`);
        node_fs_1.default.writeFileSync(dest, buf);
        return this.saveAccountSkin(accountId, (prev) => ({
            model: prev?.model || 'default',
            localPath: prev?.localPath,
            capePath: dest,
            source: prev?.source || 'local',
            previewDataUrl: prev?.previewDataUrl,
            updatedAt: new Date().toISOString(),
        }));
    }
    async fetchSkinByUsername(accountId, source, targetUsername) {
        const cleanName = targetUsername.trim();
        if (!cleanName)
            throw new Error('Укажите никнейм для загрузки скина.');
        let skinUrl;
        let model = 'default';
        if (source === 'elyby') {
            const res = await fetch(`https://skinsystem.ely.by/textures/${encodeURIComponent(cleanName)}`, {
                headers: { 'User-Agent': downloader_1.USER_AGENT },
            });
            if (!res.ok)
                throw new Error(`Скин «${cleanName}» не найден на Ely.by.`);
            const data = (await res.json());
            skinUrl = data.SKIN?.url;
            if (data.SKIN?.metadata?.model === 'slim')
                model = 'slim';
        }
        else {
            const profRes = await fetch(`https://api.mojang.com/users/profiles/minecraft/${encodeURIComponent(cleanName)}`, {
                headers: { 'User-Agent': downloader_1.USER_AGENT },
            });
            if (!profRes.ok)
                throw new Error(`Игрок «${cleanName}» не найден в Mojang.`);
            const prof = (await profRes.json());
            const sessRes = await fetch(`https://sessionserver.mojang.com/session/minecraft/profile/${prof.id}`, {
                headers: { 'User-Agent': downloader_1.USER_AGENT },
            });
            if (!sessRes.ok)
                throw new Error('Не удалось загрузить текстуры Mojang.');
            const sess = (await sessRes.json());
            const prop = sess.properties?.find((p) => p.name === 'textures');
            if (prop) {
                const decoded = JSON.parse(Buffer.from(prop.value, 'base64').toString('utf-8'));
                skinUrl = decoded.textures?.SKIN?.url;
                if (decoded.textures?.SKIN?.metadata?.model === 'slim')
                    model = 'slim';
            }
        }
        if (!skinUrl)
            throw new Error(`У игрока «${cleanName}» нет пользовательского скина.`);
        const imgRes = await fetch(skinUrl, { headers: { 'User-Agent': downloader_1.USER_AGENT } });
        if (!imgRes.ok)
            throw new Error(`Не удалось скачать PNG скина (${imgRes.status}).`);
        const buf = Buffer.from(await imgRes.arrayBuffer());
        const safeId = accountId.replace(/[^a-z0-9_-]/gi, '_');
        const dest = node_path_1.default.join(this.skinsDir, `skin-${safeId}-${Date.now()}.png`);
        node_fs_1.default.writeFileSync(dest, buf);
        return this.saveAccountSkin(accountId, (prev) => ({
            model,
            localPath: dest,
            capePath: prev?.capePath,
            source,
            previewDataUrl: this.pngToDataUrl(dest),
            updatedAt: new Date().toISOString(),
        }));
    }
    clearSkin(accountId) {
        return this.saveAccountSkin(accountId, () => undefined);
    }
}
exports.SkinServer = SkinServer;
