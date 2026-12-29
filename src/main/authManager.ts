import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { Account } from '../shared/types';
import { DownloadManager, USER_AGENT } from './downloader';
import { LauncherStore } from './store';

interface SimpleHttpResponse {
  status: number;
  ok: boolean;
  text: string;
}

function requestViaSystemCurl(
  url: string,
  options: { method: string; headers?: Record<string, string>; body?: string; timeoutSec?: number }
): Promise<SimpleHttpResponse> {
  return new Promise((resolve, reject) => {
    const curlBin = process.platform === 'win32' ? 'curl.exe' : 'curl';
    const args: string[] = [
      '-4',
      '-sS',
      '-L',
      '--max-time',
      String(options.timeoutSec ?? 15),
      '-X',
      options.method,
      '-w',
      '\n__SHIROKIY_HTTP_STATUS__:%{http_code}',
    ];
    for (const [k, v] of Object.entries(options.headers || {})) {
      args.push('-H', `${k}: ${v}`);
    }
    if (options.body !== undefined) {
      args.push('--data-binary', '@-');
    }
    args.push(url);

    const child = spawn(curlBin, args, { windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] });
    const outChunks: Buffer[] = [];
    const errChunks: Buffer[] = [];

    child.stdout.on('data', (d: Buffer) => outChunks.push(d));
    child.stderr.on('data', (d: Buffer) => errChunks.push(d));
    child.on('error', (err) => reject(err));
    child.on('close', (code) => {
      const stdout = Buffer.concat(outChunks).toString('utf-8');
      const stderr = Buffer.concat(errChunks).toString('utf-8').trim();
      const marker = '\n__SHIROKIY_HTTP_STATUS__:';
      const idx = stdout.lastIndexOf(marker);
      if (code !== 0 || idx === -1) {
        reject(new Error(stderr || `Сетевая ошибка curl (код ${code})`));
        return;
      }
      const status = Number(stdout.slice(idx + marker.length).trim()) || 0;
      const text = stdout.slice(0, idx);
      resolve({ status, ok: status >= 200 && status < 300, text });
    });

    if (options.body !== undefined) {
      child.stdin.write(options.body, 'utf-8');
    }
    child.stdin.end();
  });
}

async function resilientRequest(
  url: string,
  options: { method?: string; headers?: Record<string, string>; body?: string; timeoutMs?: number } = {}
): Promise<SimpleHttpResponse> {
  const method = options.method || 'GET';
  const headers = { 'User-Agent': USER_AGENT, ...(options.headers || {}) };
  const timeoutMs = options.timeoutMs ?? 8000;

  // 1. Prefer Electron's Chromium network stack (BoringSSL + system proxy) when running in desktop app
  try {
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const electronNet = require('electron')?.net as { fetch?: typeof fetch } | undefined;
    if (electronNet?.fetch) {
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), timeoutMs);
      try {
        const res = await electronNet.fetch(url, { method, headers, body: options.body, signal: ctrl.signal });
        const text = await res.text();
        clearTimeout(timer);
        return { status: res.status, ok: res.ok, text };
      } finally {
        clearTimeout(timer);
      }
    }
  } catch {
    // Not in Electron or net.fetch failed — try Node fetch / system curl below
  }

  // 2. Standard Node fetch with bounded timeout
  let fetchErr: unknown = null;
  try {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), timeoutMs);
    try {
      const res = await fetch(url, { method, headers, body: options.body, signal: ctrl.signal });
      const text = await res.text();
      clearTimeout(timer);
      return { status: res.status, ok: res.ok, text };
    } finally {
      clearTimeout(timer);
    }
  } catch (err) {
    fetchErr = err;
  }

  // 3. Fallback to OS native curl (Windows Schannel TLS / IPv4) when Node OpenSSL resets/times out
  try {
    return await requestViaSystemCurl(url, {
      method,
      headers,
      body: options.body,
      timeoutSec: Math.max(12, Math.ceil(timeoutMs / 1000) + 5),
    });
  } catch (curlErr) {
    const e = fetchErr as Error & { cause?: { code?: string } };
    const code = e?.cause?.code || (e as NodeJS.ErrnoException)?.code;
    throw new Error(
      `Не удалось подключиться к серверу авторизации (${code || (curlErr as Error).message}). Проверьте интернет или VPN.`
    );
  }
}

