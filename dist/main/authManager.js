"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.AuthManager = void 0;
exports.generateOfflineUuid = generateOfflineUuid;
const node_crypto_1 = __importDefault(require("node:crypto"));
const node_fs_1 = __importDefault(require("node:fs"));
const node_path_1 = __importDefault(require("node:path"));
const downloader_1 = require("./downloader");
const MS_REDIRECT_URI = 'https://login.live.com/oauth20_desktop.srf';
const MS_SCOPE = 'service::user.auth.xboxlive.com::MBI_SSL';
const DEFAULT_MS_CLIENT_ID = '00000000402b5328';
function generateOfflineUuid(username) {
    const hash = node_crypto_1.default.createHash('md5').update(`OfflinePlayer:${username}`, 'utf-8').digest();
    hash[6] = (hash[6] & 0x0f) | 0x30;
    hash[8] = (hash[8] & 0x3f) | 0x80;
    const hex = hash.toString('hex');
    return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20, 32)}`;
}
function formatUuid(raw) {
    const clean = raw.replace(/-/g, '').toLowerCase();
    if (clean.length !== 32)
        return raw;
    return `${clean.slice(0, 8)}-${clean.slice(8, 12)}-${clean.slice(12, 16)}-${clean.slice(16, 20)}-${clean.slice(20, 32)}`;
}
class AuthManager {
    store;
    downloader;
    constructor(store, downloader) {
        this.store = store;
        this.downloader = downloader;
    }
    getAccounts() {
        const accounts = this.store.getAccounts();
        if (accounts.length === 0) {
            const def = this.addOfflineAccount('Player');
            return [def];
        }
        if (!accounts.some((a) => a.active)) {
            accounts[0].active = true;
            this.store.saveAccounts(accounts);
        }
        return accounts;
    }
    getActiveAccount() {
        const list = this.getAccounts();
        return list.find((a) => a.active) || list[0];
    }
    setActiveAccount(id) {
        const accounts = this.store.getAccounts().map((a) => ({
            ...a,
            active: a.id === id,
        }));
        this.store.saveAccounts(accounts);
        return accounts;
    }
    removeAccount(id) {
        let accounts = this.store.getAccounts().filter((a) => a.id !== id);
        if (accounts.length > 0 && !accounts.some((a) => a.active)) {
            accounts[0].active = true;
        }
        this.store.saveAccounts(accounts);
        return accounts.length > 0 ? accounts : this.getAccounts();
    }
    upsertAccount(account) {
        const accounts = this.store.getAccounts().map((a) => ({ ...a, active: false }));
        const existingIdx = accounts.findIndex((a) => a.id === account.id);
        if (existingIdx !== -1) {
            accounts[existingIdx] = { ...account, active: true };
        }
        else {
            accounts.push({ ...account, active: true });
        }
        this.store.saveAccounts(accounts);
        return { ...account, active: true };
    }
    addOfflineAccount(username) {
        const trimmed = username.trim().replace(/[^a-zA-Z0-9_]/g, '').slice(0, 16);
        if (trimmed.length < 3) {
            throw new Error('Никнейм должен содержать от 3 до 16 символов (латиница, цифры, _).');
        }
        const uuid = generateOfflineUuid(trimmed);
        const acc = {
            id: `offline:${trimmed.toLowerCase()}`,
            type: 'offline',
            username: trimmed,
            uuid,
            accessToken: '0',
            active: true,
        };
        return this.upsertAccount(acc);
    }
    openMicrosoftOAuthPopup(parentWindow) {
        let ElectronBrowserWindow = null;
        try {
            // Lazy require so CLI/TUI works outside Electron without installing electron.
            ElectronBrowserWindow = require('electron')?.BrowserWindow || null;
        }
        catch {
            ElectronBrowserWindow = null;
        }
        if (!ElectronBrowserWindow) {
            return Promise.reject(new Error('Вход через Microsoft OAuth требует десктопную версию Shirokiy Launcher (авторизуйтесь там один раз — CLI автоматически подхватит сохранённую сессию). В терминале доступны Offline и Ely.by.'));
        }
        const clientId = this.store.getSettings().microsoftClientId || DEFAULT_MS_CLIENT_ID;
        const authUrl = new URL('https://login.live.com/oauth20_authorize.srf');
        authUrl.searchParams.set('client_id', clientId);
        authUrl.searchParams.set('response_type', 'code');
        authUrl.searchParams.set('scope', MS_SCOPE);
        authUrl.searchParams.set('redirect_uri', MS_REDIRECT_URI);
        authUrl.searchParams.set('prompt', 'select_account');
        return new Promise((resolve, reject) => {
            let settled = false;
            const win = new ElectronBrowserWindow({
                width: 520,
                height: 680,
                parent: parentWindow || undefined,
                modal: Boolean(parentWindow),
                backgroundColor: '#181a1f',
                title: 'Вход в Microsoft',
                autoHideMenuBar: true,
                webPreferences: {
                    nodeIntegration: false,
                    contextIsolation: true,
                    partition: `ms-oauth-${Date.now()}`,
                },
            });
            const handleRedirectUrl = (rawUrl) => {
                if (!rawUrl.startsWith(MS_REDIRECT_URI))
                    return false;
                if (settled)
                    return true;
                settled = true;
                try {
                    const parsed = new URL(rawUrl);
                    const code = parsed.searchParams.get('code');
                    const err = parsed.searchParams.get('error');
                    const errDesc = parsed.searchParams.get('error_description');
                    if (code) {
                        resolve(code);
                    }
                    else {
                        reject(new Error(errDesc || err || 'Microsoft не вернул код авторизации.'));
                    }
                }
                catch {
                    reject(new Error('Не удалось разобрать ответ авторизации Microsoft.'));
                }
                if (!win.isDestroyed())
                    win.close();
                return true;
            };
            win.webContents.on('will-redirect', (event, url) => {
                if (handleRedirectUrl(url))
                    event.preventDefault();
            });
            win.webContents.on('will-navigate', (event, url) => {
                if (handleRedirectUrl(url))
                    event.preventDefault();
            });
            win.webContents.on('did-navigate', (_, url) => {
                handleRedirectUrl(url);
            });
            win.on('closed', () => {
                if (!settled) {
                    settled = true;
                    reject(new Error('Вход через Microsoft отменён.'));
                }
            });
            void win.loadURL(authUrl.toString()).catch((err) => {
                if (!settled) {
                    settled = true;
                    if (!win.isDestroyed())
                        win.close();
                    reject(new Error(`Не удалось открыть страницу Microsoft: ${err.message}`));
                }
            });
        });
    }
    async exchangeLiveCode(code) {
        const clientId = this.store.getSettings().microsoftClientId || DEFAULT_MS_CLIENT_ID;
        const body = new URLSearchParams({
            client_id: clientId,
            code,
            grant_type: 'authorization_code',
            redirect_uri: MS_REDIRECT_URI,
            scope: MS_SCOPE,
        });
        const res = await fetch('https://login.live.com/oauth20_token.srf', {
            method: 'POST',
            headers: {
                'Content-Type': 'application/x-www-form-urlencoded',
                'User-Agent': downloader_1.USER_AGENT,
            },
            body: body.toString(),
        });
        const data = (await res.json());
        if (!res.ok || !data.access_token) {
            throw new Error(String(data.error_description || data.error || `Ошибка обмена токена Microsoft (${res.status})`));
        }
        return {
            accessToken: String(data.access_token),
            refreshToken: data.refresh_token ? String(data.refresh_token) : undefined,
        };
    }
    async authenticateXboxLive(msAccessToken) {
        const tickets = [msAccessToken, `d=${msAccessToken}`];
        let lastStatus = 0;
        for (const rpsTicket of tickets) {
            const xblRes = await fetch('https://user.auth.xboxlive.com/user/authenticate', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
                body: JSON.stringify({
                    Properties: {
                        AuthMethod: 'RPS',
                        SiteName: 'user.auth.xboxlive.com',
                        RpsTicket: rpsTicket,
                    },
                    RelyingParty: 'http://auth.xboxlive.com',
                    TokenType: 'JWT',
                }),
            });
            lastStatus = xblRes.status;
            if (xblRes.ok) {
                const xblData = (await xblRes.json());
                return {
                    token: xblData.Token,
                    uhs: xblData.DisplayClaims.xui[0].uhs,
                };
            }
            if (xblRes.status !== 400 && xblRes.status !== 401) {
                break;
            }
        }
        throw new Error(`Ошибка авторизации Xbox Live (${lastStatus}).`);
    }
    async exchangeMicrosoftTokenForMinecraft(msAccessToken, msRefreshToken) {
        // 1. Xbox Live Authenticate
        const { token: xblToken, uhs } = await this.authenticateXboxLive(msAccessToken);
        // 2. XSTS Authorize
        const xstsRes = await fetch('https://xsts.auth.xboxlive.com/xsts/authorize', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
            body: JSON.stringify({
                Properties: {
                    SandboxId: 'RETAIL',
                    UserTokens: [xblToken],
                },
                RelyingParty: 'rp://api.minecraftservices.com/',
                TokenType: 'JWT',
            }),
        });
        const xstsData = (await xstsRes.json());
        if (!xstsRes.ok || !xstsData.Token) {
            if (xstsData.XErr === 2148916233) {
                throw new Error('К этому аккаунту Microsoft не привязан профиль Xbox.');
            }
            if (xstsData.XErr === 2148916238) {
                throw new Error('Детский аккаунт требует добавления в семью Microsoft.');
            }
            throw new Error(xstsData.Message || `Ошибка XSTS (${xstsRes.status})`);
        }
        // 3. Minecraft login_with_xbox
        const mcRes = await fetch('https://api.minecraftservices.com/authentication/login_with_xbox', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
            body: JSON.stringify({
                identityToken: `XBL3.0 x=${uhs};${xstsData.Token}`,
            }),
        });
        if (!mcRes.ok) {
            throw new Error(`Ошибка входа в Minecraft Services (${mcRes.status})`);
        }
        const mcAuth = (await mcRes.json());
        // 4. Fetch MC profile
        const profRes = await fetch('https://api.minecraftservices.com/minecraft/profile', {
            headers: { Authorization: `Bearer ${mcAuth.access_token}` },
        });
        if (!profRes.ok) {
            throw new Error('На этом аккаунте Microsoft не найдена лицензия Minecraft Java Edition.');
        }
        const profile = (await profRes.json());
        const uuid = formatUuid(profile.id);
        const account = {
            id: `microsoft:${uuid}`,
            type: 'microsoft',
            username: profile.name,
            uuid,
            accessToken: mcAuth.access_token,
            refreshToken: msRefreshToken,
            expiresAt: Date.now() + (mcAuth.expires_in - 60) * 1000,
            avatarUrl: `https://mc-heads.net/avatar/${encodeURIComponent(profile.name)}/64`,
            active: true,
        };
        return this.upsertAccount(account);
    }
    async loginWithMicrosoft(parentWindow = null) {
        const code = await this.openMicrosoftOAuthPopup(parentWindow);
        const { accessToken, refreshToken } = await this.exchangeLiveCode(code);
        return this.exchangeMicrosoftTokenForMinecraft(accessToken, refreshToken);
    }
    async refreshAccountIfNeeded(account) {
        if (account.type !== 'microsoft' || !account.refreshToken)
            return account;
        if (account.expiresAt && account.expiresAt > Date.now() + 60_000)
            return account;
        const clientId = this.store.getSettings().microsoftClientId || DEFAULT_MS_CLIENT_ID;
        const body = new URLSearchParams({
            client_id: clientId,
            grant_type: 'refresh_token',
            refresh_token: account.refreshToken,
            redirect_uri: MS_REDIRECT_URI,
            scope: MS_SCOPE,
        });
        try {
            const res = await fetch('https://login.live.com/oauth20_token.srf', {
                method: 'POST',
                headers: { 'Content-Type': 'application/x-www-form-urlencoded', 'User-Agent': downloader_1.USER_AGENT },
                body: body.toString(),
            });
            if (!res.ok)
                return account;
            const data = (await res.json());
            if (!data.access_token)
                return account;
            return await this.exchangeMicrosoftTokenForMinecraft(data.access_token, data.refresh_token || account.refreshToken);
        }
        catch {
            return account;
        }
    }
    async addYggdrasilAccount(params) {
        const baseUrl = (params.type === 'elyby' ? 'https://authserver.ely.by' : params.serverUrl).replace(/\/+$/, '');
        if (!baseUrl.startsWith('http://') && !baseUrl.startsWith('https://')) {
            throw new Error('Некорректный URL сервера авторизации.');
        }
        const authUrl = params.type === 'elyby'
            ? `${baseUrl}/auth/authenticate`
            : baseUrl.endsWith('/authserver')
                ? `${baseUrl}/authenticate`
                : `${baseUrl}/authserver/authenticate`;
        const res = await fetch(authUrl, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', 'User-Agent': downloader_1.USER_AGENT },
            body: JSON.stringify({
                agent: { name: 'Minecraft', version: 1 },
                username: params.username.trim(),
                password: params.password,
                clientToken: node_crypto_1.default.randomUUID(),
                requestUser: true,
            }),
        });
        const data = (await res.json());
        if (!res.ok || !data.accessToken || !data.selectedProfile) {
            throw new Error(data.errorMessage || data.error || `Ошибка входа (${res.status})`);
        }
        const uuid = formatUuid(data.selectedProfile.id);
        const acc = {
            id: `${params.type}:${uuid}`,
            type: params.type,
            username: data.selectedProfile.name,
            uuid,
            accessToken: data.accessToken,
            authServerUrl: params.type === 'elyby' ? 'https://authserver.ely.by' : baseUrl,
            avatarUrl: params.type === 'elyby'
                ? `https://skinsystem.ely.by/skins/${encodeURIComponent(data.selectedProfile.name)}.png`
                : undefined,
            active: true,
        };
        return this.upsertAccount(acc);
    }
    async ensureAuthlibInjector() {
        const authlibDir = node_path_1.default.join(this.store.getSettings().dataDir, 'authlib');
        node_fs_1.default.mkdirSync(authlibDir, { recursive: true });
        const jarPath = node_path_1.default.join(authlibDir, 'authlib-injector.jar');
        if (node_fs_1.default.existsSync(jarPath) && node_fs_1.default.statSync(jarPath).size > 50_000) {
            return jarPath;
        }
        const metaRes = await fetch('https://authlib-injector.yushi.moe/artifact/latest.json', {
            headers: { 'User-Agent': downloader_1.USER_AGENT },
        });
        if (!metaRes.ok) {
            throw new Error(`Не удалось получить метаданные authlib-injector (${metaRes.status})`);
        }
        const meta = (await metaRes.json());
        await this.downloader.downloadSingle(meta.download_url, jarPath);
        return jarPath;
    }
}
exports.AuthManager = AuthManager;
