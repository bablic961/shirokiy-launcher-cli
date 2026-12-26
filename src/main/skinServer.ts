import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { Account, SkinConfig } from '../shared/types';
import { LauncherStore } from './store';
import { USER_AGENT } from './downloader';

interface KeyPairCache {
  publicKeyPem: string;
  privateKeyPem: string;
}

function stripUuid(uuid: string): string {
  return uuid.replace(/-/g, '').toLowerCase();
}

function loadOrCreateKeyPair(skinsDir: string): KeyPairCache {
  const keyFile = path.join(skinsDir, 'yggdrasil-key.json');
  if (fs.existsSync(keyFile)) {
    try {
      const parsed = JSON.parse(fs.readFileSync(keyFile, 'utf-8')) as KeyPairCache;
      if (parsed.publicKeyPem && parsed.privateKeyPem) return parsed;
    } catch {
      // Regenerate below
    }
  }
  const { publicKey, privateKey } = crypto.generateKeyPairSync('rsa', {
    modulusLength: 2048,
    publicKeyEncoding: { type: 'spki', format: 'pem' },
    privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
  });
  const cache: KeyPairCache = { publicKeyPem: publicKey, privateKeyPem: privateKey };
  fs.mkdirSync(skinsDir, { recursive: true });
  fs.writeFileSync(keyFile, JSON.stringify(cache, null, 2), 'utf-8');
  return cache;
}

export class SkinServer {
  private store: LauncherStore;
  private server: http.Server | null = null;
  private port = 0;
  private keys: KeyPairCache;
  private skinsDir: string;

  constructor(store: LauncherStore) {
    this.store = store;
    this.skinsDir = path.join(store.getSettings().dataDir, 'skins');
    fs.mkdirSync(this.skinsDir, { recursive: true });
    this.keys = loadOrCreateKeyPair(this.skinsDir);
  }

  public getBaseUrl(): string {
    if (!this.port) return '';
    return `http://127.0.0.1:${this.port}`;
  }