const MS_REDIRECT_URI = 'https://login.live.com/oauth20_desktop.srf';
const MS_SCOPE = 'service::user.auth.xboxlive.com::MBI_SSL';
const DEFAULT_MS_CLIENT_ID = '00000000402b5328';

export function generateOfflineUuid(username: string): string {
  const hash = crypto.createHash('md5').update(`OfflinePlayer:${username}`, 'utf-8').digest();
  hash[6] = (hash[6] & 0x0f) | 0x30;
  hash[8] = (hash[8] & 0x3f) | 0x80;
  const hex = hash.toString('hex');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20, 32)}`;
}

function formatUuid(raw: string): string {
  const clean = raw.replace(/-/g, '').toLowerCase();
  if (clean.length !== 32) return raw;
  return `${clean.slice(0, 8)}-${clean.slice(8, 12)}-${clean.slice(12, 16)}-${clean.slice(16, 20)}-${clean.slice(20, 32)}`;
}

export class AuthManager {
  private store: LauncherStore;
  private downloader: DownloadManager;

  constructor(store: LauncherStore, downloader: DownloadManager) {
    this.store = store;
    this.downloader = downloader;
  }

  public getAccounts(): Account[] {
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

  public getActiveAccount(): Account {
    const list = this.getAccounts();
    return list.find((a) => a.active) || list[0];
  }

  public setActiveAccount(id: string): Account[] {
    const accounts = this.store.getAccounts().map((a) => ({
      ...a,
      active: a.id === id,
    }));
    this.store.saveAccounts(accounts);
    return accounts;
  }

  public removeAccount(id: string): Account[] {
    let accounts = this.store.getAccounts().filter((a) => a.id !== id);
    if (accounts.length > 0 && !accounts.some((a) => a.active)) {
      accounts[0].active = true;
    }
    this.store.saveAccounts(accounts);
    return accounts.length > 0 ? accounts : this.getAccounts();
  }

  private upsertAccount(account: Account): Account {
    const accounts = this.store.getAccounts().map((a) => ({ ...a, active: false }));
    const existingIdx = accounts.findIndex((a) => a.id === account.id);
    if (existingIdx !== -1) {
      accounts[existingIdx] = { ...account, active: true };
    } else {
      accounts.push({ ...account, active: true });
    }
    this.store.saveAccounts(accounts);
    return { ...account, active: true };
  }

  public addOfflineAccount(username: string): Account {
    const trimmed = username.trim().replace(/[^a-zA-Z0-9_]/g, '').slice(0, 16);
    if (trimmed.length < 3) {
      throw new Error('Никнейм должен содержать от 3 до 16 символов (латиница, цифры, _).');
    }
    const uuid = generateOfflineUuid(trimmed);
    const acc: Account = {
      id: `offline:${trimmed.toLowerCase()}`,
      type: 'offline',
      username: trimmed,
      uuid,
      accessToken: '0',
      active: true,
    };
    return this.upsertAccount(acc);
  }

  private openMicrosoftOAuthPopup(parentWindow: unknown): Promise<string> {
    let ElectronBrowserWindow: (new (options: Record<string, unknown>) => {
      webContents: {
        on(event: string, listener: (...args: any[]) => void): void;
      };
      on(event: string, listener: () => void): void;
      isDestroyed(): boolean;
      close(): void;
      loadURL(url: string): Promise<void>;
    }) | null = null;
    try {
      // Lazy require so CLI/TUI works outside Electron without installing electron.
      ElectronBrowserWindow = require('electron')?.BrowserWindow || null;
    } catch {
      ElectronBrowserWindow = null;
    }
    if (!ElectronBrowserWindow) {
      return Promise.reject(
        new Error(
          'Вход через Microsoft OAuth требует десктопную версию Shirokiy Launcher (авторизуйтесь там один раз — CLI автоматически подхватит сохранённую сессию). В терминале доступны Offline и Ely.by.'
        )
      );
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

      const handleRedirectUrl = (rawUrl: string): boolean => {
        if (!rawUrl.startsWith(MS_REDIRECT_URI)) return false;
        if (settled) return true;
        settled = true;

        try {
          const parsed = new URL(rawUrl);
          const code = parsed.searchParams.get('code');
          const err = parsed.searchParams.get('error');
          const errDesc = parsed.searchParams.get('error_description');
          if (code) {
            resolve(code);
          } else {
            reject(new Error(errDesc || err || 'Microsoft не вернул код авторизации.'));
          }
        } catch {
          reject(new Error('Не удалось разобрать ответ авторизации Microsoft.'));
        }

        if (!win.isDestroyed()) win.close();
        return true;
      };

      win.webContents.on('will-redirect', (event: { preventDefault: () => void }, url: string) => {
        if (handleRedirectUrl(url)) event.preventDefault();
      });
      win.webContents.on('will-navigate', (event: { preventDefault: () => void }, url: string) => {
        if (handleRedirectUrl(url)) event.preventDefault();
      });
      win.webContents.on('did-navigate', (_: unknown, url: string) => {
        handleRedirectUrl(url);
      });
      win.on('closed', () => {
        if (!settled) {
          settled = true;
          reject(new Error('Вход через Microsoft отменён.'));
        }
      });

      void win.loadURL(authUrl.toString()).catch((err: unknown) => {
        if (!settled) {
          settled = true;
          if (!win.isDestroyed()) win.close();
          reject(new Error(`Не удалось открыть страницу Microsoft: ${(err as Error).message}`));
        }
      });
    });
  }

  private async exchangeLiveCode(code: string): Promise<{ accessToken: string; refreshToken?: string }> {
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
        'User-Agent': USER_AGENT,
      },
      body: body.toString(),
    });
    const data = (await res.json()) as Record<string, unknown>;
    if (!res.ok || !data.access_token) {
      throw new Error(String(data.error_description || data.error || `Ошибка обмена токена Microsoft (${res.status})`));
    }
    return {
      accessToken: String(data.access_token),
      refreshToken: data.refresh_token ? String(data.refresh_token) : undefined,
    };
  }

  private async authenticateXboxLive(msAccessToken: string): Promise<{ token: string; uhs: string }> {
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
        const xblData = (await xblRes.json()) as {
          Token: string;
          DisplayClaims: { xui: { uhs: string }[] };
        };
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

  private async exchangeMicrosoftTokenForMinecraft(msAccessToken: string, msRefreshToken?: string): Promise<Account> {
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
    const xstsData = (await xstsRes.json()) as {
      Token?: string;
      XErr?: number;
      Message?: string;
    };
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
    const mcAuth = (await mcRes.json()) as { access_token: string; expires_in: number };

    // 4. Fetch MC profile
    const profRes = await fetch('https://api.minecraftservices.com/minecraft/profile', {
      headers: { Authorization: `Bearer ${mcAuth.access_token}` },
    });
    if (!profRes.ok) {
      throw new Error('На этом аккаунте Microsoft не найдена лицензия Minecraft Java Edition.');
    }
    const profile = (await profRes.json()) as { id: string; name: string };
    const uuid = formatUuid(profile.id);

    const account: Account = {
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

  public async loginWithMicrosoft(parentWindow: unknown = null): Promise<Account> {
    const code = await this.openMicrosoftOAuthPopup(parentWindow);
    const { accessToken, refreshToken } = await this.exchangeLiveCode(code);
    return this.exchangeMicrosoftTokenForMinecraft(accessToken, refreshToken);
  }

  public async refreshAccountIfNeeded(account: Account): Promise<Account> {
    if (account.type !== 'microsoft' || !account.refreshToken) return account;
    if (account.expiresAt && account.expiresAt > Date.now() + 60_000) return account;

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
        headers: { 'Content-Type': 'application/x-www-form-urlencoded', 'User-Agent': USER_AGENT },
        body: body.toString(),
      });
      if (!res.ok) return account;
      const data = (await res.json()) as { access_token?: string; refresh_token?: string };
      if (!data.access_token) return account;
      return await this.exchangeMicrosoftTokenForMinecraft(
        data.access_token,
        data.refresh_token || account.refreshToken
      );
    } catch {
      return account;
    }
  }

  public async addYggdrasilAccount(params: {
    type: 'elyby' | 'custom';
    serverUrl: string;
    username: string;
    password: string;
  }): Promise<Account> {
    const baseUrl = (params.type === 'elyby' ? 'https://authserver.ely.by' : params.serverUrl).replace(/\/+$/, '');
    if (!baseUrl.startsWith('http://') && !baseUrl.startsWith('https://')) {
      throw new Error('Некорректный URL сервера авторизации.');
    }
    const authUrls =
      params.type === 'elyby'
        ? [
            `${baseUrl}/auth/authenticate`,
            `${baseUrl}/api/authlib-injector/authserver/authenticate`,
          ]
        : [
            baseUrl.endsWith('/authserver')
              ? `${baseUrl}/authenticate`
              : `${baseUrl}/authserver/authenticate`,
          ];

    const payload = JSON.stringify({
      agent: { name: 'Minecraft', version: 1 },
      username: params.username.trim(),
      password: params.password,
      clientToken: crypto.randomUUID(),
      requestUser: true,
    });

    let res: SimpleHttpResponse | null = null;
    let lastNetErr: Error | null = null;
    for (const authUrl of authUrls) {
      try {
        res = await resilientRequest(authUrl, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
          body: payload,
          timeoutMs: 9000,
        });
        if (res.status !== 404) break;
      } catch (err) {
        lastNetErr = err instanceof Error ? err : new Error(String(err));
      }
    }

    if (!res) {
      throw lastNetErr || new Error('Не удалось связаться с сервером авторизации.');
    }

    let data: {
      accessToken?: string;
      selectedProfile?: { id: string; name: string };
      errorMessage?: string;
      error?: string;
      message?: string;
    } = {};
    try {
      data = JSON.parse(res.text) as typeof data;
    } catch {
      throw new Error(`Сервер авторизации вернул неожиданный ответ (HTTP ${res.status}).`);
    }

    if (!res.ok || !data.accessToken || !data.selectedProfile) {
      const rawErr = data.errorMessage || data.message || data.error || `Ошибка входа (HTTP ${res.status})`;
      if (/two.?factor|totp|2fa/i.test(rawErr)) {
        throw new Error('На аккаунте Ely.by включена 2FA. Введите пароль с кодом в формате: пароль:КОД_2FA');
      }
      if (/invalid credentials/i.test(rawErr)) {
        throw new Error('Неверный email/ник или пароль.');
      }
      throw new Error(rawErr);
    }

    const uuid = formatUuid(data.selectedProfile.id);
    const acc: Account = {
      id: `${params.type}:${uuid}`,
      type: params.type,
      username: data.selectedProfile.name,
      uuid,
      accessToken: data.accessToken,
      authServerUrl:
        params.type === 'elyby'
          ? 'https://authserver.ely.by/api/authlib-injector'
          : baseUrl,
      avatarUrl:
        params.type === 'elyby'
          ? `https://skinsystem.ely.by/skins/${encodeURIComponent(data.selectedProfile.name)}.png`
          : undefined,
      active: true,
    };
    return this.upsertAccount(acc);
  }

  public async ensureAuthlibInjector(): Promise<string> {
    const authlibDir = path.join(this.store.getSettings().dataDir, 'authlib');
    fs.mkdirSync(authlibDir, { recursive: true });
    const jarPath = path.join(authlibDir, 'authlib-injector.jar');
    if (fs.existsSync(jarPath) && fs.statSync(jarPath).size > 50_000) {
      return jarPath;
    }

    const metaRes = await resilientRequest('https://authlib-injector.yushi.moe/artifact/latest.json', {
      method: 'GET',
      headers: { Accept: 'application/json' },
      timeoutMs: 10_000,
    });
    if (!metaRes.ok) {
      throw new Error(`Не удалось получить метаданные authlib-injector (HTTP ${metaRes.status})`);
    }
    const meta = JSON.parse(metaRes.text) as {
      download_url: string;
      checksums?: { sha256?: string };
    };
    await this.downloader.downloadSingle(meta.download_url, jarPath, {
      sha256: meta.checksums?.sha256,
    });
    return jarPath;
  }
}
