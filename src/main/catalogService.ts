import fs from 'node:fs';
import path from 'node:path';
import AdmZip from 'adm-zip';
import {
  CatalogItem,
  CatalogSearchParams,
  CatalogSearchResult,
  ContentCategory,
  InstalledContentItem,
  InstallResult,
  InstanceConfig,
  LoaderType,
} from '../shared/types';
import { computeFileHash, DownloadFileItem, DownloadManager, USER_AGENT } from './downloader';
import { MinecraftCore } from './minecraftCore';
import { LauncherStore } from './store';

const MODRINTH_API = 'https://api.modrinth.com/v2';
const CF_OFFICIAL = 'https://api.curseforge.com/v1';
const CF_PROXY = 'https://api.curse.tools/v1/cf';
const CF_GAME_ID = 432;

const CF_CLASS_IDS: Record<ContentCategory, number> = {
  mod: 6,
  modpack: 4471,
  resourcepack: 12,
  shader: 6552,
  world: 17,
};

const CF_LOADER_IDS: Partial<Record<LoaderType, number>> = {
  forge: 1,
  fabric: 4,
  quilt: 5,
  neoforge: 6,
};

const FOLDER_BY_TYPE: Record<ContentCategory, string> = {
  mod: 'mods',
  modpack: 'mods',
  resourcepack: 'resourcepacks',
  shader: 'shaderpacks',
  world: 'saves',
};

interface ModrinthHit {
  project_id: string;
  slug: string;
  title: string;
  description: string;
  author: string;
  icon_url?: string;
  categories: string[];
  display_categories?: string[];
  downloads: number;
  date_modified: string;
  project_type: string;
  versions: string[];
}

interface ModrinthVersion {
  id: string;
  project_id: string;
  version_number: string;
  version_type?: 'release' | 'beta' | 'alpha';
  game_versions: string[];
  loaders: string[];
  files: {
    url: string;
    filename: string;
    primary: boolean;
    size: number;
    hashes?: { sha1?: string; sha512?: string };
  }[];
  dependencies: {
    version_id?: string | null;
    project_id?: string | null;
    dependency_type: 'required' | 'optional' | 'incompatible' | 'embedded';
  }[];
}

interface CfMod {
  id: number;
  slug: string;
  name: string;
  summary: string;
  authors: { name: string }[];
  logo?: { url: string; thumbnailUrl?: string };
  categories: { name: string }[];
  downloadCount: number;
  dateModified: string;
  classId: number;
  latestFilesIndexes?: { gameVersion: string; modLoader?: number }[];
}

interface CfFile {
  id: number;
  modId: number;
  displayName: string;
  fileName: string;
  downloadUrl?: string | null;
  fileLength: number;
  gameVersions: string[];
  dependencies?: { modId: number; relationType: number }[];
  hashes?: { value: string; algo: number }[];
}

function versionTypeRank(vt?: string): number {
  if (vt === 'release') return 0;
  if (vt === 'beta') return 1;
  return 2;
}

function minorVersionOf(mcVersion: string): string | null {
  const parts = mcVersion.split('.');
  if (parts.length >= 3) return `${parts[0]}.${parts[1]}`;
  return null;
}

