"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.exportPackRecipe = exportPackRecipe;
exports.decodePackRecipe = decodePackRecipe;
exports.importPackRecipe = importPackRecipe;
const node_zlib_1 = __importDefault(require("node:zlib"));
const RECIPE_PREFIX = 'SHIROKIY-PACK-';
function exportPackRecipe(mcCore, instanceId) {
    const inst = mcCore.getInstance(instanceId);
    if (!inst)
        throw new Error('Сборка не найдена.');
    const content = mcCore.getInstalledContent(inst.id);
    const mods = content
        .filter((m) => (m.source === 'modrinth' || m.source === 'curseforge') && m.projectId && m.type !== 'world' && m.type !== 'modpack')
        .map((m) => ({
        source: m.source,
        projectId: m.projectId,
        versionId: m.versionId,
        slug: m.slug,
        type: m.type,
    }));
    const recipe = {
        v: 1,
        name: inst.name,
        mcVersion: inst.mcVersion,
        loader: inst.loader,
        loaderVersion: inst.loaderVersion,
        ramMb: inst.ramMb,
        mods,
    };
    const compressed = node_zlib_1.default.deflateSync(Buffer.from(JSON.stringify(recipe), 'utf-8'));
    const code = RECIPE_PREFIX + compressed.toString('base64url');
    return { code, recipe };
}
function decodePackRecipe(code) {
    const clean = code.trim();
    if (!clean.startsWith(RECIPE_PREFIX)) {
        throw new Error(`Код рецепта должен начинаться с ${RECIPE_PREFIX}`);
    }
    const b64 = clean.slice(RECIPE_PREFIX.length);
    const raw = node_zlib_1.default.inflateSync(Buffer.from(b64, 'base64url')).toString('utf-8');
    const parsed = JSON.parse(raw);
    if (parsed.v !== 1 || !parsed.mcVersion || !parsed.loader || !Array.isArray(parsed.mods)) {
        throw new Error('Повреждённый рецепт сборки.');
    }
    return parsed;
}
async function importPackRecipe(mcCore, catalog, code, customName) {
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
            }
            else {
                skipped++;
            }
        }
        catch {
            skipped++;
        }
    }
    return { instance: inst, installed, skipped };
}
