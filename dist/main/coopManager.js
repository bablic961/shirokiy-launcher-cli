"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.CoopManager = void 0;
exports.encodeBoreInviteCode = encodeBoreInviteCode;
exports.encodeLanInviteCode = encodeLanInviteCode;
exports.decodeInviteCode = decodeInviteCode;
exports.writeServersDat = writeServersDat;
const node_net_1 = __importDefault(require("node:net"));
const node_dgram_1 = __importDefault(require("node:dgram"));
const node_os_1 = __importDefault(require("node:os"));
const node_fs_1 = __importDefault(require("node:fs"));
const node_path_1 = __importDefault(require("node:path"));
const META_MAGIC = 'SHIROKIY_META\n';
const MC_LAN_MULTICAST = '224.0.2.60';
const MC_LAN_PORT = 4445;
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
        sum = (sum * 31 + str.charCodeAt(i)) % 1296; // 36^2
    }
    return sum.toString(36).toUpperCase().padStart(2, '0');
}
function encodeBoreInviteCode(port) {
    const body = `B${port.toString(36).toUpperCase().padStart(4, '0')}`;
    return `SHIROKIY-${body}${checksum4(body)}`;
}
function encodeLanInviteCode(ip, port) {
    const parts = ip.split('.').map((n) => parseInt(n, 10) || 0);
    const ipHex = parts.map((p) => p.toString(16).padStart(2, '0')).join('').toUpperCase();
    const portHex = port.toString(16).padStart(4, '0').toUpperCase();
    return `SHIROKIY-L${ipHex}${portHex}`;
}
function decodeInviteCode(code, defaultBoreHost = 'bore.pub') {
    const clean = code.trim().toUpperCase().replace(/^SHIROKIY-/, '');
    if (clean.startsWith('B') && clean.length >= 6) {
        const body = clean.slice(0, -2);
        const check = clean.slice(-2);
        if (checksum4(body) !== check) {
            throw new Error('Неверная контрольная сумма кода комнаты.');
        }
        const port = parseInt(body.slice(1), 36);
        if (!Number.isFinite(port) || port <= 0 || port > 65535) {
            throw new Error('Некорректный порт в коде приглашения.');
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
            throw new Error('Некорректный LAN-код приглашения.');
        }
        return { host: octets.join('.'), port, type: 'lan' };
    }
    throw new Error('Формат кода должен быть SHIROKIY-XXXX.');
}
// Minimal uncompressed Minecraft NBT encoder for servers.dat
function nbtByte(val) {
    return Buffer.from([val & 0xff]);
}
function nbtString(str) {
    const data = Buffer.from(str, 'utf-8');
    const len = Buffer.alloc(2);
    len.writeUInt16BE(data.length, 0);
    return Buffer.concat([len, data]);
}
function nbtNamedTag(type, name, payload) {
    return Buffer.concat([nbtByte(type), nbtString(name), payload]);
}
function nbtInt(val) {
    const b = Buffer.alloc(4);
    b.writeInt32BE(val, 0);
    return b;
}
function writeServersDat(instanceDir, serverName, serverIp) {
    const serversDatPath = node_path_1.default.join(instanceDir, 'servers.dat');
    const entry = Buffer.concat([
        nbtNamedTag(8, 'name', nbtString(serverName)),
        nbtNamedTag(8, 'ip', nbtString(serverIp)),
        nbtNamedTag(1, 'hidden', nbtByte(0)),
        nbtByte(0), // TAG_End
    ]);
    const listPayload = Buffer.concat([
        nbtByte(10), // element type TAG_Compound
        nbtInt(1), // count 1
        entry,
    ]);
    const root = Buffer.concat([
        nbtByte(10), // root TAG_Compound
        nbtString(''),
        nbtNamedTag(9, 'servers', listPayload),
        nbtByte(0), // root TAG_End
    ]);
    node_fs_1.default.mkdirSync(instanceDir, { recursive: true });
    node_fs_1.default.writeFileSync(serversDatPath, root);
}
class CoopManager {
    store;
    mcCore;
    authManager;
    onStatus;
    lanSocket = null;
    lanWorlds = new Map();
    hostProxyServer = null;
    boreControlSocket = null;
    joinProxyServer = null;
    activeSockets = new Set();
    status = {
        mode: 'idle',
        peersConnected: 0,
        bytesSent: 0,
        bytesReceived: 0,
    };
    constructor(store, mcCore, authManager, onStatus) {
        this.store = store;
        this.mcCore = mcCore;
        this.authManager = authManager;
        this.onStatus = onStatus;
        this.startLanListener();
    }
    emitStatus() {
        this.onStatus({ ...this.status });
    }
    getStatus() {
        return { ...this.status };
    }
    startLanListener() {
        try {
            const sock = node_dgram_1.default.createSocket({ type: 'udp4', reuseAddr: true });
            sock.on('error', () => {
                // Non-fatal if multicast port unavailable
            });
            sock.on('message', (msg) => {
                const text = msg.toString('utf-8');
                const motdMatch = text.match(/\[MOTD\](.*?)\[\/MOTD\]/);
                const adMatch = text.match(/\[AD\](\d+)\[\/AD\]/);
                if (!adMatch)
                    return;
                const port = parseInt(adMatch[1], 10);
                if (!Number.isFinite(port))
                    return;
                this.lanWorlds.set(port, {
                    motd: motdMatch?.[1] || `Локальный мир (порт ${port})`,
                    port,
                    lastSeen: Date.now(),
                });
            });
            sock.bind(MC_LAN_PORT, () => {
                try {
                    sock.addMembership(MC_LAN_MULTICAST);
                }
                catch {
                    // Ignore multicast join failures on isolated networks
                }
            });
            this.lanSocket = sock;
        }
        catch {
            this.lanSocket = null;
        }
    }
    getLanWorlds() {
        const now = Date.now();
        for (const [port, info] of this.lanWorlds.entries()) {
            if (now - info.lastSeen > 15_000) {
                this.lanWorlds.delete(port);
            }
        }
        return Array.from(this.lanWorlds.values()).sort((a, b) => b.lastSeen - a.lastSeen);
    }
    async stop() {
        for (const sock of this.activeSockets) {
            sock.destroy();
        }
        this.activeSockets.clear();
        if (this.boreControlSocket) {
            this.boreControlSocket.destroy();
            this.boreControlSocket = null;
        }
        if (this.hostProxyServer) {
            await new Promise((r) => this.hostProxyServer.close(() => r()));
            this.hostProxyServer = null;
        }
        if (this.joinProxyServer) {
            await new Promise((r) => this.joinProxyServer.close(() => r()));
            this.joinProxyServer = null;
        }
        this.status = {
            mode: 'idle',
            peersConnected: 0,
            bytesSent: 0,
            bytesReceived: 0,
        };
        this.emitStatus();
        return this.getStatus();
    }
    shutdown() {
        void this.stop();
        if (this.lanSocket) {
            this.lanSocket.close();
            this.lanSocket = null;
        }
    }
    createHostProxy(mcLanPort, metadata) {
        return new Promise((resolve, reject) => {
            const server = node_net_1.default.createServer((clientSock) => {
                this.activeSockets.add(clientSock);
                let decided = false;
                let peekBuf = Buffer.alloc(0);
                const cleanupPeer = () => {
                    this.activeSockets.delete(clientSock);
                };
                clientSock.on('close', cleanupPeer);
                clientSock.on('error', () => {
                    clientSock.destroy();
                });
                clientSock.on('data', (chunk) => {
                    if (decided)
                        return;
                    peekBuf = Buffer.concat([peekBuf, chunk]);
                    if (peekBuf.length >= META_MAGIC.length) {
                        decided = true;
                        const head = peekBuf.subarray(0, META_MAGIC.length).toString('utf-8');
                        if (head === META_MAGIC) {
                            clientSock.end(JSON.stringify(metadata) + '\n');
                            return;
                        }
                        this.pipeToMinecraft(clientSock, mcLanPort, peekBuf);
                    }
                    else if (!META_MAGIC.startsWith(peekBuf.toString('utf-8'))) {
                        decided = true;
                        this.pipeToMinecraft(clientSock, mcLanPort, peekBuf);
                    }
                });
            });
            server.on('error', reject);
            server.listen(0, '0.0.0.0', () => {
                const addr = server.address();
                if (!addr || typeof addr === 'string') {
                    reject(new Error('Не удалось открыть локальный прокси-порт.'));
                    return;
                }
                this.hostProxyServer = server;
                resolve(addr.port);
            });
        });
    }
    pipeToMinecraft(clientSock, mcLanPort, initialChunk) {
        const mcSock = node_net_1.default.connect({ host: '127.0.0.1', port: mcLanPort });
        this.activeSockets.add(mcSock);
        this.status.peersConnected++;
        this.emitStatus();
        let closed = false;
        const finish = () => {
            if (closed)
                return;
            closed = true;
            this.activeSockets.delete(mcSock);
            this.status.peersConnected = Math.max(0, this.status.peersConnected - 1);
            this.emitStatus();
            clientSock.destroy();
            mcSock.destroy();
        };
        mcSock.on('error', finish);
        mcSock.on('close', finish);
        clientSock.on('close', finish);
        clientSock.on('error', finish);
        if (initialChunk.length > 0) {
            this.status.bytesReceived += initialChunk.length;
            mcSock.write(initialChunk);
        }
        clientSock.on('data', (d) => {
            this.status.bytesReceived += d.length;
        });
        mcSock.on('data', (d) => {
            this.status.bytesSent += d.length;
        });
        clientSock.pipe(mcSock);
        mcSock.pipe(clientSock);
    }
    openBoreTunnel(localPort, boreHost, borePort) {
        return new Promise((resolve, reject) => {
            const ctrl = node_net_1.default.connect({ host: boreHost, port: borePort });
            let resolved = false;
            let buf = '';
            const timeout = setTimeout(() => {
                if (!resolved) {
                    ctrl.destroy();
                    reject(new Error('Таймаут подключения к P2P-релею bore.pub'));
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
                        if (msg.Error) {
                            clearTimeout(timeout);
                            if (!resolved)
                                reject(new Error(msg.Error));
                            return;
                        }
                        if (typeof msg.Hello === 'number' && !resolved) {
                            resolved = true;
                            clearTimeout(timeout);
                            this.boreControlSocket = ctrl;
                            resolve(msg.Hello);
                        }
                        else if (msg.Connection) {
                            this.handleBoreIncoming(msg.Connection, boreHost, borePort, localPort);
                        }
                    }
                    catch {
                        // Ignore malformed heartbeat line
                    }
                }
            });
            ctrl.on('close', () => {
                clearTimeout(timeout);
                if (!resolved) {
                    reject(new Error('Соединение с P2P-релеем закрыто.'));
                }
                else if (this.status.mode === 'hosting' && this.status.tunnelType === 'bore') {
                    this.status.message = 'P2P-туннель отключился.';
                    this.emitStatus();
                }
            });
        });
    }
    handleBoreIncoming(uuid, boreHost, borePort, localProxyPort) {
        const remote = node_net_1.default.connect({ host: boreHost, port: borePort });
        const local = node_net_1.default.connect({ host: '127.0.0.1', port: localProxyPort });
        this.activeSockets.add(remote);
        this.activeSockets.add(local);
        const destroyBoth = () => {
            this.activeSockets.delete(remote);
            this.activeSockets.delete(local);
            remote.destroy();
            local.destroy();
        };
        remote.on('error', destroyBoth);
        local.on('error', destroyBoth);
        remote.on('close', destroyBoth);
        local.on('close', destroyBoth);
        remote.on('connect', () => {
            remote.write(JSON.stringify({ Accept: uuid }) + '\n');
            remote.pipe(local);
            local.pipe(remote);
        });
    }
    async hostRoom(params) {
        await this.stop();
        const inst = this.mcCore.getInstance(params.instanceId);
        if (!inst)
            throw new Error('Выберите сборку для создания комнаты.');
        if (!Number.isFinite(params.mcLanPort) || params.mcLanPort < 1 || params.mcLanPort > 65535) {
            throw new Error('Укажите корректный порт локального мира Minecraft (1–65535).');
        }
        const activeAcc = this.authManager.getActiveAccount();
        const installedMods = this.mcCore
            .getInstalledContent(inst.id)
            .filter((m) => m.type === 'mod' && m.enabled)
            .map((m) => m.slug);
        const metadata = {
            roomName: params.roomName.trim() || `Мир ${activeAcc.username}`,
            hostName: activeAcc.username,
            mcVersion: inst.mcVersion,
            loader: inst.loader,
            mods: installedMods,
            createdAt: new Date().toISOString(),
        };
        const localProxyPort = await this.createHostProxy(params.mcLanPort, metadata);
        const settings = this.store.getSettings();
        if (!params.preferLan) {
            try {
                const remotePort = await this.openBoreTunnel(localProxyPort, settings.boreServer, settings.borePort);
                const inviteCode = encodeBoreInviteCode(remotePort);
                this.status = {
                    mode: 'hosting',
                    inviteCode,
                    endpointHost: settings.boreServer,
                    endpointPort: remotePort,
                    tunnelType: 'bore',
                    localPort: localProxyPort,
                    mcLanPort: params.mcLanPort,
                    peersConnected: 0,
                    bytesSent: 0,
                    bytesReceived: 0,
                    metadata,
                    message: 'Публичный P2P-туннель активен. Поделитесь кодом с друзьями!',
                };
                this.emitStatus();
                return this.getStatus();
            }
            catch (err) {
                const lanIp = getLocalLanIp();
                const inviteCode = encodeLanInviteCode(lanIp, localProxyPort);
                this.status = {
                    mode: 'hosting',
                    inviteCode,
                    endpointHost: lanIp,
                    endpointPort: localProxyPort,
                    tunnelType: 'lan',
                    localPort: localProxyPort,
                    mcLanPort: params.mcLanPort,
                    peersConnected: 0,
                    bytesSent: 0,
                    bytesReceived: 0,
                    metadata,
                    message: `Внешний релей недоступен (${err.message}). Активен режим локальной сети / VPN (Radmin/Tailscale).`,
                };
                this.emitStatus();
                return this.getStatus();
            }
        }
        const lanIp = getLocalLanIp();
        const inviteCode = encodeLanInviteCode(lanIp, localProxyPort);
        this.status = {
            mode: 'hosting',
            inviteCode,
            endpointHost: lanIp,
            endpointPort: localProxyPort,
            tunnelType: 'lan',
            localPort: localProxyPort,
            mcLanPort: params.mcLanPort,
            peersConnected: 0,
            bytesSent: 0,
            bytesReceived: 0,
            metadata,
            message: 'Комната открыта в режиме LAN / VPN.',
        };
        this.emitStatus();
        return this.getStatus();
    }
    fetchRoomMetadata(host, port) {
        return new Promise((resolve, reject) => {
            const sock = node_net_1.default.connect({ host, port });
            let buf = '';
            const timer = setTimeout(() => {
                sock.destroy();
                reject(new Error('Комната не отвечает. Проверьте код и убедитесь, что хост онлайн.'));
            }, 6000);
            sock.on('error', (err) => {
                clearTimeout(timer);
                reject(new Error(`Не удалось подключиться к комнате: ${err.message}`));
            });
            sock.on('connect', () => {
                sock.write(META_MAGIC);
            });
            sock.on('data', (chunk) => {
                buf += chunk.toString('utf-8');
                const nl = buf.indexOf('\n');
                if (nl !== -1) {
                    clearTimeout(timer);
                    sock.destroy();
                    try {
                        resolve(JSON.parse(buf.slice(0, nl)));
                    }
                    catch {
                        reject(new Error('Некорректный ответ метаданных от хоста.'));
                    }
                }
            });
        });
    }
    startLocalForwarder(remoteHost, remotePort) {
        return new Promise((resolve, reject) => {
            const server = node_net_1.default.createServer((clientSock) => {
                const remoteSock = node_net_1.default.connect({ host: remoteHost, port: remotePort });
                this.activeSockets.add(clientSock);
                this.activeSockets.add(remoteSock);
                this.status.peersConnected++;
                this.emitStatus();
                let done = false;
                const closeBoth = () => {
                    if (done)
                        return;
                    done = true;
                    this.activeSockets.delete(clientSock);
                    this.activeSockets.delete(remoteSock);
                    this.status.peersConnected = Math.max(0, this.status.peersConnected - 1);
                    this.emitStatus();
                    clientSock.destroy();
                    remoteSock.destroy();
                };
                clientSock.on('error', closeBoth);
                remoteSock.on('error', closeBoth);
                clientSock.on('close', closeBoth);
                remoteSock.on('close', closeBoth);
                clientSock.on('data', (d) => {
                    this.status.bytesSent += d.length;
                });
                remoteSock.on('data', (d) => {
                    this.status.bytesReceived += d.length;
                });
                clientSock.pipe(remoteSock);
                remoteSock.pipe(clientSock);
            });
            server.on('error', reject);
            server.listen(0, '127.0.0.1', () => {
                const addr = server.address();
                if (!addr || typeof addr === 'string') {
                    reject(new Error('Не удалось поднять локальный прокси для подключения.'));
                    return;
                }
                this.joinProxyServer = server;
                resolve(addr.port);
            });
        });
    }
    async joinRoom(params) {
        await this.stop();
        const inst = this.mcCore.getInstance(params.instanceId);
        if (!inst)
            throw new Error('Выберите сборку для подключения.');
        const settings = this.store.getSettings();
        const endpoint = decodeInviteCode(params.inviteCode, settings.boreServer);
        const metadata = await this.fetchRoomMetadata(endpoint.host, endpoint.port);
        const clientMods = this.mcCore
            .getInstalledContent(inst.id)
            .filter((m) => m.type === 'mod' && m.enabled)
            .map((m) => m.slug);
        const hostSet = new Set(metadata.mods.map((m) => m.toLowerCase()));
        const clientSet = new Set(clientMods.map((m) => m.toLowerCase()));
        const missingMods = metadata.mods.filter((m) => !clientSet.has(m.toLowerCase()));
        const extraMods = clientMods.filter((m) => !hostSet.has(m.toLowerCase()));
        const versionMatch = metadata.mcVersion === inst.mcVersion;
        const loaderMatch = metadata.loader === inst.loader;
        const compatibility = {
            versionMatch,
            loaderMatch,
            hostMcVersion: metadata.mcVersion,
            clientMcVersion: inst.mcVersion,
            hostLoader: metadata.loader,
            clientLoader: inst.loader,
            missingMods,
            extraMods,
            compatible: versionMatch && loaderMatch && missingMods.length === 0,
        };
        const localPort = await this.startLocalForwarder(endpoint.host, endpoint.port);
        let serversDatUpdated = false;
        try {
            writeServersDat(inst.dir, `Shirokiy Co-op: ${metadata.roomName}`, `127.0.0.1:${localPort}`);
            serversDatUpdated = true;
        }
        catch {
            serversDatUpdated = false;
        }
        this.status = {
            mode: 'joined',
            inviteCode: params.inviteCode.trim().toUpperCase(),
            endpointHost: endpoint.host,
            endpointPort: endpoint.port,
            tunnelType: endpoint.type,
            localPort,
            peersConnected: 0,
            bytesSent: 0,
            bytesReceived: 0,
            metadata,
            message: `Подключено! Локальный адрес сервера: 127.0.0.1:${localPort}`,
        };
        this.emitStatus();
        return {
            status: this.getStatus(),
            compatibility,
            serversDatUpdated,
        };
    }
}
exports.CoopManager = CoopManager;
