"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.parseNbtBuffer = parseNbtBuffer;
const node_zlib_1 = __importDefault(require("node:zlib"));
class NbtReader {
    buf;
    off = 0;
    constructor(buf) {
        this.buf = buf;
    }
    readByte() {
        const v = this.buf.readInt8(this.off);
        this.off += 1;
        return v;
    }
    readUByte() {
        const v = this.buf.readUInt8(this.off);
        this.off += 1;
        return v;
    }
    readShort() {
        const v = this.buf.readInt16BE(this.off);
        this.off += 2;
        return v;
    }
    readUShort() {
        const v = this.buf.readUInt16BE(this.off);
        this.off += 2;
        return v;
    }
    readInt() {
        const v = this.buf.readInt32BE(this.off);
        this.off += 4;
        return v;
    }
    readLong() {
        const v = this.buf.readBigInt64BE(this.off);
        this.off += 8;
        return v;
    }
    readFloat() {
        const v = this.buf.readFloatBE(this.off);
        this.off += 4;
        return v;
    }
    readDouble() {
        const v = this.buf.readDoubleBE(this.off);
        this.off += 8;
        return v;
    }
    readString() {
        const len = this.readUShort();
        const s = this.buf.subarray(this.off, this.off + len).toString('utf-8');
        this.off += len;
        return s;
    }
    readPayload(type) {
        switch (type) {
            case 1: return this.readByte();
            case 2: return this.readShort();
            case 3: return this.readInt();
            case 4: return this.readLong();
            case 5: return this.readFloat();
            case 6: return this.readDouble();
            case 7: {
                const len = this.readInt();
                const slice = Buffer.from(this.buf.subarray(this.off, this.off + len));
                this.off += len;
                return slice;
            }
            case 8: return this.readString();
            case 9: {
                const elemType = this.readUByte();
                const len = this.readInt();
                const arr = [];
                for (let i = 0; i < len; i++) {
                    arr.push(this.readPayload(elemType));
                }
                return arr;
            }
            case 10: {
                const obj = {};
                while (this.off < this.buf.length) {
                    const t = this.readUByte();
                    if (t === 0)
                        break;
                    const name = this.readString();
                    obj[name] = this.readPayload(t);
                }
                return obj;
            }
            case 11: {
                const len = this.readInt();
                const arr = [];
                for (let i = 0; i < len; i++)
                    arr.push(this.readInt());
                return arr;
            }
            case 12: {
                const len = this.readInt();
                const arr = [];
                for (let i = 0; i < len; i++)
                    arr.push(this.readLong());
                return arr;
            }
            default:
                throw new Error(`Неизвестный тип NBT-тега: ${type}`);
        }
    }
}
function parseNbtBuffer(raw) {
    let data = raw;
    if (raw.length >= 2 && raw[0] === 0x1f && raw[1] === 0x8b) {
        data = node_zlib_1.default.gunzipSync(raw);
    }
    const reader = new NbtReader(data);
    const rootType = reader.readUByte();
    if (rootType !== 10) {
        throw new Error(`Корневой тег NBT должен быть TAG_Compound (10), получено ${rootType}`);
    }
    const name = reader.readString();
    const value = reader.readPayload(10);
    return { name, value };
}
