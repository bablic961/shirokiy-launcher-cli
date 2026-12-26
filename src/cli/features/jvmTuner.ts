import os from 'node:os';
import { InstanceConfig } from '../../shared/types';
import { JavaManager } from '../../main/javaManager';

export interface JvmProfile {
  id: 'zgc' | 'aikar' | 'lowram';
  name: string;
  ramMb: number;
  jvmArgs: string;
  reason: string;
}

export interface HostHardware {
  totalRamMb: number;
  freeRamMb: number;
  cpuCores: number;
  maxJavaMajor: number;
}

export async function inspectHostHardware(javaManager: JavaManager): Promise<HostHardware> {
  const totalRamMb = Math.round(os.totalmem() / 1024 / 1024);
  const freeRamMb = Math.round(os.freemem() / 1024 / 1024);
  const cpuCores = os.cpus().length || 4;
  let maxJavaMajor = 21;
  try {
    const javas = await javaManager.detectAll();
    if (javas.length > 0) maxJavaMajor = Math.max(...javas.map((j) => j.major));
  } catch {
    // Keep default
  }
  return { totalRamMb, freeRamMb, cpuCores, maxJavaMajor };
}

export function recommendRamMb(totalRamMb: number, modCount: number): number {
  let desired = modCount >= 120 ? 8192 : modCount >= 50 ? 6144 : modCount >= 15 ? 4096 : 3072;
  const maxSafe = Math.max(2048, Math.floor((totalRamMb * 0.65) / 512) * 512);
  if (desired > maxSafe) desired = maxSafe;
  return desired;
}

export function buildJvmProfiles(
  inst: InstanceConfig,
  modCount: number,
  hw: HostHardware
): JvmProfile[] {
  const safeRam = recommendRamMb(hw.totalRamMb, modCount);
  const lowRam = Math.max(2048, Math.min(safeRam, 4096));
  const threads = Math.max(2, Math.min(hw.cpuCores, 8));

  const zgcArgs = [
    '-XX:+UseZGC',
    ...(hw.maxJavaMajor >= 21 && hw.maxJavaMajor < 24 ? ['-XX:+ZGenerational'] : []),
    '-XX:+UnlockExperimentalVMOptions',
    '-XX:+DisableExplicitGC',
    '-XX:+AlwaysPreTouch',
    '-XX:+PerfDisableSharedMem',
    `-XX:ConcGCThreads=${Math.max(1, Math.floor(threads / 2))}`,
  ].join(' ');

  const aikarArgs = [
    '-XX:+UseG1GC',
    '-XX:+ParallelRefProcEnabled',
    '-XX:MaxGCPauseMillis=200',
    '-XX:+UnlockExperimentalVMOptions',
    '-XX:+DisableExplicitGC',
    '-XX:+AlwaysPreTouch',
    safeRam >= 12288 ? '-XX:G1NewSizePercent=40' : '-XX:G1NewSizePercent=30',
    safeRam >= 12288 ? '-XX:G1MaxNewSizePercent=50' : '-XX:G1MaxNewSizePercent=40',
    safeRam >= 12288 ? '-XX:G1HeapRegionSize=16M' : '-XX:G1HeapRegionSize=8M',
    '-XX:G1ReservePercent=20',
    '-XX:G1HeapWastePercent=5',
    '-XX:InitiatingHeapOccupancyPercent=15',
    '-XX:SurvivorRatio=32',
    '-XX:+PerfDisableSharedMem',
  ].join(' ');

  const lowRamArgs = [
    '-XX:+UseG1GC',
    '-XX:MaxGCPauseMillis=50',
    '-XX:+DisableExplicitGC',
    '-XX:G1NewSizePercent=20',
    '-XX:G1ReservePercent=15',
    '-XX:G1HeapRegionSize=4M',
    '-XX:+UseStringDeduplication',
  ].join(' ');

  return [
    {
      id: 'zgc',
      name: 'Generational ZGC (минимум фризов)',
      ramMb: safeRam,
      jvmArgs: zgcArgs,
      reason: `Java ${hw.maxJavaMajor}, ${hw.cpuCores} ядер, ${(hw.totalRamMb / 1024).toFixed(1)} ГБ ОЗУ — паузы GC < 1 мс.`,
    },
    {
      id: 'aikar',
      name: 'Aikar G1GC (стабильный для модов)',
      ramMb: safeRam,
      jvmArgs: aikarArgs,
      reason: `Классический тюнинг для ${modCount} мод. на ${inst.mcVersion} (${(safeRam / 1024).toFixed(1)} ГБ выделено).`,
    },
    {
      id: 'lowram',
      name: 'Low-RAM Saver (экономия памяти)',
      ramMb: lowRam,
      jvmArgs: lowRamArgs,
      reason: `Бережный режим с дедупликацией строк для систем ≤ 8 ГБ ОЗУ (свободно сейчас ${(hw.freeRamMb / 1024).toFixed(1)} ГБ).`,
    },
  ];
}