export function sanitizeFileName(rawName: string, fallbackExt = '.zip'): string {
  const base = path.basename(rawName || '').trim();
  const ext = path.extname(base);
  const stem = (ext ? base.slice(0, -ext.length) : base)
    .replace(/[<>:"/\\|?*\x00-\x1f]/g, '_')
    .replace(/\s+/g, ' ')
    .replace(/[. ]+$/g, '')
    .trim();
  const cleanExt = ext.replace(/[<>:"/\\|?*\x00-\x1f\s]/g, '') || fallbackExt;
  const safeStem = (stem || `pack_${Date.now()}`).slice(0, 160);
  // Avoid reserved Windows device names (CON, PRN, AUX, NUL, COM1-9, LPT1-9)
  const guarded = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/i.test(safeStem) ? `_${safeStem}` : safeStem;
  return `${guarded}${cleanExt}`;
}

function formatNetError(err: unknown, url: string): Error {
  const e = err as Error & { cause?: { code?: string; hostname?: string; message?: string } };
  const code = e?.cause?.code || (e as NodeJS.ErrnoException)?.code;
  const host = e?.cause?.hostname || (() => { try { return new URL(url).hostname; } catch { return url; } })();
  if (code === 'EAI_AGAIN' || code === 'ENOTFOUND') {
    return new Error(`Временный сбой DNS (${code}) при обращении к ${host}. Проверьте сеть/VPN и повторите.`);
  }
  if (code === 'ECONNRESET' || code === 'ETIMEDOUT' || code === 'UND_ERR_CONNECT_TIMEOUT' || e?.name === 'AbortError') {
    return new Error(`Таймаут или обрыв соединения с ${host} (${code || 'timeout'}).`);
  }
  return e instanceof Error ? e : new Error(String(err));
}

async function fetchWithRetry(
  url: string,
  init: RequestInit = {},
  retries = 5,
  timeoutMs = 20_000
): Promise<Response> {
  let lastErr: Error | null = null;
  for (let attempt = 0; attempt < retries; attempt++) {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), timeoutMs);
    try {
      const res = await fetch(url, { ...init, signal: ctrl.signal });
      clearTimeout(timer);
      if (res.status === 429 || (res.status >= 500 && res.status <= 504)) {
        const retryAfter = Number(res.headers.get('retry-after') || '0');
        const waitMs = Math.min(10_000, Math.max(900 * (attempt + 1), retryAfter * 1000));
        if (attempt < retries - 1) {
          await new Promise((r) => setTimeout(r, waitMs));
          continue;
        }
      }
      return res;
    } catch (err) {
      clearTimeout(timer);
      lastErr = formatNetError(err, url);
      if (attempt < retries - 1) {
        const backoff = Math.min(5000, 800 * (attempt + 1) * (attempt + 1) * 0.5 + 400);
        await new Promise((r) => setTimeout(r, backoff));
      }
    }
  }
  throw lastErr || new Error(`Сетевая ошибка при запросе ${url}`);
}

function pickBestVersionFile(version: ModrinthVersion, type: ContentCategory): ModrinthVersion['files'][number] | undefined {
  if (!version.files || version.files.length === 0) return undefined;
  if (type === 'resourcepack' || type === 'shader' || type === 'world') {
    const primaryZip = version.files.find((f) => f.primary && f.filename.toLowerCase().endsWith('.zip'));
    if (primaryZip) return primaryZip;
    const anyZip = version.files.find((f) => f.filename.toLowerCase().endsWith('.zip'));
    if (anyZip) return anyZip;
  }
  return version.files.find((f) => f.primary) || version.files[0];
}

function versionMatchesInstance(version: ModrinthVersion, instance: InstanceConfig, type: ContentCategory): boolean {
  if (type === 'shader' || type === 'resourcepack') return true;
  const minor = minorVersionOf(instance.mcVersion);
  const mcOk =
    version.game_versions.includes(instance.mcVersion) ||
    (minor !== null && version.game_versions.includes(minor));
  if (!mcOk) return false;
  if (type === 'mod' && instance.loader !== 'vanilla') {
    const allowed = instance.loader === 'quilt' ? ['quilt', 'fabric'] : [instance.loader];
    return version.loaders.some((l) => allowed.includes(l.toLowerCase()));
  }
  return true;
}

export class CatalogService {
  private store: LauncherStore;
  private downloader: DownloadManager;
  private mcCore: MinecraftCore;

  constructor(store: LauncherStore, downloader: DownloadManager, mcCore: MinecraftCore) {
    this.store = store;
    this.downloader = downloader;
    this.mcCore = mcCore;
  }

  private cfRequestConfig(): { baseUrl: string; headers: Record<string, string> } {
    const apiKey = this.store.getSettings().curseforgeApiKey.trim();
    if (apiKey) {
      return {
        baseUrl: CF_OFFICIAL,
        headers: {
          'User-Agent': USER_AGENT,
          Accept: 'application/json',
          'x-api-key': apiKey,
        },
      };
    }
    return {
      baseUrl: CF_PROXY,
      headers: {
        'User-Agent': USER_AGENT,
        Accept: 'application/json',
      },
    };
  }

  public async searchModrinth(params: CatalogSearchParams): Promise<{ items: CatalogItem[]; total: number }> {
    const facets: string[][] = [[`project_type:${params.type}`]];
    const isNonJava = params.loader === 'rust' || params.loader === 'bedrock';
    if (params.mcVersion && !isNonJava && /^\d+\.\d+/.test(params.mcVersion)) {
      facets.push([`versions:${params.mcVersion}`]);
    }
    if (params.loader && params.loader !== 'vanilla' && !isNonJava && (params.type === 'mod' || params.type === 'modpack')) {
      if (params.loader === 'forge') facets.push([`categories:forge`]);
      else if (params.loader === 'neoforge') facets.push([`categories:neoforge`]);
      else if (params.loader === 'fabric') facets.push([`categories:fabric`]);
      else if (params.loader === 'quilt') facets.push([`categories:quilt`, `categories:fabric`]);
    }
    if (params.category) {
      facets.push([`categories:${params.category}`]);
    }

    const index =
      params.sort === 'downloads'
        ? 'downloads'
        : params.sort === 'updated'
        ? 'updated'
        : 'relevance';

    const url = new URL(`${MODRINTH_API}/search`);
    if (params.query.trim()) url.searchParams.set('query', params.query.trim());
    url.searchParams.set('facets', JSON.stringify(facets));
    url.searchParams.set('index', index);
    url.searchParams.set('limit', String(params.limit || 20));
    url.searchParams.set('offset', String(params.offset || 0));

    const res = await fetchWithRetry(url.toString(), { headers: { 'User-Agent': USER_AGENT } });
    if (!res.ok) {
      throw new Error(`Modrinth API error: HTTP ${res.status}`);
    }
    const data = (await res.json()) as { hits: ModrinthHit[]; total_hits: number };
    const items: CatalogItem[] = (data.hits || []).map((h) => ({
      id: `modrinth:${h.project_id}`,
      source: 'modrinth',
      projectId: h.project_id,
      slug: h.slug,
      title: h.title,
      description: h.description,
      author: h.author || 'Unknown',
      iconUrl: h.icon_url,
      categories: h.display_categories || h.categories || [],
      downloads: h.downloads || 0,
      updatedAt: h.date_modified,
      type: params.type,
      loaders: (h.categories || []).filter((c) => ['fabric', 'forge', 'neoforge', 'quilt'].includes(c)),
      gameVersions: h.versions || [],
    }));
    return { items, total: data.total_hits || items.length };
  }

  public async searchCurseForge(params: CatalogSearchParams): Promise<{ items: CatalogItem[]; total: number }> {
    const { baseUrl, headers } = this.cfRequestConfig();
    const url = new URL(`${baseUrl}/mods/search`);
    url.searchParams.set('gameId', String(CF_GAME_ID));
    url.searchParams.set('classId', String(CF_CLASS_IDS[params.type] || 6));
    if (params.query.trim()) url.searchParams.set('searchFilter', params.query.trim());
    const isNonJava = params.loader === 'rust' || params.loader === 'bedrock';
    if (params.mcVersion && !isNonJava && /^\d+\.\d+/.test(params.mcVersion)) {
      url.searchParams.set('gameVersion', params.mcVersion);
    }
    if (params.loader && params.loader !== 'vanilla' && !isNonJava && (params.type === 'mod' || params.type === 'modpack')) {
      const lid = CF_LOADER_IDS[params.loader];
      if (lid) url.searchParams.set('modLoaderType', String(lid));
    }
    url.searchParams.set(
      'sortField',
      params.sort === 'downloads' ? '6' : params.sort === 'updated' ? '3' : '2'
    );
    url.searchParams.set('sortOrder', 'desc');
    url.searchParams.set('pageSize', String(params.limit || 20));
    url.searchParams.set('index', String(params.offset || 0));

    const res = await fetchWithRetry(url.toString(), { headers });
    if (!res.ok) {
      if (res.status === 403 && !this.store.getSettings().curseforgeApiKey.trim()) {
        throw new Error('Публичный прокси CurseForge временно недоступен (HTTP 403) — используйте Modrinth или добавьте CurseForge API-ключ в Настройках');
      }
      throw new Error(`CurseForge API error: HTTP ${res.status}`);
    }
    const data = (await res.json()) as { data: CfMod[]; pagination?: { totalCount?: number } };
    const items: CatalogItem[] = (data.data || []).map((m) => ({
      id: `curseforge:${m.id}`,
      source: 'curseforge',
      projectId: String(m.id),
      slug: m.slug,
      title: m.name,
      description: m.summary || '',
      author: m.authors?.[0]?.name || 'Unknown',
      iconUrl: m.logo?.thumbnailUrl || m.logo?.url,
      categories: (m.categories || []).map((c) => c.name.toLowerCase()),
      downloads: m.downloadCount || 0,
      updatedAt: m.dateModified,
      type: params.type,
      loaders: [],
      gameVersions: Array.from(new Set((m.latestFilesIndexes || []).map((i) => i.gameVersion))),
    }));
    return { items, total: data.pagination?.totalCount || items.length };
  }

  public async search(params: CatalogSearchParams): Promise<CatalogSearchResult> {
    const warnings: string[] = [];
    if (params.source === 'modrinth') {
      const r = await this.searchModrinth(params);
      return { items: r.items, total: r.total, sourceWarnings: warnings };
    }
    if (params.source === 'curseforge') {
      const r = await this.searchCurseForge(params);
      return { items: r.items, total: r.total, sourceWarnings: warnings };
    }

    const halfLimit = Math.max(10, Math.ceil((params.limit || 24) / 2));
    const [mrRes, cfRes] = await Promise.allSettled([
      this.searchModrinth({ ...params, limit: halfLimit }),
      this.searchCurseForge({ ...params, limit: halfLimit }),
    ]);

    const combined: CatalogItem[] = [];
    let total = 0;
    if (mrRes.status === 'fulfilled') {
      combined.push(...mrRes.value.items);
      total += mrRes.value.total;
    } else {
      warnings.push(`Modrinth недоступен: ${mrRes.reason?.message || mrRes.reason}`);
    }
    if (cfRes.status === 'fulfilled') {
      combined.push(...cfRes.value.items);
      total += cfRes.value.total;
    } else {
      warnings.push(`CurseForge недоступен без API-ключа (${cfRes.reason?.message || cfRes.reason}). Показаны результаты Modrinth.`);
    }

    const byKey = new Map<string, CatalogItem>();
    for (const item of combined) {
      const key = `${item.type}:${item.slug.toLowerCase()}`;
      const existing = byKey.get(key);
      if (!existing || item.downloads > existing.downloads) {
        byKey.set(key, item);
      }
    }

    const items = Array.from(byKey.values());
    if (params.sort === 'downloads') {
      items.sort((a, b) => b.downloads - a.downloads);
    } else if (params.sort === 'updated') {
      items.sort((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt));
    }
    return { items, total, sourceWarnings: warnings };
  }

  private async fetchModrinthVersionById(versionId: string): Promise<ModrinthVersion | null> {
    try {
      const res = await fetchWithRetry(`${MODRINTH_API}/version/${encodeURIComponent(versionId)}`, {
        headers: { 'User-Agent': USER_AGENT },
      });
      if (!res.ok) return null;
      return (await res.json()) as ModrinthVersion;
    } catch {
      return null;
    }
  }

  private async fetchModrinthBestVersion(
    projectIdOrSlug: string,
    instance: InstanceConfig,
    type: ContentCategory,
    preferredVersionId?: string | null
  ): Promise<ModrinthVersion> {
    if (preferredVersionId) {
      const pinned = await this.fetchModrinthVersionById(preferredVersionId);
      if (pinned && versionMatchesInstance(pinned, instance, type)) {
        return pinned;
      }
    }

    const isValidMcVer = /^\d+\.\d+/.test(instance.mcVersion);
    const queryVersions = async (gameVersions: string[], useLoaderFilter = true): Promise<ModrinthVersion[]> => {
      const url = new URL(`${MODRINTH_API}/project/${encodeURIComponent(projectIdOrSlug)}/version`);
      if (gameVersions.length > 0) {
        url.searchParams.set('game_versions', JSON.stringify(gameVersions));
      }
      if (useLoaderFilter && type === 'mod' && instance.loader !== 'vanilla' && instance.loader !== 'rust' && instance.loader !== 'bedrock') {
        const loaders = instance.loader === 'quilt' ? ['quilt', 'fabric'] : [instance.loader];
        url.searchParams.set('loaders', JSON.stringify(loaders));
      }
      const res = await fetchWithRetry(url.toString(), { headers: { 'User-Agent': USER_AGENT } });
      if (!res.ok) {
        throw new Error(`Не удалось получить версии проекта ${projectIdOrSlug} (HTTP ${res.status})`);
      }
      return (await res.json()) as ModrinthVersion[];
    };

    const filterPackVersions = (list: ModrinthVersion[]): ModrinthVersion[] => {
      if (type !== 'resourcepack' && type !== 'shader') return list;
      const withZip = list.filter((v) => v.files?.some((f) => f.filename.toLowerCase().endsWith('.zip')));
      return withZip.length > 0 ? withZip : list;
    };

    let versions: ModrinthVersion[] = [];
    if (isValidMcVer) {
      versions = filterPackVersions(await queryVersions([instance.mcVersion]));
      if (versions.length === 0) {
        const minor = minorVersionOf(instance.mcVersion);
        if (minor) {
          versions = filterPackVersions(await queryVersions([minor]));
        }
      }
    }
    if (versions.length === 0 && (type === 'shader' || type === 'resourcepack' || type === 'world')) {
      versions = filterPackVersions(await queryVersions([], false));
    }
    if (versions.length === 0) {
      throw new Error(
        `Для ${instance.mcVersion} (${instance.loader}) нет совместимой версии «${projectIdOrSlug}».`
      );
    }

    // Prefer exact mcVersion match (when fallen back), then stable release over beta/alpha
    const minor = minorVersionOf(instance.mcVersion);
    versions.sort((a, b) => {
      const aExact = a.game_versions?.includes(instance.mcVersion) ? 0 : minor && a.game_versions?.includes(minor) ? 1 : 2;
      const bExact = b.game_versions?.includes(instance.mcVersion) ? 0 : minor && b.game_versions?.includes(minor) ? 1 : 2;
      if (aExact !== bExact) return aExact - bExact;
      return versionTypeRank(a.version_type) - versionTypeRank(b.version_type);
    });
    return versions[0];
  }

  private async fetchModrinthProjectMeta(projectIdOrSlug: string): Promise<ModrinthHit | null> {
    try {
      const res = await fetchWithRetry(`${MODRINTH_API}/project/${encodeURIComponent(projectIdOrSlug)}`, {
        headers: { 'User-Agent': USER_AGENT },
      });
      if (!res.ok) return null;
      const p = (await res.json()) as {
        id: string;
        slug: string;
        title: string;
        description: string;
        icon_url?: string;
        categories?: string[];
        downloads?: number;
        updated?: string;
        project_type?: string;
        game_versions?: string[];
      };
      return {
        project_id: p.id,
        slug: p.slug,
        title: p.title,
        description: p.description,
        author: '',
        icon_url: p.icon_url,
        categories: p.categories || [],
        downloads: p.downloads || 0,
        date_modified: p.updated || new Date().toISOString(),
        project_type: p.project_type || 'mod',
        versions: p.game_versions || [],
      };
    } catch {
      return null;
    }
  }

  private async runModrinthInstallQueue(
    instance: InstanceConfig,
    initialQueue: { projectId?: string; versionId?: string | null; type: ContentCategory; isDep: boolean }[],
    metaOverride?: { title?: string; slug?: string; iconUrl?: string; categories?: string[] }
  ): Promise<InstallResult> {
    const installedList = this.mcCore.getInstalledContent(instance.id);
    const alreadyIds = new Set(
      installedList
        .filter((i) => i.source === 'modrinth' && fs.existsSync(path.join(instance.dir, FOLDER_BY_TYPE[i.type], i.fileName)))
        .map((i) => i.projectId)
    );
    const visitedProjects = new Set<string>();
    const visitedVersions = new Set<string>();
    const queue = [...initialQueue];
    const newlyInstalled: InstalledContentItem[] = [];
    const dependencyNames: string[] = [];
    const warnings: string[] = [];

    while (queue.length > 0) {
      const current = queue.shift()!;
      const visitKey = current.projectId || `ver:${current.versionId || ''}`;
      if (!current.projectId && !current.versionId) continue;
      if (current.projectId && visitedProjects.has(current.projectId)) continue;
      if (!current.projectId && current.versionId && visitedVersions.has(current.versionId)) continue;

      if (current.projectId) visitedProjects.add(current.projectId);
      if (current.versionId) visitedVersions.add(current.versionId);

      let version: ModrinthVersion | null = null;
      try {
        if (current.projectId) {
          version = await this.fetchModrinthBestVersion(
            current.projectId,
            instance,
            current.isDep ? 'mod' : current.type,
            current.versionId
          );
        } else if (current.versionId) {
          const direct = await this.fetchModrinthVersionById(current.versionId);
          if (!direct) {
            throw new Error(`Версия зависимости ${current.versionId} не найдена.`);
          }
          version = versionMatchesInstance(direct, instance, 'mod')
            ? direct
            : await this.fetchModrinthBestVersion(direct.project_id, instance, 'mod');
        }
      } catch (err) {
        if (current.isDep) {
          warnings.push(`Зависимость ${visitKey}: ${(err as Error).message}`);
          continue;
        }
        throw err;
      }

      if (!version) continue;
      visitedProjects.add(version.project_id);
      visitedVersions.add(version.id);

      const enqueueDeps = (ver: ModrinthVersion) => {
        for (const dep of ver.dependencies || []) {
          if (dep.dependency_type !== 'required') continue;
          if (!dep.project_id && !dep.version_id) continue;
          if (dep.project_id && alreadyIds.has(dep.project_id)) continue;
          if (dep.project_id && visitedProjects.has(dep.project_id)) continue;
          if (!dep.project_id && dep.version_id && visitedVersions.has(dep.version_id)) continue;
          queue.push({
            projectId: dep.project_id || undefined,
            versionId: dep.version_id || undefined,
            type: 'mod',
            isDep: true,
          });
        }
      };

      // Even if dependency is already installed, still walk its transitive required dependencies
      if (alreadyIds.has(version.project_id) && current.isDep) {
        enqueueDeps(version);
        continue;
      }

      const itemType: ContentCategory = current.isDep ? 'mod' : current.type;
      const file = pickBestVersionFile(version, itemType);
      if (!file) continue;

      const meta = await this.fetchModrinthProjectMeta(version.project_id);
      const folder = path.join(instance.dir, FOLDER_BY_TYPE[itemType]);
      fs.mkdirSync(folder, { recursive: true });
      const safeName = sanitizeFileName(file.filename, itemType === 'mod' ? '.jar' : '.zip');
      const destPath = path.join(folder, safeName);
      const displayName = !current.isDep && metaOverride?.title ? metaOverride.title : meta?.title || safeName;

      const taskId = `install-${version.project_id}-${Date.now()}`;
      await this.downloader.downloadBatch(
        taskId,
        displayName,
        current.isDep ? 'Автоустановка зависимости...' : 'Скачивание файла...',
        [
          {
            url: file.url,
            dest: destPath,
            sha1: file.hashes?.sha1,
            sha512: file.hashes?.sha512,
            size: file.size,
          },
        ],
        2
      );

      let storedFileName = safeName;
      if (itemType === 'world' && safeName.toLowerCase().endsWith('.zip')) {
        const worldDirName = path.basename(safeName, '.zip');
        const worldDest = path.join(folder, worldDirName);
        fs.mkdirSync(worldDest, { recursive: true });
        new AdmZip(destPath).extractAllTo(worldDest, true);
        fs.rmSync(destPath, { force: true });
        storedFileName = worldDirName;
      }

      const record: InstalledContentItem = {
        id: `modrinth:${version.project_id}`,
        source: 'modrinth',
        projectId: version.project_id,
        versionId: version.id,
        slug: meta?.slug || metaOverride?.slug || version.project_id,
        name: displayName,
        type: itemType,
        fileName: storedFileName,
        versionNumber: version.version_number,
        iconUrl: meta?.icon_url || metaOverride?.iconUrl,
        categories: meta?.categories || metaOverride?.categories || [],
        enabled: true,
        installedAt: new Date().toISOString(),
      };

      const existingIdx = installedList.findIndex((i) => i.id === record.id);
      if (existingIdx !== -1) installedList[existingIdx] = record;
      else installedList.push(record);

      alreadyIds.add(version.project_id);
      newlyInstalled.push(record);
      if (current.isDep) {
        dependencyNames.push(displayName);
      }

      if (itemType === 'mod') {
        enqueueDeps(version);
      }
    }

    this.mcCore.saveInstalledContent(instance.id, installedList);
    return {
      installed: newlyInstalled,
      dependenciesInstalled: dependencyNames.length,
      dependencyNames,
      warnings,
    };
  }

  public async installModrinthItem(
    instanceId: string,
    projectIdOrSlug: string,
    type: ContentCategory,
    metaOverride?: { title?: string; slug?: string; iconUrl?: string; categories?: string[] }
  ): Promise<InstallResult> {
    const instance = this.mcCore.getInstance(instanceId);
    if (!instance) throw new Error('Сборка не найдена');
    return this.runModrinthInstallQueue(
      instance,
      [{ projectId: projectIdOrSlug, type, isDep: false }],
      metaOverride
    );
  }

  public async resolveMissingDependencies(instanceId: string): Promise<InstallResult> {
    const instance = this.mcCore.getInstance(instanceId);
    if (!instance) throw new Error('Сборка не найдена');

    const modsDir = path.join(instance.dir, 'mods');
    const installed = this.mcCore.getInstalledContent(instanceId);
    const seedQueue: { projectId?: string; versionId?: string | null; type: ContentCategory; isDep: boolean }[] = [];
    const trackedFiles = new Set(installed.filter((i) => i.type === 'mod').map((i) => i.fileName.toLowerCase()));
    const knownVersionIds: string[] = [];

    for (const item of installed) {
      if (item.type !== 'mod' || !item.enabled) continue;
      if (item.source === 'modrinth' && item.versionId) {
        knownVersionIds.push(item.versionId);
      }
    }

    // Lookup untracked jar files via SHA1 hash against Modrinth API
    if (fs.existsSync(modsDir)) {
      const untrackedHashes: string[] = [];
      for (const fname of fs.readdirSync(modsDir)) {
        if (!fname.toLowerCase().endsWith('.jar')) continue;
        if (trackedFiles.has(fname.toLowerCase())) continue;
        const full = path.join(modsDir, fname);
        if (fs.statSync(full).isFile()) {
          untrackedHashes.push(await computeFileHash(full, 'sha1'));
        }
      }
      if (untrackedHashes.length > 0) {
        try {
          const res = await fetch(`${MODRINTH_API}/version_files`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', 'User-Agent': USER_AGENT },
            body: JSON.stringify({ hashes: untrackedHashes, algorithm: 'sha1' }),
          });
          if (res.ok) {
            const mapped = (await res.json()) as Record<string, ModrinthVersion>;
            for (const ver of Object.values(mapped)) {
              for (const dep of ver.dependencies || []) {
                if (dep.dependency_type === 'required' && (dep.project_id || dep.version_id)) {
                  seedQueue.push({
                    projectId: dep.project_id || undefined,
                    versionId: dep.version_id || undefined,
                    type: 'mod',
                    isDep: true,
                  });
                }
              }
            }
          }
        } catch {
          // Ignore hash lookup failures
        }
      }
    }

    // Inspect dependencies for tracked Modrinth mods
    if (knownVersionIds.length > 0) {
      const res = await fetch(`${MODRINTH_API}/versions?ids=${encodeURIComponent(JSON.stringify(knownVersionIds))}`, {
        headers: { 'User-Agent': USER_AGENT },
      });
      if (res.ok) {
        const versions = (await res.json()) as ModrinthVersion[];
        for (const ver of versions) {
          for (const dep of ver.dependencies || []) {
            if (dep.dependency_type === 'required' && (dep.project_id || dep.version_id)) {
              seedQueue.push({
                projectId: dep.project_id || undefined,
                versionId: dep.version_id || undefined,
                type: 'mod',
                isDep: true,
              });
            }
          }
        }
      }
    }

    if (seedQueue.length === 0) {
      return { installed: [], dependenciesInstalled: 0, dependencyNames: [], warnings: [] };
    }

    return this.runModrinthInstallQueue(instance, seedQueue);
  }

  private cfDownloadUrlFallback(fileId: number, fileName: string): string {
    const part1 = Math.floor(fileId / 1000);
    const part2 = fileId % 1000;
    return `https://mediafilez.forgecdn.net/files/${part1}/${part2}/${encodeURIComponent(fileName)}`;
  }

  private cfDownloadUrlCandidates(file: CfFile): string[] {
    const part1 = Math.floor(file.id / 1000);
    const part2 = file.id % 1000;
    const encoded = encodeURIComponent(file.fileName);
    const plusEncoded = encoded.replace(/%20/g, '+');
    const urls: string[] = [];
    if (file.downloadUrl) urls.push(file.downloadUrl);
    urls.push(`https://mediafilez.forgecdn.net/files/${part1}/${part2}/${encoded}`);
    urls.push(`https://edge.forgecdn.net/files/${part1}/${part2}/${encoded}`);
    if (plusEncoded !== encoded) {
      urls.push(`https://mediafilez.forgecdn.net/files/${part1}/${part2}/${plusEncoded}`);
    }
    return Array.from(new Set(urls));
  }

  private async fetchCfFiles(modId: number, instance: InstanceConfig, type: ContentCategory): Promise<CfFile[]> {
    const { baseUrl, headers } = this.cfRequestConfig();
    const isValidMcVer = /^\d+\.\d+/.test(instance.mcVersion);
    const query = async (withMcVer: boolean): Promise<CfFile[]> => {
      const url = new URL(`${baseUrl}/mods/${modId}/files`);
      if (withMcVer && isValidMcVer) {
        url.searchParams.set('gameVersion', instance.mcVersion);
      }
      if (type === 'mod' && instance.loader !== 'vanilla' && instance.loader !== 'rust' && instance.loader !== 'bedrock') {
        const lid = CF_LOADER_IDS[instance.loader];
        if (lid) url.searchParams.set('modLoaderType', String(lid));
      }
      url.searchParams.set('pageSize', '15');
      const res = await fetchWithRetry(url.toString(), { headers });
      if (!res.ok) {
        throw new Error(`CurseForge files error: HTTP ${res.status}`);
      }
      const data = (await res.json()) as { data: CfFile[] };
      return data.data || [];
    };

    let files = isValidMcVer ? await query(true) : [];
    if (files.length === 0 && (type === 'shader' || type === 'resourcepack' || type === 'world')) {
      files = await query(false);
    }
    return files;
  }

  private async fetchCfMod(modId: number): Promise<CfMod | null> {
    try {
      const { baseUrl, headers } = this.cfRequestConfig();
      const res = await fetchWithRetry(`${baseUrl}/mods/${modId}`, { headers });
      if (!res.ok) return null;
      const data = (await res.json()) as { data: CfMod };
      return data.data;
    } catch {
      return null;
    }
  }

  public async installCurseForgeItem(
    instanceId: string,
    modIdNum: number,
    type: ContentCategory,
    metaOverride?: { title?: string; slug?: string; iconUrl?: string; categories?: string[] }
  ): Promise<InstallResult> {
    const instance = this.mcCore.getInstance(instanceId);
    if (!instance) throw new Error('Сборка не найдена');

    const installedList = this.mcCore.getInstalledContent(instanceId);
    const alreadyIds = new Set(
      installedList.filter((i) => i.source === 'curseforge').map((i) => i.projectId)
    );
    const visited = new Set<number>();
    const queue: { modId: number; isDep: boolean }[] = [{ modId: modIdNum, isDep: false }];
    const newlyInstalled: InstalledContentItem[] = [];
    const dependencyNames: string[] = [];
    const warnings: string[] = [];

    while (queue.length > 0) {
      const current = queue.shift()!;
      if (visited.has(current.modId)) continue;
      visited.add(current.modId);

      const files = await this.fetchCfFiles(current.modId, instance, current.isDep ? 'mod' : type);
      if (files.length === 0) {
        if (current.isDep) {
          warnings.push(`Зависимость CurseForge #${current.modId} не найдена для ${instance.mcVersion}`);
          continue;
        }
        throw new Error(
          `Нет совместимой версии CurseForge #${current.modId} для ${instance.mcVersion} (${instance.loader}).`
        );
      }

      const file = files[0];
      const candidates = this.cfDownloadUrlCandidates(file);
      const itemType: ContentCategory = current.isDep ? 'mod' : type;
      const folder = path.join(instance.dir, FOLDER_BY_TYPE[itemType]);
      fs.mkdirSync(folder, { recursive: true });
      const safeName = sanitizeFileName(file.fileName, itemType === 'mod' ? '.jar' : '.zip');
      const destPath = path.join(folder, safeName);
      const sha1 = file.hashes?.find((h) => h.algo === 1)?.value;

      const modMeta = await this.fetchCfMod(current.modId);
      const displayName = !current.isDep && metaOverride?.title ? metaOverride.title : modMeta?.name || file.displayName;
      const taskId = `install-cf-${current.modId}-${Date.now()}`;
      try {
        await this.downloader.downloadBatch(
          taskId,
          displayName,
          current.isDep ? 'Автоустановка зависимости CurseForge...' : 'Скачивание файла CurseForge...',
          [
            {
              url: candidates[0],
              fallbackUrls: candidates.slice(1),
              dest: destPath,
              sha1,
              size: file.fileLength,
            },
          ],
          2
        );
      } catch (cfErr) {
        // Fallback: if CurseForge blocks 3rd-party download, try exact match on Modrinth
        if (!current.isDep && (metaOverride?.slug || metaOverride?.title || modMeta?.slug)) {
          try {
            const q = metaOverride?.slug || modMeta?.slug || metaOverride?.title || displayName;
            const mrRes = await this.searchModrinth({
              query: q,
              source: 'modrinth',
              type: itemType,
              mcVersion: instance.mcVersion,
              limit: 3,
            });
            if (mrRes.items[0]) {
              const mrInstall = await this.installModrinthItem(instanceId, mrRes.items[0].projectId, itemType, {
                title: mrRes.items[0].title,
                slug: mrRes.items[0].slug,
                iconUrl: mrRes.items[0].iconUrl,
                categories: mrRes.items[0].categories,
              });
              mrInstall.warnings.push(`CurseForge заблокировал скачивание — скачано зеркало с Modrinth (${mrRes.items[0].title}).`);
              return mrInstall;
            }
          } catch {
            // Fall through to original CurseForge error
          }
        }
        throw cfErr;
      }

      let storedFileName = safeName;
      if (itemType === 'world' && safeName.toLowerCase().endsWith('.zip')) {
        const worldDirName = path.basename(safeName, '.zip');
        const worldDest = path.join(folder, worldDirName);
        fs.mkdirSync(worldDest, { recursive: true });
        new AdmZip(destPath).extractAllTo(worldDest, true);
        fs.rmSync(destPath, { force: true });
        storedFileName = worldDirName;
      }

      const record: InstalledContentItem = {
        id: `curseforge:${current.modId}`,
        source: 'curseforge',
        projectId: String(current.modId),
        versionId: String(file.id),
        slug: modMeta?.slug || metaOverride?.slug || String(current.modId),
        name: displayName,
        type: itemType,
        fileName: storedFileName,
        versionNumber: file.displayName,
        iconUrl: modMeta?.logo?.thumbnailUrl || modMeta?.logo?.url || metaOverride?.iconUrl,
        categories: modMeta?.categories?.map((c) => c.name.toLowerCase()) || metaOverride?.categories || [],
        enabled: true,
        installedAt: new Date().toISOString(),
      };

      const existingIdx = installedList.findIndex((i) => i.id === record.id);
      if (existingIdx !== -1) installedList[existingIdx] = record;
      else installedList.push(record);

      alreadyIds.add(String(current.modId));
      newlyInstalled.push(record);
      if (current.isDep) dependencyNames.push(displayName);

      if (itemType === 'mod') {
        for (const dep of file.dependencies || []) {
          if (dep.relationType === 3 && !alreadyIds.has(String(dep.modId)) && !visited.has(dep.modId)) {
            queue.push({ modId: dep.modId, isDep: true });
          }
        }
      }
    }

    this.mcCore.saveInstalledContent(instanceId, installedList);
    return {
      installed: newlyInstalled,
      dependenciesInstalled: dependencyNames.length,
      dependencyNames,
      warnings,
    };
  }

  public async installCatalogItem(instanceId: string, item: CatalogItem): Promise<InstallResult> {
    if (item.source === 'modrinth') {
      return this.installModrinthItem(instanceId, item.projectId, item.type, {
        title: item.title,
        slug: item.slug,
        iconUrl: item.iconUrl,
        categories: item.categories,
      });
    }
    return this.installCurseForgeItem(instanceId, Number(item.projectId), item.type, {
      title: item.title,
      slug: item.slug,
      iconUrl: item.iconUrl,
      categories: item.categories,
    });
  }

  public async installModpackAsInstance(item: CatalogItem): Promise<InstanceConfig> {
    const cacheDir = path.join(this.store.getSettings().dataDir, 'cache');
    fs.mkdirSync(cacheDir, { recursive: true });

    if (item.source === 'modrinth') {
      const res = await fetch(`${MODRINTH_API}/project/${encodeURIComponent(item.projectId)}/version`, {
        headers: { 'User-Agent': USER_AGENT },
      });
      if (!res.ok) throw new Error(`Не удалось получить версии модпака (${res.status})`);
      const versions = (await res.json()) as ModrinthVersion[];
      const latest = versions[0];
      const file = latest?.files.find((f) => f.filename.endsWith('.mrpack')) || latest?.files[0];
      if (!file) throw new Error('Файл .mrpack не найден у выбранного модпака.');
      const dest = path.join(cacheDir, file.filename);
      await this.downloader.downloadSingle(file.url, dest, { sha1: file.hashes?.sha1 });
      const inst = await this.importModpackFile(dest, item.title);
      fs.rmSync(dest, { force: true });
      return inst;
    } else {
      const { baseUrl, headers } = this.cfRequestConfig();
      const res = await fetch(`${baseUrl}/mods/${item.projectId}/files?pageSize=5`, { headers });
      if (!res.ok) throw new Error(`Не удалось получить файлы модпака CurseForge (${res.status})`);
      const data = (await res.json()) as { data: CfFile[] };
      const file = data.data?.[0];
      if (!file) throw new Error('Файлы модпака CurseForge не найдены.');
      const dlUrl = file.downloadUrl || this.cfDownloadUrlFallback(file.id, file.fileName);
      const dest = path.join(cacheDir, file.fileName);
      await this.downloader.downloadSingle(dlUrl, dest);
      const inst = await this.importModpackFile(dest, item.title);
      fs.rmSync(dest, { force: true });
      return inst;
    }
  }

  public async importModpackFile(filePath: string, nameOverride?: string): Promise<InstanceConfig> {
    if (!fs.existsSync(filePath)) {
      throw new Error('Файл сборки не найден.');
    }
    const zip = new AdmZip(filePath);
    const entries = zip.getEntries();

    const findEntry = (fileName: string) =>
      entries.find((e) => {
        const norm = e.entryName.replace(/\\/g, '/');
        return norm === fileName || norm.endsWith(`/${fileName}`);
      }) || null;

    const mrIndexEntry = findEntry('modrinth.index.json');
    if (mrIndexEntry) {
      return this.importMrpack(zip, JSON.parse(mrIndexEntry.getData().toString('utf-8')), nameOverride);
    }

    const cfManifestEntry = findEntry('manifest.json');
    if (cfManifestEntry && cfManifestEntry.entryName.replace(/\\/g, '/').split('/').length <= 2) {
      try {
        const parsed = JSON.parse(cfManifestEntry.getData().toString('utf-8'));
        if (parsed?.minecraft?.version) {
          return this.importCurseForgeZip(zip, parsed, nameOverride);
        }
      } catch {
        // Not a CurseForge manifest, continue checking Prism/MultiMC
      }
    }

    const mmcEntry = findEntry('mmc-pack.json');
    const cfgEntry = findEntry('instance.cfg');
    if (mmcEntry || cfgEntry) {
      const refPath = (mmcEntry || cfgEntry)!.entryName.replace(/\\/g, '/');
      const rootPrefix = refPath.includes('/') ? refPath.slice(0, refPath.lastIndexOf('/') + 1) : '';
      return this.importPrismMultiMcZip(zip, rootPrefix, mmcEntry, cfgEntry, filePath, nameOverride);
    }

    throw new Error(
      'Неподдерживаемый архив сборки: не найдены modrinth.index.json, manifest.json (CurseForge) или mmc-pack.json / instance.cfg (Prism/MultiMC).'
    );
  }

  private async importPrismMultiMcZip(
    zip: AdmZip,
    rootPrefix: string,
    mmcEntry: AdmZip.IZipEntry | null,
    cfgEntry: AdmZip.IZipEntry | null,
    filePath: string,
    nameOverride?: string
  ): Promise<InstanceConfig> {
    const taskId = `prism-import-${Date.now()}`;
    let mcVersion = '1.21.1';
    let loader: LoaderType = 'vanilla';
    let loaderVersion = '';

    if (mmcEntry) {
      const pack = JSON.parse(mmcEntry.getData().toString('utf-8')) as {
        components?: { uid?: string; version?: string }[];
      };
      for (const comp of pack.components || []) {
        const uid = (comp.uid || '').toLowerCase();
        const ver = comp.version || '';
        if (uid === 'net.minecraft' && ver) mcVersion = ver;
        else if (uid === 'net.fabricmc.fabric-loader') {
          loader = 'fabric';
          loaderVersion = ver;
        } else if (uid === 'org.quiltmc.quilt-loader') {
          loader = 'quilt';
          loaderVersion = ver;
        } else if (uid === 'net.neoforged') {
          loader = 'neoforge';
          loaderVersion = ver;
        } else if (uid === 'net.minecraftforge') {
          loader = 'forge';
          loaderVersion = ver;
        }
      }
    }

    let instName = nameOverride || path.basename(filePath, path.extname(filePath));
    let ramMb: number | undefined;
    let jvmArgs: string | undefined;
    let description = 'Импортировано из Prism Launcher / MultiMC';

    if (cfgEntry) {
      const cfgLines = cfgEntry.getData().toString('utf-8').split(/\r?\n/);
      const kv = new Map<string, string>();
      for (const line of cfgLines) {
        const eq = line.indexOf('=');
        if (eq === -1) continue;
        kv.set(line.slice(0, eq).trim(), line.slice(eq + 1).trim());
      }
      if (!nameOverride && kv.get('name')) instName = kv.get('name')!;
      const maxMem = parseInt(kv.get('MaxMemAlloc') || '', 10);
      if (Number.isFinite(maxMem) && maxMem >= 512) {
        ramMb = Math.min(16384, maxMem);
      }
      if (kv.get('OverrideJavaArgs') === 'true' && kv.get('JvmArgs')) {
        jvmArgs = kv.get('JvmArgs');
      }
      if (kv.get('notes')) {
        description = kv.get('notes')!;
      }
    }

    const inst = this.mcCore.createInstance({
      name: instName,
      mcVersion,
      loader,
      loaderVersion,
      ramMb,
      jvmArgs,
      description,
    });

    const entries = zip.getEntries();
    const gamePrefixes = [`${rootPrefix}minecraft/`, `${rootPrefix}.minecraft/`];
    const toExtract = entries.filter((e) => {
      if (e.isDirectory) return false;
      const norm = e.entryName.replace(/\\/g, '/');
      return gamePrefixes.some((p) => norm.startsWith(p));
    });

    this.downloader.emit({
      taskId,
      title: `Импорт Prism: ${inst.name}`,
      phase: `Распаковка файлов (${toExtract.length})...`,
      downloadedBytes: 0,
      totalBytes: Math.max(1, toExtract.length),
      completedFiles: 0,
      totalFiles: Math.max(1, toExtract.length),
      speedBytesPerSec: 0,
      status: 'active',
    });

    let extracted = 0;
    for (const entry of toExtract) {
      const norm = entry.entryName.replace(/\\/g, '/');
      const matchedPrefix = gamePrefixes.find((p) => norm.startsWith(p))!;
      const rel = norm.slice(matchedPrefix.length);
      if (!rel || rel.includes('..')) continue;
      const dest = path.join(inst.dir, rel);
      fs.mkdirSync(path.dirname(dest), { recursive: true });
      fs.writeFileSync(dest, entry.getData());
      extracted++;
      if (extracted % 15 === 0 || extracted === toExtract.length) {
        this.downloader.emit({
          taskId,
          title: `Импорт Prism: ${inst.name}`,
          phase: `Распаковка файлов (${extracted}/${toExtract.length})...`,
          downloadedBytes: extracted,
          totalBytes: Math.max(1, toExtract.length),
          completedFiles: extracted,
          totalFiles: Math.max(1, toExtract.length),
          speedBytesPerSec: 0,
          status: 'active',
        });
      }
    }

    // Index mods (and identify them via Modrinth SHA1 batch lookup + local JAR fallback)
    const modsDir = path.join(inst.dir, 'mods');
    const records: InstalledContentItem[] = [];
    if (fs.existsSync(modsDir)) {
      const modFiles = fs.readdirSync(modsDir).filter((f) => /\.jar(\.disabled)?$/i.test(f));
      const hashByFile = new Map<string, string>();
      for (const fname of modFiles) {
        const full = path.join(modsDir, fname);
        if (fs.statSync(full).isFile()) {
          hashByFile.set(fname, await computeFileHash(full, 'sha1'));
        }
      }

      this.downloader.emit({
        taskId,
        title: `Импорт Prism: ${inst.name}`,
        phase: `Определение метаданных модов (${modFiles.length})...`,
        downloadedBytes: toExtract.length,
        totalBytes: Math.max(1, toExtract.length),
        completedFiles: toExtract.length,
        totalFiles: Math.max(1, toExtract.length),
        speedBytesPerSec: 0,
        status: 'active',
      });

      let mrVersionByHash: Record<string, ModrinthVersion> = {};
      let mrProjectById = new Map<
        string,
        { id: string; slug: string; title: string; icon_url?: string; categories?: string[] }
      >();
      const hashes = Array.from(hashByFile.values());
      if (hashes.length > 0) {
        try {
          const vRes = await fetch(`${MODRINTH_API}/version_files`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', 'User-Agent': USER_AGENT },
            body: JSON.stringify({ hashes, algorithm: 'sha1' }),
          });
          if (vRes.ok) {
            mrVersionByHash = (await vRes.json()) as Record<string, ModrinthVersion>;
            const projectIds = Array.from(
              new Set(Object.values(mrVersionByHash).map((v) => v.project_id).filter(Boolean))
            );
            if (projectIds.length > 0) {
              const pRes = await fetch(
                `${MODRINTH_API}/projects?ids=${encodeURIComponent(JSON.stringify(projectIds))}`,
                { headers: { 'User-Agent': USER_AGENT } }
              );
              if (pRes.ok) {
                const projs = (await pRes.json()) as {
                  id: string;
                  slug: string;
                  title: string;
                  icon_url?: string;
                  categories?: string[];
                }[];
                for (const p of projs) mrProjectById.set(p.id, p);
              }
            }
          }
        } catch {
          // Non-fatal: fall back to reading metadata directly from JAR
        }
      }

      for (const fname of modFiles) {
        const enabled = !fname.toLowerCase().endsWith('.disabled');
        const sha1 = hashByFile.get(fname);
        const mrVer = sha1 ? mrVersionByHash[sha1] : undefined;
        const mrProj = mrVer ? mrProjectById.get(mrVer.project_id) : undefined;

        if (mrVer && mrProj) {
          records.push({
            id: `modrinth:${mrProj.id}`,
            source: 'modrinth',
            projectId: mrProj.id,
            versionId: mrVer.id,
            slug: mrProj.slug,
            name: mrProj.title,
            type: 'mod',
            fileName: fname,
            versionNumber: mrVer.version_number,
            iconUrl: mrProj.icon_url,
            categories: mrProj.categories || [],
            enabled,
            installedAt: new Date().toISOString(),
          });
          continue;
        }

        // Local metadata fallback from inside the JAR
        let displayName = fname.replace(/\.jar(\.disabled)?$/i, '');
        let versionNumber = 'local';
        let slug = displayName.toLowerCase().replace(/[^a-z0-9_-]+/g, '-');
        try {
          const jarZip = new AdmZip(path.join(modsDir, fname));
          const neo = jarZip.getEntry('META-INF/neoforge.mods.toml') || jarZip.getEntry('META-INF/mods.toml');
          const fab = jarZip.getEntry('fabric.mod.json');
          if (neo) {
            const raw = neo.getData().toString('utf-8');
            const nameMatch = raw.match(/^\s*displayName\s*=\s*"([^"]+)"/m);
            const idMatch = raw.match(/^\s*modId\s*=\s*"([^"]+)"/m);
            const verMatch = raw.match(/^\s*version\s*=\s*"([^"]+)"/m);
            if (nameMatch) displayName = nameMatch[1].trim();
            if (idMatch) slug = idMatch[1].trim().toLowerCase();
            if (verMatch && !verMatch[1].includes('${')) versionNumber = verMatch[1].trim();
          } else if (fab) {
            const data = JSON.parse(fab.getData().toString('utf-8')) as {
              id?: string;
              name?: string;
              version?: string;
            };
            if (data.name) displayName = data.name;
            if (data.id) slug = data.id.toLowerCase();
            if (data.version) versionNumber = data.version;
          }
        } catch {
          // Keep filename fallback
        }

        records.push({
          id: `local:${fname}`,
          source: 'local',
          projectId: fname,
          versionId: versionNumber,
          slug,
          name: displayName,
          type: 'mod',
          fileName: fname,
          versionNumber,
          categories: [],
          enabled,
          installedAt: new Date().toISOString(),
        });
      }
    }

    this.mcCore.saveInstalledContent(inst.id, records);
    this.downloader.emit({
      taskId,
      title: `Импорт Prism: ${inst.name}`,
      phase: `Готово (${records.length} модов)`,
      downloadedBytes: Math.max(1, toExtract.length),
      totalBytes: Math.max(1, toExtract.length),
      completedFiles: Math.max(1, toExtract.length),
      totalFiles: Math.max(1, toExtract.length),
      speedBytesPerSec: 0,
      status: 'done',
    });

    return inst;
  }

  private async importMrpack(
    zip: AdmZip,
    index: {
      name: string;
      summary?: string;
      dependencies: Record<string, string>;
      files: {
        path: string;
        hashes?: { sha1?: string; sha512?: string };
        downloads: string[];
        fileSize?: number;
        env?: { client?: string };
      }[];
    },
    nameOverride?: string
  ): Promise<InstanceConfig> {
    const deps = index.dependencies || {};
    const mcVersion = deps.minecraft || '1.20.4';
    let loader: LoaderType = 'vanilla';
    let loaderVersion = '';
    if (deps['fabric-loader']) {
      loader = 'fabric';
      loaderVersion = deps['fabric-loader'];
    } else if (deps['quilt-loader']) {
      loader = 'quilt';
      loaderVersion = deps['quilt-loader'];
    } else if (deps['neoforge']) {
      loader = 'neoforge';
      loaderVersion = deps['neoforge'];
    } else if (deps['forge']) {
      loader = 'forge';
      loaderVersion = deps['forge'];
    }

    const inst = this.mcCore.createInstance({
      name: nameOverride || index.name || `Modpack ${mcVersion}`,
      mcVersion,
      loader,
      loaderVersion,
      description: index.summary || 'Импортировано из .mrpack',
    });

    const downloads: DownloadFileItem[] = [];
    const records: InstalledContentItem[] = [];
    for (const f of index.files || []) {
      if (f.env?.client === 'unsupported') continue;
      if (!f.downloads || f.downloads.length === 0) continue;
      const safeRelRaw = f.path.replace(/\\/g, '/').replace(/^\/+/, '');
      if (safeRelRaw.includes('..')) continue;
      const dirPart = path.posix.dirname(safeRelRaw);
      const basePart = sanitizeFileName(path.posix.basename(safeRelRaw), '.jar');
      const safeRel = dirPart && dirPart !== '.' ? `${dirPart}/${basePart}` : basePart;
      downloads.push({
        url: f.downloads[0],
        fallbackUrls: f.downloads.slice(1),
        dest: path.join(inst.dir, safeRel),
        sha1: f.hashes?.sha1,
        sha512: f.hashes?.sha512,
        size: f.fileSize,
      });
      if (safeRel.startsWith('mods/') && safeRel.endsWith('.jar')) {
        const fname = path.basename(safeRel);
        records.push({
          id: `local:${fname}`,
          source: 'local',
          projectId: fname,
          versionId: 'mrpack',
          slug: fname.replace(/\.jar$/i, ''),
          name: fname.replace(/\.jar$/i, ''),
          type: 'mod',
          fileName: fname,
          versionNumber: 'mrpack',
          categories: [],
          enabled: true,
          installedAt: new Date().toISOString(),
        });
      }
    }

    try {
      await this.downloader.downloadBatch(
        `mrpack-${inst.id}`,
        `Импорт «${inst.name}»`,
        'Скачивание файлов модпака (.mrpack)...',
        downloads,
        Math.min(4, Math.max(1, this.store.getSettings().concurrentDownloads))
      );
    } catch (err) {
      try {
        this.mcCore.deleteInstance(inst.id);
      } catch {
        // Ignore cleanup failure
      }
      throw err;
    }

    for (const entry of zip.getEntries()) {
      if (entry.isDirectory) continue;
      const norm = entry.entryName.replace(/\\/g, '/');
      let rel = '';
      if (norm.startsWith('overrides/')) rel = norm.slice('overrides/'.length);
      else if (norm.startsWith('client-overrides/')) rel = norm.slice('client-overrides/'.length);
      if (!rel || rel.includes('..')) continue;
      const dest = path.join(inst.dir, rel);
      fs.mkdirSync(path.dirname(dest), { recursive: true });
      fs.writeFileSync(dest, entry.getData());
    }

    this.mcCore.saveInstalledContent(inst.id, records);
    return inst;
  }

  private async importCurseForgeZip(
    zip: AdmZip,
    manifest: {
      name: string;
      minecraft: { version: string; modLoaders?: { id: string; primary?: boolean }[] };
      overrides?: string;
      files?: { projectID: number; fileID: number; required?: boolean }[];
    },
    nameOverride?: string
  ): Promise<InstanceConfig> {
    const mcVersion = manifest.minecraft?.version || '1.20.1';
    const primaryLoader =
      manifest.minecraft?.modLoaders?.find((l) => l.primary) ||
      manifest.minecraft?.modLoaders?.[0];
    let loader: LoaderType = 'vanilla';
    let loaderVersion = '';
    if (primaryLoader?.id) {
      const [prefix, ver] = primaryLoader.id.split('-');
      if (['fabric', 'forge', 'neoforge', 'quilt'].includes(prefix)) {
        loader = prefix as LoaderType;
        loaderVersion = ver || '';
      }
    }

    const inst = this.mcCore.createInstance({
      name: nameOverride || manifest.name || `CurseForge ${mcVersion}`,
      mcVersion,
      loader,
      loaderVersion,
      description: 'Импортировано из CurseForge .zip',
    });

    const { baseUrl, headers } = this.cfRequestConfig();
    const downloads: DownloadFileItem[] = [];
    const records: InstalledContentItem[] = [];

    const cfFiles = manifest.files || [];
    for (const f of cfFiles) {
      try {
        const res = await fetch(`${baseUrl}/mods/${f.projectID}/files/${f.fileID}`, { headers });
        if (!res.ok) continue;
        const json = (await res.json()) as { data: CfFile };
        const fileData = json.data;
        if (!fileData) continue;
        const candidates = this.cfDownloadUrlCandidates(fileData);
        const safeModName = sanitizeFileName(fileData.fileName, '.jar');
        downloads.push({
          url: candidates[0],
          fallbackUrls: candidates.slice(1),
          dest: path.join(inst.dir, 'mods', safeModName),
          sha1: fileData.hashes?.find((h) => h.algo === 1)?.value,
          size: fileData.fileLength,
        });
        records.push({
          id: `curseforge:${f.projectID}`,
          source: 'curseforge',
          projectId: String(f.projectID),
          versionId: String(f.fileID),
          slug: String(f.projectID),
          name: fileData.displayName || safeModName,
          type: 'mod',
          fileName: safeModName,
          versionNumber: fileData.displayName || String(f.fileID),
          categories: [],
          enabled: true,
          installedAt: new Date().toISOString(),
        });
      } catch {
        // Skip inaccessible third-party file
      }
    }

    if (downloads.length > 0) {
      try {
        await this.downloader.downloadBatch(
          `cfpack-${inst.id}`,
          `Импорт «${inst.name}»`,
          'Скачивание модов CurseForge...',
          downloads,
          Math.min(4, Math.max(1, this.store.getSettings().concurrentDownloads))
        );
      } catch (err) {
        try {
          this.mcCore.deleteInstance(inst.id);
        } catch {
          // Ignore cleanup failure
        }
        throw err;
      }
    }

    const overridesDir = (manifest.overrides || 'overrides').replace(/\/+$/, '') + '/';
    for (const entry of zip.getEntries()) {
      if (entry.isDirectory) continue;
      const norm = entry.entryName.replace(/\\/g, '/');
      if (!norm.startsWith(overridesDir)) continue;
      const rel = norm.slice(overridesDir.length);
      if (!rel || rel.includes('..')) continue;
      const dest = path.join(inst.dir, rel);
      fs.mkdirSync(path.dirname(dest), { recursive: true });
      fs.writeFileSync(dest, entry.getData());
    }

    this.mcCore.saveInstalledContent(inst.id, records);
    return inst;
  }
}
