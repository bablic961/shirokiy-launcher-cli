"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.detectLlmProvider = detectLlmProvider;
exports.askAdvisor = askAdvisor;
exports.buildAiModpack = buildAiModpack;
const hardwareOptimizer_1 = require("./hardwareOptimizer");
const POLLINATIONS_ENDPOINT = 'https://text.pollinations.ai/openai';
async function fetchWithTimeout(url, init, timeoutMs) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
        return await fetch(url, { ...init, signal: controller.signal });
    }
    finally {
        clearTimeout(timer);
    }
}
async function detectLlmProvider(store) {
    const p = await resolveProvider(store);
    return {
        provider: p.provider,
        label: p.label,
        model: p.model,
        free: p.free,
        online: p.online,
    };
}
async function resolveProvider(store) {
    const settings = store.getSettings();
    const customBase = (settings.llmBaseUrl || '').trim().replace(/\/+$/, '');
    if (customBase) {
        const endpoint = customBase.endsWith('/chat/completions')
            ? customBase
            : customBase.endsWith('/v1')
                ? `${customBase}/chat/completions`
                : `${customBase}/v1/chat/completions`;
        return {
            provider: 'custom',
            label: `Свой OpenAI-совместимый API`,
            model: (settings.llmModel || 'gpt-4o-mini').trim(),
            free: false,
            online: true,
            endpoint,
            apiKey: (settings.llmApiKey || '').trim() || undefined,
        };
    }
    // Probe local Ollama (fast 900ms timeout)
    try {
        const res = await fetchWithTimeout('http://127.0.0.1:11434/api/tags', { method: 'GET' }, 900);
        if (res.ok) {
            const data = (await res.json());
            const firstModel = data.models?.[0]?.name;
            if (firstModel) {
                return {
                    provider: 'ollama',
                    label: `Локальный Ollama (${firstModel})`,
                    model: firstModel,
                    free: true,
                    online: true,
                    endpoint: 'http://127.0.0.1:11434/v1/chat/completions',
                };
            }
        }
    }
    catch {
        // Ollama not running
    }
    // Probe local LM Studio (fast 900ms timeout)
    try {
        const res = await fetchWithTimeout('http://127.0.0.1:1234/v1/models', { method: 'GET' }, 900);
        if (res.ok) {
            const data = (await res.json());
            const firstModel = data.data?.[0]?.id;
            if (firstModel) {
                return {
                    provider: 'lmstudio',
                    label: `Локальный LM Studio (${firstModel})`,
                    model: firstModel,
                    free: true,
                    online: true,
                    endpoint: 'http://127.0.0.1:1234/v1/chat/completions',
                };
            }
        }
    }
    catch {
        // LM Studio not running
    }
    // Built-in free zero-key endpoint (Pollinations OpenAI-compatible API)
    return {
        provider: 'pollinations',
        label: 'Встроенный бесплатный AI (Pollinations · без ключа)',
        model: 'openai',
        free: true,
        online: true,
        endpoint: POLLINATIONS_ENDPOINT,
    };
}
function extractJsonObject(raw) {
    const cleaned = raw.replace(/```(?:json)?/gi, '').replace(/```/g, '').trim();
    const start = cleaned.indexOf('{');
    const end = cleaned.lastIndexOf('}');
    if (start !== -1 && end > start) {
        try {
            const obj = JSON.parse(cleaned.slice(start, end + 1));
            const answer = typeof obj.answer === 'string' && obj.answer.trim()
                ? obj.answer.trim()
                : 'Вот подборка совместимых модов и шейдеров под твой компьютер.';
            const rawMods = Array.isArray(obj.modQueries) ? obj.modQueries : [];
            const modQueries = rawMods
                .map((m) => {
                if (typeof m === 'string')
                    return { query: m.trim(), reason: 'Рекомендация AI' };
                if (m && typeof m === 'object') {
                    const rec = m;
                    const q = String(rec.query || rec.slug || rec.name || '').trim();
                    const r = String(rec.reason || 'Подойдёт к сборке').trim();
                    return q ? { query: q, reason: r } : null;
                }
                return null;
            })
                .filter((x) => Boolean(x))
                .slice(0, 10);
            const shaderSlugs = (Array.isArray(obj.shaderSlugs) ? obj.shaderSlugs : [])
                .map((s) => String(s).trim().toLowerCase())
                .filter(Boolean)
                .slice(0, 4);
            const graphicsTips = (Array.isArray(obj.graphicsTips) ? obj.graphicsTips : [])
                .map((t) => String(t).trim())
                .filter(Boolean)
                .slice(0, 5);
            return { answer, modQueries, shaderSlugs, graphicsTips };
        }
        catch {
            // Fall through to partial extraction below
        }
    }
    return null;
}
function sanitizePlainLlmText(raw) {
    const stripped = raw.replace(/```[\s\S]*?```/g, '').trim();
    const ansMatch = stripped.match(/"answer"\s*:\s*"([^"\\]*(?:\\.[^"\\]*)*)/);
    if (ansMatch?.[1]) {
        try {
            return JSON.parse(`"${ansMatch[1]}"`).trim();
        }
        catch {
            return ansMatch[1].replace(/\\n/g, ' ').trim();
        }
    }
    if (stripped.startsWith('{') || stripped.includes('"modQueries"'))
        return null;
    return stripped.slice(0, 420) || null;
}
function buildOfflineFallbackPlan(prompt, hw, loader) {
    const low = prompt.toLowerCase();
    const mods = [];
    const isForge = loader === 'forge';
    const pushUnique = (query, reason) => {
        if (!mods.some((m) => m.query === query))
            mods.push({ query, reason });
    };
    if (/fps|оптим|лаг|производ|плавн|скорост|слаб|perf/.test(low) || mods.length === 0) {
        if (isForge) {
            pushUnique('embeddium', 'Мощный рендер-движок (аналог Sodium для Forge)');
            pushUnique('ferrite-core', 'Снижает потребление ОЗУ на 30–40%');
            pushUnique('modernfix', 'Ускоряет запуск и убирает микрофризы');
        }
        else {
            pushUnique('sodium', 'Главный мод на ускорение рендера и +100–300% FPS');
            pushUnique('lithium', 'Оптимизирует физику и серверный тик без изменений геймплея');
            pushUnique('ferrite-core', 'Существенно экономит оперативную память');
            pushUnique('immediatelyfast', 'Ускоряет отрисовку интерфейса, мобов и текста');
        }
    }
    if (/create|индустр|механ|техн|завод|tech/.test(low)) {
        pushUnique('create', 'Культовый мод на механизмы, поезда и автоматизацию');
        pushUnique('jei', 'Просмотр всех рецептов крафта и механизмов');
        pushUnique('jade', 'Показывает информацию о блоке и механизме при наведении');
        pushUnique('appleskin', 'Удобный индикатор насыщения и еды');
    }
    if (/маги|волшеб|заклин|magic/.test(low)) {
        pushUnique('ars-nouveau', 'Гибкая система собственных заклинаний и фамильяров');
        pushUnique('irons-spells-n-spellbooks', 'Динамичная боевая магия и книги заклинаний');
        pushUnique('jei', 'Удобный просмотр рецептов и ритуалов');
    }
    if (/хоррор|страш|ужас|horror|dark/.test(low)) {
        pushUnique('sound-physics-remastered', 'Реалистичное эхо и пугающая акустика в пещерах');
        pushUnique('ambient-sounds', 'Атмосферные фоновые звуки леса, ветра и шахт');
        pushUnique('from-the-fog', 'Мистическое напряжение в стиле классических легенд');
    }
    if (/rpg|рпг|данж|босс|меч|приключ|dungeon/.test(low)) {
        pushUnique('yungs-better-dungeons', 'Полностью переработанные атмосферные подземелья');
        pushUnique('waystones', 'Путевые камни для телепортации между базами');
        pushUnique('xaeros-minimap', 'Чёткая миникарта и метки интересных мест');
    }
    if (/ванил|vanilla|уют|атмосфер|декор|стро/.test(low)) {
        pushUnique('sound-physics-remastered', 'Живая акустика в домах и пещерах');
        pushUnique('entityculling', 'Не рисует скрытых мобов за стенами — больше FPS');
        pushUnique('xaeros-minimap', 'Минималистичная миникарта');
        pushUnique('appleskin', 'Показывает восстановление сытости от еды');
    }
    if (/шейдер|красив|график|shader/.test(low)) {
        pushUnique(isForge ? 'oculus' : 'iris', 'Встроенный загрузчик шейдеров с высокой скоростью');
        pushUnique('entityculling', 'Повышает FPS вместе с шейдерами');
    }
    return {
        answer: `Подобрал проверенные моды и шейдеры под ${hw.gpu.name} (${hw.tierLabel}, ${hw.displayWidth}×${hw.displayHeight}@${hw.displayRefreshHz}Гц). Все карточки ниже проверены через живой каталог Modrinth.`,
        modQueries: mods.slice(0, 8),
        shaderSlugs: hw.recommendedShaderSlugs.slice(0, 3),
        graphicsTips: [
            `Для ${hw.gpu.name} оптимально: ${hw.recommendedGraphicsSummary.renderDistance} чанков и ${hw.recommendedGraphicsSummary.maxFps} FPS.`,
            isForge
                ? 'Используйте связку Embeddium + Oculus для плавных шейдеров.'
                : 'Используйте связку Sodium + Iris + Lithium для лучшего FPS с шейдерами.',
        ],
    };
}
async function callLlmChat(provider, systemPrompt, userPrompt) {
    const headers = { 'Content-Type': 'application/json' };
    if (provider.apiKey)
        headers.Authorization = `Bearer ${provider.apiKey}`;
    const body = JSON.stringify({
        model: provider.model,
        temperature: 0.4,
        messages: [
            { role: 'system', content: systemPrompt },
            { role: 'user', content: userPrompt },
        ],
    });
    const res = await fetchWithTimeout(provider.endpoint, { method: 'POST', headers, body }, 22000);
    if (!res.ok) {
        throw new Error(`LLM HTTP ${res.status}`);
    }
    const data = (await res.json());
    const text = data.choices?.[0]?.message?.content;
    if (!text || !text.trim())
        throw new Error('Пустой ответ LLM');
    return text;
}
async function askAdvisor(store, mcCore, catalog, req) {
    const hw = await (0, hardwareOptimizer_1.detectHardwareProfile)();
    const instances = mcCore.getInstances();
    const targetInst = (req.instanceId ? mcCore.getInstance(req.instanceId) : null) ||
        instances.find((i) => i.loader !== 'rust' && i.loader !== 'bedrock') ||
        instances[0] ||
        null;
    const isJava = Boolean(targetInst && targetInst.loader !== 'rust' && targetInst.loader !== 'bedrock');
    const installedMods = targetInst
        ? mcCore
            .getInstalledContent(targetInst.id)
            .filter((m) => m.type === 'mod')
            .slice(0, 35)
        : [];
    const installedSlugs = new Set(installedMods.map((m) => m.slug.toLowerCase()));
    const installedIds = new Set(installedMods.map((m) => m.projectId));
    const provider = await resolveProvider(store);
    const mode = req.mode || 'mods';
    const systemPrompt = [
        'Ты — встроенный AI-советник Shirokiy Launcher по Minecraft (отвечай ТОЛЬКО валидным JSON без markdown-комментариев).',
        'Все текстовые поля пиши на естественном русском языке, кратко и по делу.',
        'Названия модов в modQueries.query пиши точно так, как они называются на Modrinth (на английском, например: "sodium", "lithium", "create", "ferrite-core", "jei", "iris", "embeddium", "sound-physics-remastered").',
        'В shaderSlugs используй только реальные Modrinth-слаги из списка: complementary-reimagined, complementary-unbound, bsl-shaders, photon-shader, bliss-shader, solas-shader, rethinking-voxels, makeup-ultra-fast-shaders, mellow, super-duper-vanilla.',
        'Строгий формат ответа:',
        '{"answer":"2-4 предложения на русском","modQueries":[{"query":"modrinth slug/name","reason":"короткая причина на русском"}],"shaderSlugs":["slug"],"graphicsTips":["короткий совет по FPS/настройкам"]}',
        mode === 'pack'
            ? 'Собери сбалансированный стартовый модпак из 7-9 совместимых модов, обязательно включив базовую оптимизацию (sodium/lithium/ferrite-core или embeddium/ferrite-core для Forge).'
            : mode === 'shaders'
                ? 'Сделай акцент на подборе шейдеров под конкретную видеокарту и разрешение пользователя, плюс 3-4 мода-помощника для FPS.'
                : 'Подбери 5-7 полезных и совместимых модов (не дублируй уже установленные).',
    ].join('\n');
    const userContext = [
        `Запрос пользователя: ${req.prompt.trim() || 'Посоветуй лучшие моды и шейдеры под мой ПК'}`,
        `Железо ПК: ${hw.summary} | Уровень: ${hw.tierLabel} (${hw.score}/100)`,
        targetInst
            ? `Целевая сборка: ${targetInst.name} (${targetInst.mcVersion}, загрузчик: ${targetInst.loader}, RAM: ${(targetInst.ramMb / 1024).toFixed(1)} ГБ)`
            : 'Целевая сборка не выбрана (по умолчанию рекомендуй для Fabric 1.21.1).',
        installedMods.length > 0
            ? `Уже установлены: ${installedMods.map((m) => m.name).join(', ')}`
            : 'Моды пока не установлены.',
    ].join('\n');
    let plan = null;
    let finalStatus = {
        provider: provider.provider,
        label: provider.label,
        model: provider.model,
        free: provider.free,
        online: provider.online,
    };
    try {
        const rawText = await callLlmChat(provider, systemPrompt, userContext);
        plan = extractJsonObject(rawText);
        if (!plan) {
            plan = buildOfflineFallbackPlan(req.prompt, hw, targetInst?.loader || 'fabric');
            const cleanTxt = sanitizePlainLlmText(rawText);
            if (cleanTxt)
                plan.answer = cleanTxt;
        }
    }
    catch (err) {
        const errMsg = err instanceof Error ? err.message : String(err);
        plan = buildOfflineFallbackPlan(req.prompt, hw, targetInst?.loader || 'fabric');
        finalStatus = {
            provider: 'offline',
            label: /402|429/.test(errMsg)
                ? 'Умный подбор Modrinth (лимит бесплатного AI: 1 запрос / 45с)'
                : 'Локальный умный подбор (AI временно недоступен)',
            model: 'modrinth-heuristic',
            free: true,
            online: false,
        };
    }
    // Ground every mod suggestion against live Modrinth API v2
    const resolvedMods = [];
    const seenProjectIds = new Set();
    const filterMcVersion = isJava ? targetInst.mcVersion : undefined;
    const filterLoader = isJava && targetInst.loader !== 'vanilla' ? targetInst.loader : undefined;
    await Promise.all(plan.modQueries.slice(0, 9).map(async (q) => {
        try {
            const res = await catalog.searchModrinth({
                query: q.query,
                source: 'modrinth',
                type: 'mod',
                mcVersion: filterMcVersion,
                loader: filterLoader,
                sort: 'relevance',
                limit: 3,
            });
            const best = res.items[0];
            if (!best || seenProjectIds.has(best.projectId))
                return;
            seenProjectIds.add(best.projectId);
            resolvedMods.push({
                item: best,
                reason: q.reason,
                alreadyInstalled: installedIds.has(best.projectId) || installedSlugs.has(best.slug.toLowerCase()),
            });
        }
        catch {
            // Ignore single lookup failure
        }
    }));
    const shaderPayload = await (0, hardwareOptimizer_1.recommendShadersForHardware)(mcCore, hw, targetInst?.id, plan.shaderSlugs);
    return {
        provider: finalStatus,
        answer: plan.answer,
        mods: resolvedMods,
        shaders: shaderPayload.shaders,
        graphicsTips: plan.graphicsTips,
        hardwareSummary: hw.summary,
    };
}
async function buildAiModpack(store, mcCore, catalog, javaManager, req) {
    if (!req.name.trim())
        throw new Error('Укажите название новой сборки.');
    if (!['fabric', 'neoforge', 'forge', 'quilt', 'vanilla'].includes(req.loader)) {
        throw new Error('AI-генератор модпаков поддерживает Java-загрузчики (Fabric, NeoForge, Forge, Quilt).');
    }
    const hw = await (0, hardwareOptimizer_1.detectHardwareProfile)();
    const tempAdvice = await askAdvisor(store, mcCore, catalog, {
        prompt: `Собери цельную сборку Minecraft ${req.mcVersion} (${req.loader}) по описанию: ${req.prompt}`,
        mode: 'pack',
    });
    const palette = ['#1bd96a', '#5b9cf6', '#e5a93b', '#c084fc', '#f472b6', '#2dd4bf'];
    const color = palette[Math.floor(Math.random() * palette.length)];
    const instance = mcCore.createInstance({
        name: req.name.trim(),
        mcVersion: req.mcVersion,
        loader: req.loader,
        ramMb: hw.recommendedRamMb,
        description: `AI-сборка: ${req.prompt.trim()}`,
        iconColor: color,
    });
    const installedMods = [];
    const warnings = [];
    for (const mod of tempAdvice.mods) {
        try {
            const res = await catalog.installCatalogItem(instance.id, mod.item);
            for (const item of res.installed)
                installedMods.push(item.name);
            warnings.push(...res.warnings);
        }
        catch (err) {
            warnings.push(`${mod.item.title}: ${err.message}`);
        }
    }
    let installedShader;
    let hardwareOptimized = false;
    if (req.autoTuneHardware || req.includeShader) {
        try {
            const opt = await (0, hardwareOptimizer_1.autoOptimizeInstanceForHardware)(mcCore, catalog, javaManager, instance.id, {
                applyGraphics: req.autoTuneHardware,
                applyJvm: req.autoTuneHardware,
                installShaderSlug: req.includeShader ? tempAdvice.shaders[0]?.slug || 'auto' : null,
                autoInstallShaderEngine: req.includeShader,
            });
            installedShader = opt.installedShaderTitle;
            hardwareOptimized = req.autoTuneHardware;
            warnings.push(...opt.warnings);
        }
        catch (err) {
            warnings.push(`Авто-оптимизация: ${err.message}`);
        }
    }
    const finalInstance = mcCore.getInstance(instance.id) || instance;
    return {
        instance: finalInstance,
        provider: tempAdvice.provider,
        summary: tempAdvice.answer,
        installedMods: Array.from(new Set(installedMods)),
        installedShader,
        warnings,
        hardwareOptimized,
    };
}
