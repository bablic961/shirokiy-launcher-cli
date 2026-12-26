import fs from 'node:fs';
import path from 'node:path';
import { MinecraftCore } from '../../main/minecraftCore';
import { TimeMachine } from '../../main/timeMachine';
import { DownloadManager, computeFileHash, USER_AGENT } from '../../main/downloader';

export interface ModUpdateCandidate {
  oldFileName: string;
  oldSha1: string;
  newFileName: string;
  newVersionNumber: string;
  newVersionId: string;
  projectId: string;
  downloadUrl: string;
  newSha1?: string;
}

export async function checkModUpdates(mcCore: MinecraftCore, instanceId: string): Promise<ModUpdateCandidate[]> {
  const inst = mcCore.getInstance(instanceId);
  if (!inst) throw new Error('Сборка не найдена.');
  if (inst.loader === 'rust' || inst.loader === 'bedrock' || inst.loader === 'vanilla') return [];

  const modsDir = path.join(inst.dir, 'mods');
  if (!fs.existsSync(modsDir)) return [];

  const jars = fs.readdirSync(modsDir).filter((f) => f.toLowerCase().endsWith('.jar'));
  if (jars.length === 0) return [];

  const hashToFile = new Map<string, string>();
  for (const file of jars) {
    const h = await computeFileHash(path.join(modsDir, file), 'sha1');
    hashToFile.set(h, file);
  }

  const res = await fetch('https://api.modrinth.com/v2/version_files/update', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'User-Agent': USER_AGENT },
    body: JSON.stringify({
      hashes: Array.from(hashToFile.keys()),
      algorithm: 'sha1',
      loaders: [inst.loader],
      game_versions: [inst.mcVersion],
    }),
  });
  if (!res.ok) {
    throw new Error(`Modrinth update API вернул ${res.status}`);
  }

  const data = (await res.json()) as Record<
    string,
    {
      id: string;
      project_id: string;
      version_number: string;
      files: { url: string; filename: string; primary?: boolean; hashes?: { sha1?: string } }[];
    }
  >;

  const updates: ModUpdateCandidate[] = [];
  for (const [oldSha1, ver] of Object.entries(data)) {
    const primary = ver.files.find((f) => f.primary) || ver.files[0];
    if (!primary) continue;
    const newSha1 = primary.hashes?.sha1?.toLowerCase();
    if (newSha1 && newSha1 === oldSha1.toLowerCase()) continue;
    const oldFileName = hashToFile.get(oldSha1);
    if (!oldFileName) continue;
    updates.push({
      oldFileName,
      oldSha1,
      newFileName: primary.filename,
      newVersionNumber: ver.version_number,
      newVersionId: ver.id,
      projectId: ver.project_id,
      downloadUrl: primary.url,
      newSha1,
    });
  }
  return updates;
}

export async function applyModUpdates(
  mcCore: MinecraftCore,
  timeMachine: TimeMachine,
  downloader: DownloadManager,
  instanceId: string,
  candidates: ModUpdateCandidate[]
): Promise<{ updated: number; snapshotId: string }> {
  if (candidates.length === 0) return { updated: 0, snapshotId: '' };
  const inst = mcCore.getInstance(instanceId);
  if (!inst) throw new Error('Сборка не найдена.');

  const snap = timeMachine.createSnapshot(instanceId, `Перед обновлением ${candidates.length} мод.`, false);
  const modsDir = path.join(inst.dir, 'mods');
  let updated = 0;

  for (const cand of candidates) {
    const dest = path.join(modsDir, cand.newFileName);
    await downloader.downloadSingle(cand.downloadUrl, dest, { sha1: cand.newSha1 });
    if (cand.oldFileName !== cand.newFileName) {
      fs.rmSync(path.join(modsDir, cand.oldFileName), { force: true });
    }
    updated++;
  }

  return { updated, snapshotId: snap.id };
}
