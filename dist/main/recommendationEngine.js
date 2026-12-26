"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.RecommendationEngine = void 0;
const downloader_1 = require("./downloader");
const TAG_LABELS = {
    optimization: 'Оптимизация',
    technology: 'Индустриал',
    magic: 'Магия',
    adventure: 'Приключения / RPG',
    worldgen: 'Генерация мира',
    decoration: 'Декор',
    equipment: 'Снаряжение',
    utility: 'Утилиты',
    food: 'Еда и фермерство',
    mobs: 'Мобы',
    storage: 'Хранение',
    social: 'Мультиплеер',
    'game-mechanics': 'Ванилла+',
    library: 'Библиотеки',
    horror: 'Хоррор',
};
const KNOWN_TAG_ALIASES = {
    performance: 'optimization',
    fps: 'optimization',
    tech: 'technology',
    industrial: 'technology',
    rpg: 'adventure',
    horror: 'horror',
    spooky: 'horror',
    'vanilla-plus': 'game-mechanics',
    'cosmetic': 'decoration',
    'world generation': 'worldgen',
};
const SYNERGY_RULES = [
    // Performance core
    {
        key: 'perf-sodium',
        title: 'Sodium',
        description: 'Мощнейший движок рендеринга для Fabric/NeoForge: рост FPS в 2–4 раза.',
        reason: 'В сборке нет мода оптимизации рендеринга',
        slug: 'sodium',
        type: 'mod',
        loaders: ['fabric', 'quilt', 'neoforge'],
        whenMissingAny: ['sodium', 'embeddium', 'rubidium', 'optifine'],
    },
    {
        key: 'perf-embeddium',
        title: 'Embeddium',
        description: 'Форк Sodium для Forge/NeoForge с отличной совместимостью с модами.',
        reason: 'В сборке Forge нет оптимизации рендеринга',
        slug: 'embeddium',
        type: 'mod',
        loaders: ['forge'],
        whenMissingAny: ['embeddium', 'sodium', 'rubidium', 'optifine'],
    },
    {
        key: 'perf-lithium',
        title: 'Lithium',
        description: 'Оптимизация игровой логики, физики и тиков без изменения механик.',
        reason: 'Ускоряет загрузку и TPS сервера/мира',
        slug: 'lithium',
        type: 'mod',
        loaders: ['fabric', 'quilt', 'neoforge'],
        whenMissingAny: ['lithium', 'radium', 'canary'],
    },
    {
        key: 'perf-ferrite',
        title: 'FerriteCore',
        description: 'Снижает потребление оперативной памяти Minecraft на 30–50%.',
        reason: 'Экономия ОЗУ для стабильного FPS',
        slug: 'ferrite-core',
        type: 'mod',
        loaders: ['fabric', 'forge', 'neoforge', 'quilt'],
        whenMissingAny: ['ferrite-core', 'ferritecore'],
    },
    {
        key: 'perf-immediatelyfast',
        title: 'ImmediatelyFast',
        description: 'Ускоряет отрисовку интерфейса, мобов, текста и табличек.',
        reason: 'Отлично дополняет Sodium/Embeddium',
        slug: 'immediatelyfast',
        type: 'mod',
        loaders: ['fabric', 'forge', 'neoforge', 'quilt'],
        whenMissingAny: ['immediatelyfast'],
    },
    {
        key: 'perf-entityculling',
        title: 'EntityCulling',
        description: 'Не рендерит сущности и сундуки, скрытые за стенами.',
        reason: 'Повышает FPS в базах и городах',
        slug: 'entityculling',
        type: 'mod',
        loaders: ['fabric', 'forge', 'neoforge', 'quilt'],
        whenMissingAny: ['entityculling'],
    },
    // Create addons
    {
        key: 'syn-create-addition',
        title: 'Create Crafts & Additions',
        description: 'Мост между кинетикой Create и электрической энергией (FE).',
        reason: 'Вы установили Create — отличный аддон для энергии',
        slug: 'createaddition',
        type: 'mod',
        whenPresentAny: ['create'],
        whenMissingAny: ['createaddition', 'create-crafts-and-additions'],
    },
    {
        key: 'syn-create-rails',
        title: "Create: Steam 'n' Rails",
        description: 'Расширение железных дорог, рельсов, семафоров и поездов для Create.',
        reason: 'Компаньон к Create для масштабных поездов',
        slug: 'create-steam-n-rails',
        type: 'mod',
        whenPresentAny: ['create'],
        whenMissingAny: ['create-steam-n-rails', 'railways'],
    },
    {
        key: 'syn-create-slice',
        title: 'Create Slice & Dice',
        description: 'Автоматизация кухни Farmer’s Delight с механизмами Create.',
        reason: 'Удобное дополнение к Create',
        slug: 'slice-and-dice',
        type: 'mod',
        whenPresentAny: ['create'],
        whenMissingAny: ['slice-and-dice'],
    },
    // Shaders synergy
    {
        key: 'syn-shader-comp',
        title: 'Complementary Shaders - Reimagined',
        description: 'Популярнейший сбалансированный шейдерпак с красивым освещением.',
        reason: 'Установлен загрузчик шейдеров Iris/Oculus',
        slug: 'complementary-reimagined',
        type: 'shader',
        whenPresentAny: ['iris', 'oculus'],
        whenMissingAny: ['complementary-reimagined', 'complementary-unbound'],
    },
    {
        key: 'syn-shader-bsl',
        title: 'BSL Shaders',
        description: 'Мягкая тёплая картинка, объёмные облака и высокая скорость.',
        reason: 'Установлен загрузчик шейдеров Iris/Oculus',
        slug: 'bsl-shaders',
        type: 'shader',
        whenPresentAny: ['iris', 'oculus'],
        whenMissingAny: ['bsl-shaders'],
    },
    // AE2 synergy
    {
        key: 'syn-ae2-mega',
        title: 'MEGA Cells',
        description: 'Гигантские ячейки хранения для Applied Energistics 2.',
        reason: 'Дополнение к установленному Applied Energistics 2',
        slug: 'mega-cells',
        type: 'mod',
        whenPresentAny: ['ae2', 'applied-energistics-2'],
        whenMissingAny: ['mega-cells'],
    },
    // Recipe viewer when mods are present
    {
        key: 'syn-emi',
        title: 'EMI',
        description: 'Быстрый современный просмотрщик рецептов и дерева крафтов.',
        reason: 'Удобный справочник рецептов для сборки с модами',
        slug: 'emi',
        type: 'mod',
        loaders: ['fabric', 'forge', 'neoforge', 'quilt'],
        whenMissingAny: ['emi', 'jei', 'roughly-enough-items', 'rei'],
    },
];
class RecommendationEngine {
    store;
    mcCore;
    catalog;
    constructor(store, mcCore, catalog) {
        this.store = store;
        this.mcCore = mcCore;
        this.catalog = catalog;
    }
    normalizeTag(raw) {
        const low = raw.toLowerCase().trim();
        if (KNOWN_TAG_ALIASES[low])
            return KNOWN_TAG_ALIASES[low];
        return low;
    }
    analyzePlayerProfile() {
        const instances = this.mcCore.getInstances();
        const history = this.store.getHistory();
        const tagScores = new Map();
        const loaderCounts = new Map();
        const versionCounts = new Map();
        const installedIds = new Set();
        let totalMods = 0;
        for (const inst of instances) {
            const weight = 1 + Math.min(5, (inst.playCount || 0) * 0.4);
            loaderCounts.set(inst.loader, (loaderCounts.get(inst.loader) || 0) + weight);
            versionCounts.set(inst.mcVersion, (versionCounts.get(inst.mcVersion) || 0) + weight);
            const items = this.mcCore.getInstalledContent(inst.id);
            totalMods += items.filter((i) => i.type === 'mod').length;
            for (const item of items) {
                installedIds.add(item.id);
                for (const cat of item.categories || []) {
                    const norm = this.normalizeTag(cat);
                    if (TAG_LABELS[norm]) {
                        tagScores.set(norm, (tagScores.get(norm) || 0) + weight);
                    }
                }
            }
        }
        // Recent launches boost loader/version preference
        for (const h of history.slice(0, 15)) {
            loaderCounts.set(h.loader, (loaderCounts.get(h.loader) || 0) + 0.5);
            versionCounts.set(h.mcVersion, (versionCounts.get(h.mcVersion) || 0) + 0.5);
        }
        const topTags = Array.from(tagScores.entries())
            .sort((a, b) => b[1] - a[1])
            .slice(0, 5)
            .map(([tag, score]) => ({
            tag,
            label: TAG_LABELS[tag] || tag,
            score: Math.round(score * 10) / 10,
        }));
        if (topTags.length === 0) {
            topTags.push({ tag: 'optimization', label: TAG_LABELS.optimization, score: 1 }, { tag: 'adventure', label: TAG_LABELS.adventure, score: 0.9 }, { tag: 'game-mechanics', label: TAG_LABELS['game-mechanics'], score: 0.8 });
        }
        const preferredLoader = Array.from(loaderCounts.entries()).sort((a, b) => b[1] - a[1])[0]?.[0] || 'fabric';
        const preferredMcVersion = Array.from(versionCounts.entries()).sort((a, b) => b[1] - a[1])[0]?.[0] || '1.21.1';
        return {
            topTags,
            totalInstances: instances.length,
            totalMods,
            totalLaunches: history.length,
            preferredLoader,
            preferredMcVersion,
        };
    }
    async getRecommendations(targetInstanceId) {
        const profile = this.analyzePlayerProfile();
        const instances = this.mcCore.getInstances();
        const targetInst = targetInstanceId
            ? instances.find((i) => i.id === targetInstanceId)
            : instances[0];
        const installedSlugs = new Set();
        for (const inst of instances) {
            for (const it of this.mcCore.getInstalledContent(inst.id)) {
                installedSlugs.add(it.slug.toLowerCase());
            }
        }
        const warnings = [];
        const primaryTag = profile.topTags[0]?.tag || 'optimization';
        const secondaryTag = profile.topTags[1]?.tag || 'adventure';
        const [forYouPrimary, forYouSecondary, packsRes] = await Promise.allSettled([
            this.catalog.searchModrinth({
                query: '',
                source: 'modrinth',
                type: 'mod',
                mcVersion: targetInst?.mcVersion || profile.preferredMcVersion,
                loader: targetInst?.loader && targetInst.loader !== 'vanilla' ? targetInst.loader : undefined,
                category: primaryTag === 'horror' ? undefined : primaryTag,
                sort: 'downloads',
                limit: 12,
            }),
            this.catalog.searchModrinth({
                query: secondaryTag === 'horror' ? 'horror' : '',
                source: 'modrinth',
                type: 'mod',
                mcVersion: targetInst?.mcVersion || profile.preferredMcVersion,
                loader: targetInst?.loader && targetInst.loader !== 'vanilla' ? targetInst.loader : undefined,
                category: secondaryTag === 'horror' ? undefined : secondaryTag,
                sort: 'downloads',
                limit: 10,
            }),
            this.catalog.search({
                query: '',
                source: 'all',
                type: 'modpack',
                sort: 'downloads',
                limit: 10,
            }),
        ]);
        const userTagWeights = new Map();
        for (const t of profile.topTags) {
            userTagWeights.set(t.tag, t.score);
        }
        const candidateMap = new Map();
        const ingest = (items) => {
            for (const item of items) {
                if (installedSlugs.has(item.slug.toLowerCase()))
                    continue;
                if (candidateMap.has(item.id))
                    continue;
                let tagBonus = 0;
                const matchedLabels = [];
                for (const c of item.categories) {
                    const norm = this.normalizeTag(c);
                    const w = userTagWeights.get(norm);
                    if (w) {
                        tagBonus += w * 18;
                        if (TAG_LABELS[norm] && !matchedLabels.includes(TAG_LABELS[norm])) {
                            matchedLabels.push(TAG_LABELS[norm]);
                        }
                    }
                }
                const popularityScore = Math.log10(Math.max(10, item.downloads)) * 10;
                const totalScore = Math.round(tagBonus + popularityScore);
                const reason = matchedLabels.length > 0
                    ? `По вашим интересам: ${matchedLabels.slice(0, 2).join(', ')}`
                    : `Популярное для ${targetInst?.mcVersion || profile.preferredMcVersion}`;
                candidateMap.set(item.id, {
                    ...item,
                    score: totalScore,
                    reason,
                });
            }
        };
        if (forYouPrimary.status === 'fulfilled')
            ingest(forYouPrimary.value.items);
        else
            warnings.push(forYouPrimary.reason?.message || 'Ошибка загрузки ленты рекомендаций');
        if (forYouSecondary.status === 'fulfilled')
            ingest(forYouSecondary.value.items);
        const forYou = Array.from(candidateMap.values())
            .sort((a, b) => (b.score || 0) - (a.score || 0))
            .slice(0, 12);
        const trendingPacks = packsRes.status === 'fulfilled'
            ? packsRes.value.items.slice(0, 8)
            : [];
        if (packsRes.status === 'rejected') {
            warnings.push(packsRes.reason?.message || 'Ошибка загрузки популярных сборок');
        }
        return {
            profile,
            forYou,
            trendingPacks,
            warnings,
        };
    }
    async getInstanceSynergy(instanceId) {
        const inst = this.mcCore.getInstance(instanceId);
        if (!inst)
            return [];
        const installed = this.mcCore.getInstalledContent(instanceId);
        const tokens = new Set();
        for (const item of installed) {
            tokens.add(item.slug.toLowerCase());
            tokens.add(item.name.toLowerCase());
            tokens.add(item.fileName.toLowerCase().replace(/\.jar(\.disabled)?$/i, ''));
        }
        const hasToken = (needle) => {
            const n = needle.toLowerCase();
            for (const tok of tokens) {
                if (tok === n || tok.includes(n))
                    return true;
            }
            return false;
        };
        const matchedRules = SYNERGY_RULES.filter((rule) => {
            if (rule.loaders && !rule.loaders.includes(inst.loader))
                return false;
            if (rule.whenPresentAny && !rule.whenPresentAny.some(hasToken))
                return false;
            if (rule.whenMissingAny && rule.whenMissingAny.some(hasToken))
                return false;
            if (rule.key === 'syn-emi' && installed.filter((i) => i.type === 'mod').length === 0)
                return false;
            return true;
        }).slice(0, 8);
        const results = await Promise.all(matchedRules.map(async (rule) => {
            try {
                const res = await fetch(`https://api.modrinth.com/v2/project/${encodeURIComponent(rule.slug)}`, {
                    headers: { 'User-Agent': downloader_1.USER_AGENT },
                });
                if (!res.ok)
                    return null;
                const p = (await res.json());
                return {
                    key: rule.key,
                    title: p.title || rule.title,
                    description: rule.description,
                    reason: rule.reason,
                    source: 'modrinth',
                    projectId: p.id,
                    slug: p.slug,
                    iconUrl: p.icon_url,
                    categories: p.categories || [],
                    type: rule.type,
                };
            }
            catch {
                return null;
            }
        }));
        return results.filter((r) => r !== null);
    }
}
exports.RecommendationEngine = RecommendationEngine;
