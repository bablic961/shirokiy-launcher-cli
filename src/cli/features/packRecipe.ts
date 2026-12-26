import zlib from 'node:zlib';
import { InstanceConfig, LoaderType } from '../../shared/types';
import { MinecraftCore } from '../../main/minecraftCore';
import { CatalogService } from '../../main/catalogService';

export interface PackRecipe {
  v: 1;
  name: string;
  mcVersion: string;
  loader: LoaderType;
  loaderVersion: string;
  ramMb: number;
  mods: {
    source: 'modrinth' | 'curseforge';
    projectId: string;
    versionId: string;
    slug: string;
    type: 'mod' | 'resourcepack' | 'shader';
  }[];
}

const RECIPE_PREFIX = 'SHIROKIY-PACK-';

export function exportPackRecipe(mcCore: MinecraftCore, instanceId: string): { code: string; recipe: PackRecipe } {
  const inst = mcCore.getInstance(instanceId);
  if (!inst) throw new Error('Сборка не найдена.');
  const content = mcCore.getInstalledContent(inst.id);
  const mods = content
    .filter((m) => (m.source === 'modrinth' || m.source === 'curseforge') && m.projectId && m.type !== 'world' && m.type !== 'modpack')
    .map((m) => ({
      source: m.source as 'modrinth' | 'curseforge',
      projectId: m.projectId,
      versionId: m.versionId,
      slug: m.slug,
      type: m.type as 'mod' | 'resourcepack' | 'shader',
    }));

  const recipe: PackRecipe = {
    v: 1,
    name: inst.name,
    mcVersion: inst.mcVersion,
    loader: inst.loader,
    loaderVersion: inst.loaderVersion,
    ramMb: inst.ramMb,
    mods,
  };
  const compressed = zlib.deflateSync(Buffer.from(JSON.stringify(recipe), 'utf-8'));
  const code = RECIPE_PREFIX + compressed.toString('base64url');
  return { code, recipe };
}

export function decodePackRecipe(code: string): PackRecipe {
  const clean = code.trim();
  if (!clean.startsWith(RECIPE_PREFIX)) {
    throw new Error(`Код рецепта должен начинаться с ${RECIPE_PREFIX}`);
  }
  const b64 = clean.slice(RECIPE_PREFIX.length);
  const raw = zlib.inflateSync(Buffer.from(b64, 'base64url')).toString('utf-8');
  const parsed = JSON.parse(raw) as PackRecipe;
  if (parsed.v !== 1 || !parsed.mcVersion || !parsed.loader || !Array.isArray(parsed.mods)) {
    throw new Error('Повреждённый рецепт сборки.');
  }
  return parsed;
}

export async function importPackRecipe(
  mcCore: MinecraftCore,
  catalog: CatalogService,
  code: string,
  customName?: string
): Promise<{ instance: InstanceConfig; installed: number; skipped: number }> {
  const recipe = decodePackRecipe(code);
  const inst = mcCore.createInstance({
    name: customName || `${recipe.name} (Recipe)`,
    mcVersion: recipe.mcVersion,
    loader: recipe.loader,
    loaderVersion: recipe.loaderVersion,
    ramMb: recipe.ramMb,
    description: `Восстановлено из рецепта SHIROKIY-PACK (${recipe.mods.length} элементов).`,
  });

  let installed = 0;
  let skipped = 0;
  for (const m of recipe.mods) {
    try {
      if (m.source === 'modrinth') {
        await catalog.installCatalogItem(inst.id, {
          id: m.projectId,
          projectId: m.projectId,
          source: 'modrinth',
          slug: m.slug || m.projectId,
          title: m.slug || m.projectId,
          description: '',
          author: '',
          downloads: 0,
          updatedAt: new Date().toISOString(),
          categories: [],
          gameVersions: [recipe.mcVersion],
          loaders: [recipe.loader],
          type: m.type,
        });
        installed++;
      } else {
        skipped++;
      }
    } catch {
      skipped++;
    }
  }
  return { instance: inst, installed, skipped };
}
