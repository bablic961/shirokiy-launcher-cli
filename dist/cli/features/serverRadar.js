"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.encodeVarInt = encodeVarInt;
exports.decodeVarInt = decodeVarInt;
exports.readServersDat = readServersDat;
exports.pingMinecraftServer = pingMinecraftServer;
const node_net_1 = __importDefault(require("node:net"));
const node_fs_1 = __importDefault(require("node:fs"));
const node_path_1 = __importDefault(require("node:path"));
const nbt_1 = require("./nbt");
function encodeVarInt(value) {
    const bytes = [];
    let v = value >>> 0;
    do {
        let temp = v & 0x7f;
        v >>>= 7;
        if (v !== 0)
            temp |= 0x80;
        bytes.push(temp);
    } while (v !== 0);
    return Buffer.from(bytes);
}
function decodeVarInt(buf, offset = 0) {
    let numRead = 0;
    let result = 0;
    while (offset + numRead < buf.length) {
        const read = buf[offset + numRead];
        result |= (read & 0x7f) << (7 * numRead);
        numRead++;
        if (numRead > 5)
            throw new Error('VarInt too big');
        if ((read & 0x80) === 0)
            return { value: result, bytesRead: numRead };
    }
    return null;
}
function packString(s) {
    const b = Buffer.from(s, 'utf-8');
    return Buffer.concat([encodeVarInt(b.length), b]);
}
function framePacket(packetId, payload) {
    const body = Buffer.concat([encodeVarInt(packetId), payload]);
    return Buffer.concat([encodeVarInt(body.length), body]);
}
function flattenMotd(desc) {
    if (typeof desc === 'string')
        return desc.replace(/§[0-9a-fk-or]/gi, '').replace(/\s+/g, ' ').trim();
    if (desc && typeof desc === 'object') {
        const obj = desc;
        const head = typeof obj.text === 'string' ? obj.text : '';
        const extra = Array.isArray(obj.extra) ? obj.extra.map(flattenMotd).join('') : '';
        return `${head}${extra}`.replace(/§[0-9a-fk-or]/gi, '').replace(/\s+/g, ' ').trim();
    }
    return '';
}
function readServersDat(instanceDir) {
    const file = node_path_1.default.join(instanceDir, 'servers.dat');
    if (!node_fs_1.default.existsSync(file))
        return [];
    try {
        const root = (0, nbt_1.parseNbtBuffer)(node_fs_1.default.readFileSync(file));
        const list = root.value.servers;
        if (!Array.isArray(list))
            return [];
        return list
            .filter((it) => Boolean(it && typeof it === 'object'))
            .map((it) => ({
            name: String(it.name || 'Minecraft Server'),
            ip: String(it.ip || ''),
        }))
            .filter((s) => s.ip.length > 0);
    }
    catch {
        return [];
    }
}
function pingMinecraftServer(address, timeoutMs = 4500) {
    const parts = address.trim().split(':');
    const host = parts[0];
    const port = parseInt(parts[1] || '25565', 10) || 25565;
    if (!host) {
        return Promise.resolve({ address, online: false, error: 'Пустой адрес сервера' });
    }
    return new Promise((resolve) => {
        let settled = false;
        let buf = Buffer.alloc(0);
        let stage = 'status';
        let parsedStatus = {};
        let pingSentAt = 0;
        const done = (res) => {
            if (settled)
                return;
            settled = true;
            clearTimeout(timer);
            sock.destroy();
            resolve(res);
        };
        const sock = node_net_1.default.connect({ host, port });
        const timer = setTimeout(() => done({ address, online: false, error: 'Таймаут ответа' }), timeoutMs);
        sock.on('error', (err) => done({ address, online: false, error: err.message }));
        sock.on('connect', () => {
            const portBuf = Buffer.alloc(2);
            portBuf.writeUInt16BE(port, 0);
            const handshake = framePacket(0x00, Buffer.concat([encodeVarInt(767), packString(host), portBuf, encodeVarInt(1)]));
            const statusReq = framePacket(0x00, Buffer.alloc(0));
            sock.write(Buffer.concat([handshake, statusReq]));
        });
        sock.on('data', (chunk) => {
            buf = Buffer.concat([buf, chunk]);
            if (stage === 'status') {
                const lenInfo = decodeVarInt(buf, 0);
                if (!lenInfo)
                    return;
                const totalNeed = lenInfo.bytesRead + lenInfo.value;
                if (buf.length < totalNeed)
                    return;
                const packetBody = buf.subarray(lenInfo.bytesRead, totalNeed);
                buf = buf.subarray(totalNeed);
                const idInfo = decodeVarInt(packetBody, 0);
                if (!idInfo || idInfo.value !== 0x00) {
                    done({ address, online: false, error: 'Некорректный ответ статуса' });
                    return;
                }
                const strLenInfo = decodeVarInt(packetBody, idInfo.bytesRead);
                if (!strLenInfo) {
                    done({ address, online: false, error: 'Повреждённый JSON статуса' });
                    return;
                }
                const jsonStart = idInfo.bytesRead + strLenInfo.bytesRead;
                const jsonText = packetBody.subarray(jsonStart, jsonStart + strLenInfo.value).toString('utf-8');
                try {
                    const data = JSON.parse(jsonText);
                    parsedStatus = {
                        version: data.version?.name,
                        playersOnline: data.players?.online,
                        playersMax: data.players?.max,
                        motd: flattenMotd(data.description),
                    };
                }
                catch {
                    done({ address, online: false, error: 'Ошибка разбора JSON' });
                    return;
                }
                stage = 'ping';
                pingSentAt = Date.now();
                const tsBuf = Buffer.alloc(8);
                tsBuf.writeBigInt64BE(BigInt(pingSentAt), 0);
                sock.write(framePacket(0x01, tsBuf));
            }
            else {
                const rtt = Math.max(1, Date.now() - pingSentAt);
                done({ address, online: true, latencyMs: rtt, ...parsedStatus });
            }
        });
    });
}