  public async start(): Promise<string> {
    if (this.server && this.port > 0) {
      return this.getBaseUrl();
    }

    return new Promise((resolve, reject) => {
      const srv = http.createServer((req, res) => {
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

  public stop(): void {
    if (this.server) {
      this.server.close();
      this.server = null;
      this.port = 0;
    }
  }

  private signBase64(value: string): string {
    const signer = crypto.createSign('SHA1');
    signer.update(value, 'utf-8');
    signer.end();
    return signer.sign(this.keys.privateKeyPem, 'base64');
  }

  private buildProfilePayload(account: Account, unsigned: boolean): Record<string, unknown> {
    const id = stripUuid(account.uuid);
    const texturesObj: Record<string, unknown> = {};
    const baseUrl = this.getBaseUrl();

    if (account.skin?.localPath && fs.existsSync(account.skin.localPath)) {
      const fileKey = path.basename(account.skin.localPath);
      texturesObj.SKIN = {
        url: `${baseUrl}/textures/${encodeURIComponent(fileKey)}`,
        ...(account.skin.model === 'slim' ? { metadata: { model: 'slim' } } : {}),
      };
    }

    if (account.skin?.capePath && fs.existsSync(account.skin.capePath)) {
      const capeKey = path.basename(account.skin.capePath);
      texturesObj.CAPE = {
        url: `${baseUrl}/textures/${encodeURIComponent(capeKey)}`,
      };
    }

    const encodedTextures = Buffer.from(
      JSON.stringify({
        timestamp: Date.now(),
        profileId: id,
        profileName: account.username,
        textures: texturesObj,
      }),
      'utf-8'
    ).toString('base64');

    const prop: Record<string, string> = {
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

  private async readBody(req: http.IncomingMessage): Promise<string> {
    const chunks: Buffer[] = [];
    for await (const chunk of req) {
      chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
    }
    return Buffer.concat(chunks).toString('utf-8');
  }

  private async fetchRemoteTexturesByName(username: string): Promise<Record<string, unknown> | null> {
    // 1. Try Ely.by first (works for pirated/offline skins!)
    try {
      const elyRes = await fetch(`https://skinsystem.ely.by/textures/${encodeURIComponent(username)}`, {
        headers: { 'User-Agent': USER_AGENT },
      });
      if (elyRes.ok) {
        const data = (await elyRes.json()) as { SKIN?: { url: string; metadata?: { model?: string } }; CAPE?: { url: string } };
        if (data?.SKIN?.url) {
          return data as Record<string, unknown>;
        }
      }
    } catch {
      // Fallback to Mojang
    }

    // 2. Fallback to Mojang official profile textures
    try {
      const profRes = await fetch(`https://api.mojang.com/users/profiles/minecraft/${encodeURIComponent(username)}`, {
        headers: { 'User-Agent': USER_AGENT },
      });
      if (!profRes.ok) return null;
      const prof = (await profRes.json()) as { id: string; name: string };
      const sessRes = await fetch(`https://sessionserver.mojang.com/session/minecraft/profile/${prof.id}`, {
        headers: { 'User-Agent': USER_AGENT },
      });
      if (!sessRes.ok) return null;
      const sess = (await sessRes.json()) as { properties?: { name: string; value: string }[] };
      const texProp = sess.properties?.find((p) => p.name === 'textures');
      if (!texProp) return null;
      const decoded = JSON.parse(Buffer.from(texProp.value, 'base64').toString('utf-8')) as {
        textures?: Record<string, unknown>;
      };
      return decoded.textures || null;
    } catch {
      return null;
    }
  }

  private async handleRequest(req: http.IncomingMessage, res: http.ServerResponse): Promise<void> {
    const rawUrl = req.url || '/';
    const parsed = new URL(rawUrl, 'http://127.0.0.1');
    const pathname = parsed.pathname;

    // 1. Yggdrasil root metadata (required by authlib-injector)
    if (pathname === '/' || pathname === '') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(
        JSON.stringify({
          meta: {
            serverName: 'Shirokiy Skin Service',
            implementationName: 'shirokiy-yggdrasil',
            implementationVersion: '1.0.0',
          },
          skinDomains: ['127.0.0.1', 'localhost', 'ely.by', 'textures.minecraft.net'],
          signaturePublickey: this.keys.publicKeyPem,
        })
      );
      return;
    }

    // 2. Serve local skin/cape PNG textures
    if (pathname.startsWith('/textures/')) {
      const fileName = path.basename(decodeURIComponent(pathname.slice('/textures/'.length)));
      const full = path.join(this.skinsDir, fileName);
      if (fs.existsSync(full) && fs.statSync(full).isFile()) {
        res.writeHead(200, { 'Content-Type': 'image/png', 'Cache-Control': 'no-cache' });
        fs.createReadStream(full).pipe(res);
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
      let names: string[] = [];
      try {
        names = JSON.parse(body) as string[];
      } catch {
        names = [];
      }
      const accounts = this.store.getAccounts();
      const out = names
        .map((n) => accounts.find((a) => a.username.toLowerCase() === String(n).toLowerCase()))
        .filter((a): a is Account => Boolean(a))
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
        const fakeId = crypto.createHash('md5').update(`OfflinePlayer:${username}`, 'utf-8').digest('hex');
        const encoded = Buffer.from(
          JSON.stringify({ timestamp: Date.now(), profileId: fakeId, profileName: username, textures: remoteTex }),
          'utf-8'
        ).toString('base64');
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(
          JSON.stringify({
            id: fakeId,
            name: username,
            properties: [{ name: 'textures', value: encoded, signature: this.signBase64(encoded) }],
          })
        );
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

  private pngToDataUrl(filePath: string): string {
    const buf = fs.readFileSync(filePath);
    return `data:image/png;base64,${buf.toString('base64')}`;
  }

  private saveAccountSkin(accountId: string, updater: (prev?: SkinConfig) => SkinConfig | undefined): Account {
    const accounts = this.store.getAccounts();
    const idx = accounts.findIndex((a) => a.id === accountId);
    if (idx === -1) throw new Error('Аккаунт не найден.');
    const nextSkin = updater(accounts[idx].skin);
    accounts[idx] = { ...accounts[idx], skin: nextSkin };
    this.store.saveAccounts(accounts);
    return accounts[idx];
  }

  public setSkinFromFile(accountId: string, sourceFile: string, model: 'default' | 'slim'): Account {
    if (!fs.existsSync(sourceFile)) throw new Error('Файл скина не найден.');
    const buf = fs.readFileSync(sourceFile);
    // Validate PNG signature
    const pngSig = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
    if (buf.length < 24 || !buf.subarray(0, 8).equals(pngSig)) {
      throw new Error('Выберите корректный PNG-файл скина (64×64 или 64×32).');
    }
    const safeId = accountId.replace(/[^a-z0-9_-]/gi, '_');
    const dest = path.join(this.skinsDir, `skin-${safeId}-${Date.now()}.png`);
    fs.writeFileSync(dest, buf);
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

  public setSkinFromDataUrl(accountId: string, dataUrl: string, model: 'default' | 'slim'): Account {
    const match = dataUrl.match(/^data:image\/png;base64,([A-Za-z0-9+/=]+)$/);
    if (!match) {
      throw new Error('Некорректный формат PNG из редактора скинов.');
    }
    const buf = Buffer.from(match[1], 'base64');
    const safeId = accountId.replace(/[^a-z0-9_-]/gi, '_');
    const dest = path.join(this.skinsDir, `skin-${safeId}-${Date.now()}.png`);
    fs.writeFileSync(dest, buf);

    return this.saveAccountSkin(accountId, (prev) => ({
      model,
      localPath: dest,
      capePath: prev?.capePath,
      source: 'local',
      previewDataUrl: dataUrl,
      updatedAt: new Date().toISOString(),
    }));
  }

  public setCapeFromFile(accountId: string, sourceFile: string): Account {
    if (!fs.existsSync(sourceFile)) throw new Error('Файл плаща не найден.');
    const buf = fs.readFileSync(sourceFile);
    const pngSig = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
    if (buf.length < 24 || !buf.subarray(0, 8).equals(pngSig)) {
      throw new Error('Выберите корректный PNG-файл плаща.');
    }
    const safeId = accountId.replace(/[^a-z0-9_-]/gi, '_');
    const dest = path.join(this.skinsDir, `cape-${safeId}-${Date.now()}.png`);
    fs.writeFileSync(dest, buf);

    return this.saveAccountSkin(accountId, (prev) => ({
      model: prev?.model || 'default',
      localPath: prev?.localPath,
      capePath: dest,
      source: prev?.source || 'local',
      previewDataUrl: prev?.previewDataUrl,
      updatedAt: new Date().toISOString(),
    }));
  }

  public async fetchSkinByUsername(
    accountId: string,
    source: 'elyby' | 'mojang',
    targetUsername: string
  ): Promise<Account> {
    const cleanName = targetUsername.trim();
    if (!cleanName) throw new Error('Укажите никнейм для загрузки скина.');

    let skinUrl: string | undefined;
    let model: 'default' | 'slim' = 'default';

    if (source === 'elyby') {
      const res = await fetch(`https://skinsystem.ely.by/textures/${encodeURIComponent(cleanName)}`, {
        headers: { 'User-Agent': USER_AGENT },
      });
      if (!res.ok) throw new Error(`Скин «${cleanName}» не найден на Ely.by.`);
      const data = (await res.json()) as { SKIN?: { url: string; metadata?: { model?: string } } };
      skinUrl = data.SKIN?.url;
      if (data.SKIN?.metadata?.model === 'slim') model = 'slim';
    } else {
      const profRes = await fetch(`https://api.mojang.com/users/profiles/minecraft/${encodeURIComponent(cleanName)}`, {
        headers: { 'User-Agent': USER_AGENT },
      });
      if (!profRes.ok) throw new Error(`Игрок «${cleanName}» не найден в Mojang.`);
      const prof = (await profRes.json()) as { id: string };
      const sessRes = await fetch(`https://sessionserver.mojang.com/session/minecraft/profile/${prof.id}`, {
        headers: { 'User-Agent': USER_AGENT },
      });
      if (!sessRes.ok) throw new Error('Не удалось загрузить текстуры Mojang.');
      const sess = (await sessRes.json()) as { properties?: { name: string; value: string }[] };
      const prop = sess.properties?.find((p) => p.name === 'textures');
      if (prop) {
        const decoded = JSON.parse(Buffer.from(prop.value, 'base64').toString('utf-8')) as {
          textures?: { SKIN?: { url: string; metadata?: { model?: string } } };
        };
        skinUrl = decoded.textures?.SKIN?.url;
        if (decoded.textures?.SKIN?.metadata?.model === 'slim') model = 'slim';
      }
    }

    if (!skinUrl) throw new Error(`У игрока «${cleanName}» нет пользовательского скина.`);
    const imgRes = await fetch(skinUrl, { headers: { 'User-Agent': USER_AGENT } });
    if (!imgRes.ok) throw new Error(`Не удалось скачать PNG скина (${imgRes.status}).`);
    const buf = Buffer.from(await imgRes.arrayBuffer());
    const safeId = accountId.replace(/[^a-z0-9_-]/gi, '_');
    const dest = path.join(this.skinsDir, `skin-${safeId}-${Date.now()}.png`);
    fs.writeFileSync(dest, buf);

    return this.saveAccountSkin(accountId, (prev) => ({
      model,
      localPath: dest,
      capePath: prev?.capePath,
      source,
      previewDataUrl: this.pngToDataUrl(dest),
      updatedAt: new Date().toISOString(),
    }));
  }

  public clearSkin(accountId: string): Account {
    return this.saveAccountSkin(accountId, () => undefined);
  }
}
