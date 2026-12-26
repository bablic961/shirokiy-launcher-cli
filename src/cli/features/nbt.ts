import zlib from 'node:zlib';

export type NbtValue =
  | number
  | bigint
  | string
  | Buffer
  | NbtValue[]
  | { [key: string]: NbtValue };

export interface NbtRoot {
  name: string;
  value: { [key: string]: NbtValue };
}

class NbtReader {
  private buf: Buffer;
  private off = 0;

  constructor(buf: Buffer) {
    this.buf = buf;
  }

  public readByte(): number {
    const v = this.buf.readInt8(this.off);
    this.off += 1;
    return v;
  }
  public readUByte(): number {
    const v = this.buf.readUInt8(this.off);
    this.off += 1;
    return v;
  }
  public readShort(): number {
    const v = this.buf.readInt16BE(this.off);
    this.off += 2;
    return v;
  }
  public readUShort(): number {
    const v = this.buf.readUInt16BE(this.off);
    this.off += 2;
    return v;
  }
  public readInt(): number {
    const v = this.buf.readInt32BE(this.off);
    this.off += 4;
    return v;
  }
  public readLong(): bigint {
    const v = this.buf.readBigInt64BE(this.off);
    this.off += 8;
    return v;
  }
  public readFloat(): number {
    const v = this.buf.readFloatBE(this.off);
    this.off += 4;
    return v;
  }
  public readDouble(): number {
    const v = this.buf.readDoubleBE(this.off);
    this.off += 8;
    return v;
  }
  public readString(): string {
    const len = this.readUShort();
    const s = this.buf.subarray(this.off, this.off + len).toString('utf-8');
    this.off += len;
    return s;
  }
  public readPayload(type: number): NbtValue {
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
        const arr: NbtValue[] = [];
        for (let i = 0; i < len; i++) {
          arr.push(this.readPayload(elemType));
        }
        return arr;
      }
      case 10: {
        const obj: { [key: string]: NbtValue } = {};
        while (this.off < this.buf.length) {
          const t = this.readUByte();
          if (t === 0) break;
          const name = this.readString();
          obj[name] = this.readPayload(t);
        }
        return obj;
      }
      case 11: {
        const len = this.readInt();
        const arr: number[] = [];
        for (let i = 0; i < len; i++) arr.push(this.readInt());
        return arr;
      }
      case 12: {
        const len = this.readInt();
        const arr: bigint[] = [];
        for (let i = 0; i < len; i++) arr.push(this.readLong());
        return arr;
      }
      default:
        throw new Error(`Неизвестный тип NBT-тега: ${type}`);
    }
  }
}

export function parseNbtBuffer(raw: Buffer): NbtRoot {
  let data = raw;
  if (raw.length >= 2 && raw[0] === 0x1f && raw[1] === 0x8b) {
    data = zlib.gunzipSync(raw);
  }
  const reader = new NbtReader(data);
  const rootType = reader.readUByte();
  if (rootType !== 10) {
    throw new Error(`Корневой тег NBT должен быть TAG_Compound (10), получено ${rootType}`);
  }
  const name = reader.readString();
  const value = reader.readPayload(10) as { [key: string]: NbtValue };
  return { name, value };
}
