import fs from 'node:fs';
import os from 'node:os';
import { LauncherStore } from '../main/store';
import { JavaManager } from '../main/javaManager';
import { AuthManager } from '../main/authManager';
import { SkinServer } from '../main/skinServer';
import { MinecraftCore } from '../main/minecraftCore';
import { CatalogService } from '../main/catalogService';
import { RecommendationEngine } from '../main/recommendationEngine';
import { CrashDoctor } from '../main/crashDoctor';
import { TimeMachine } from '../main/timeMachine';
import { CoopManager } from '../main/coopManager';
import { RustMigrator } from '../main/rustMigrator';
import { CloudSyncManager } from '../main/cloudSync';
import {
  autoOptimizeInstanceForHardware,
  detectHardwareProfile,
  recommendShadersForHardware,
} from '../main/hardwareOptimizer';
import { askAdvisor, buildAiModpack, detectLlmProvider } from '../main/aiAdvisor';
import { runFloppy3DDeck } from './floppy3d';
import { runTelemetryHud } from './features/telemetry';
import { buildJvmProfiles, inspectHostHardware } from './features/jvmTuner';
import { diffInstances, syncMissingModsAToB } from './features/dnaDiff';
import { pingMinecraftServer, readServersDat } from './features/serverRadar';
import { applyModUpdates, checkModUpdates } from './features/modUpdater';
import { inspectInstanceWorlds } from './features/worldInspector';
import { applyGraphicsPreset, GRAPHICS_PRESETS, listShaderPacks, setActiveIrisShader } from './features/presetEngine';
import { exportPackRecipe, importPackRecipe } from './features/packRecipe';
import { auditLauncherDisk, cleanSafeGarbage } from './features/diskDoctor';
import {
  CatalogSource,
  ContentCategory,
  InstanceConfig,
  JavaMajor,
  LoaderType,
} from '../shared/types';
import {
  c,
  clearScreen,
  confirmMenu,
  enterAltScreen,
  formatBytes,
  leaveAltScreen,
  MenuOption,
  pauseScreen,
  promptText,
  renderHeader,
  selectMenu,
} from './ui';

export interface TuiServices {
  store: LauncherStore;
  javaManager: JavaManager;
  authManager: AuthManager;
  skinServer: SkinServer;
  mcCore: MinecraftCore;
  catalog: CatalogService;
  recs: RecommendationEngine;
  doctor: CrashDoctor;
  timeMachine: TimeMachine;
  coop: CoopManager;
  cloudSync: CloudSyncManager;
  rustMigrator: RustMigrator;
  onEnterRepl: () => Promise<void>;
  setSuppressGameLogs?: (suppress: boolean) => void;
}

function loaderBadge(inst: InstanceConfig): string {
  if (inst.loader === 'rust') {
    const ready = inst.nativeExecutablePath && fs.existsSync(inst.nativeExecutablePath);
    return ready ? `${c.yellow}RUST${c.reset} · ${c.green}готов${c.reset}` : `${c.yellow}RUST${c.reset} · автозагрузка`;
  }
  if (inst.loader === 'bedrock') return `${c.blue}BEDROCK${c.reset} · лицензия`;
  return `${c.green}${inst.loader.toUpperCase()}${c.reset} ${inst.mcVersion} · ${(inst.ramMb / 1024).toFixed(1)}ГБ`;
}

function fmtDownloads(n: number): string {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
  if (n >= 1_000) return `${Math.round(n / 1_000)}K`;
  return String(n);
}

export async function runTui(s: TuiServices): Promise<void> {
  enterAltScreen();
  try {
    await runTuiInner(s);
  } finally {
    leaveAltScreen();
  }
}

async function runTuiInner(s: TuiServices): Promise<void> {
  const launchWithFeedback = async (instanceId: string, quickPlayServer?: string) => {
    const inst = s.mcCore.getInstance(instanceId);
    if (!inst) return;
    clearScreen();
    renderHeader(`Запуск: ${inst.name}`, [`${inst.mcVersion} · ${inst.loader.toUpperCase()}`]);
    console.log('');
    s.setSuppressGameLogs?.(false);
    try {
      const res = await s.mcCore.launchInstance(instanceId, quickPlayServer ? { quickPlayServer } : undefined);
      console.log(
        `\n  ${c.green}✓${c.reset} Процесс запущен${res.pid ? ` (PID ${res.pid})` : ''}. Логи ниже — нажмите ${c.white}Enter${c.reset} в любой момент, чтобы вернуться в меню (игра продолжит работать).\n`
      );
    } catch (err) {
      console.log(`\n  ${c.red}✗ Ошибка запуска:${c.reset} ${(err as Error).message}`);
    }
    await pauseScreen('Нажмите Enter, чтобы вернуться в меню...');
    s.setSuppressGameLogs?.(true);
  };

  // ================= Screen: Home & Personalized Recommendations =================
  const openRecommendations = async () => {
    while (true) {
      clearScreen();
      renderHeader('Рекомендации «Для вас»', ['Анализ ваших сборок, модов и истории запусков...']);
      let payload;
      try {
        payload = await s.recs.getRecommendations();
      } catch (err) {
        console.log(`\n  ${c.red}✗${c.reset} ${(err as Error).message}`);
        await pauseScreen();
        return;
      }

      const tagsLine = payload.profile.topTags.map((t) => `${c.green}#${t.label}${c.reset}`).join('  ');
      const instances = s.mcCore.getInstances();
      const items: MenuOption<{ kind: 'mod' | 'pack' | 'back'; idx: number }>[] = [];

      if (payload.forYou.length > 0) {
        items.push({ label: 'Моды для вас', value: { kind: 'back', idx: -1 }, separator: true });
        payload.forYou.forEach((m, i) => {
          items.push({
            label: m.title,
            badge: `${fmtDownloads(m.downloads)} dl`,
            description: `${m.reason || m.description.slice(0, 72)}`,
            value: { kind: 'mod', idx: i },
          });
        });
      }

      if (payload.trendingPacks.length > 0) {
        items.push({ label: 'Популярные модпаки (Modrinth & CurseForge)', value: { kind: 'back', idx: -1 }, separator: true });
        payload.trendingPacks.forEach((p, i) => {
          items.push({
            label: p.title,
            badge: `${p.source} · ${fmtDownloads(p.downloads)}`,
            description: p.description.slice(0, 80),
            value: { kind: 'pack', idx: i },
          });
        });
      }

      items.push({ label: 'Назад', value: { kind: 'back', idx: -1 } });

      const choice = await selectMenu({
        title: 'Главная и рекомендации',
        subtitle: [
          `Сборок: ${payload.profile.totalInstances} · Модов: ${payload.profile.totalMods} · Запусков: ${payload.profile.totalLaunches}`,
          `Предпочтения: ${payload.profile.preferredMcVersion} / ${payload.profile.preferredLoader.toUpperCase()}`,
        ],
        footerLines: [`Теги профиля: ${tagsLine}`],
        items,
      });

      if (!choice || choice.kind === 'back') return;

      if (choice.kind === 'mod') {
        const mod = payload.forYou[choice.idx];
        const target = instances.length > 0
          ? await selectMenu<InstanceConfig>({
              title: `Установить «${mod.title}» в сборку`,
              items: instances.filter((i) => i.loader !== 'rust' && i.loader !== 'bedrock').map((i) => ({
                label: i.name,
                badge: loaderBadge(i),
                value: i,
              })),
            })
          : null;
        if (!target) continue;
        clearScreen();
        renderHeader(`Установка ${mod.title}`, [`Целевая сборка: ${target.name} (зависимости ставятся автоматически)`]);
        console.log('');
        try {
          const res = await s.catalog.installCatalogItem(target.id, mod);
          const deps = res.dependencyNames.length > 0 ? `\n  Зависимости: ${res.dependencyNames.join(', ')}` : '';
          console.log(`\n  ${c.green}✓ Установлено!${c.reset}${deps}`);
        } catch (err) {
          console.log(`\n  ${c.red}✗ ${(err as Error).message}${c.reset}`);
        }
        await pauseScreen();
      } else if (choice.kind === 'pack') {
        const pack = payload.trendingPacks[choice.idx];
        if (!(await confirmMenu(`Импортировать модпак «${pack.title}»?`, `Источник: ${pack.source}`))) continue;
        clearScreen();
        renderHeader(`Импорт модпака: ${pack.title}`);
        console.log('');
        try {
          const inst = await s.catalog.installModpackAsInstance(pack);
          console.log(`\n  ${c.green}✓ Сборка «${inst.name}» создана!${c.reset}`);
        } catch (err) {
          console.log(`\n  ${c.red}✗ ${(err as Error).message}${c.reset}`);
        }
        await pauseScreen();
      }
    }
  };

  // ================= Screen: Create Instance Wizard =================
  const openCreateInstanceWizard = async (): Promise<InstanceConfig | null> => {
    const loader = await selectMenu<LoaderType>({
      title: 'Новая сборка — выбор движка',
      items: [
        { label: 'Fabric', badge: 'Рекомендуется', description: 'Лёгкий и быстрый загрузчик модов', value: 'fabric' },
        { label: 'NeoForge', description: 'Современный стандарт для крупных сборок (1.20.4+)', value: 'neoforge' },
        { label: 'Forge', description: 'Классические моды (1.12.2 – 1.20.1+)', value: 'forge' },
        { label: 'Quilt', description: 'Совместимый форк Fabric', value: 'quilt' },
        { label: 'Vanilla', description: 'Чистый Minecraft без модов', value: 'vanilla' },
        { label: 'Rust клиент (Horizon / Pomme)', badge: 'Автозагрузка', description: 'Нативный клиент без JVM', value: 'rust' },
        { label: 'Minecraft Bedrock Edition', badge: 'Только лицензия', description: 'Запуск официального UWP-клиента Windows', value: 'bedrock' },
      ],
    });
    if (!loader) return null;

    if (loader === 'rust') {
      clearScreen();
      renderHeader('Rust-клиент', ['Поиск последних Windows x64 релизов...']);
      const releases = await s.mcCore.fetchRustClientReleases();
      const rustChoice = await selectMenu<string>({
        title: 'Выберите Rust-клиент',
        items: [
          ...releases.map((r) => ({
            label: `${r.name} (${r.tag})`,
            badge: 'Автозагрузка',
            description: r.description,
            value: r.id,
          })),
          { label: 'Указать локальный .exe файл', value: 'custom' },
        ],
      });
      if (!rustChoice) return null;

      if (rustChoice === 'custom') {
        const exePath = await promptText('Путь к .exe файлу Rust-клиента');
        if (!exePath) return null;
        const name = (await promptText('Название сборки', 'Rust Client')) || 'Rust Client';
        return s.mcCore.createInstance({
          name,
          mcVersion: 'Rust',
          loader: 'rust',
          rustClientId: 'custom',
          nativeExecutablePath: exePath,
        });
      }

      const rel = releases.find((r) => r.id === rustChoice)!;
      const name = (await promptText('Название сборки', rel.name)) || rel.name;
      const created = s.mcCore.createInstance({
        name,
        mcVersion: `Rust ${rel.tag}`,
        loader: 'rust',
        loaderVersion: rel.tag,
        rustClientId: rel.id,
        rustRepo: rel.repo,
      });
      clearScreen();
      renderHeader(`Скачивание ${rel.name} ${rel.tag}`);
      console.log('');
      try {
        await s.mcCore.installRustClient(created.id);
        console.log(`\n  ${c.green}✓ Rust-клиент установлен и готов к запуску!${c.reset}`);
      } catch (err) {
        console.log(`\n  ${c.red}✗ ${(err as Error).message}${c.reset}`);
      }
      await pauseScreen();
      return s.mcCore.getInstance(created.id) || created;
    }

    if (loader === 'bedrock') {
      const name = (await promptText('Название сборки', 'Minecraft Bedrock')) || 'Minecraft Bedrock';
      return s.mcCore.createInstance({ name, mcVersion: 'Bedrock', loader: 'bedrock' });
    }

    clearScreen();
    renderHeader('Новая сборка', ['Загрузка списка версий Mojang...']);
    const versions = await s.mcCore.getMcVersions(false);
    const mcVersion = await selectMenu<string>({
      title: 'Выберите версию Minecraft',
      items: versions.slice(0, 35).map((v) => ({ label: v.id, badge: v.type, value: v.id })),
    });
    if (!mcVersion) return null;

    let loaderVersion = '';
    if (loader !== 'vanilla') {
      const lvs = await s.mcCore.getLoaderVersions(mcVersion, loader);
      if (lvs.length > 0) {
        const picked = await selectMenu<string>({
          title: `Версия ${loader.toUpperCase()} для ${mcVersion}`,
          items: lvs.slice(0, 20).map((v, i) => ({
            label: v,
            badge: i === 0 ? 'Рекомендуется' : undefined,
            value: v,
          })),
        });
        if (!picked) return null;
        loaderVersion = picked;
      }
    }

    const name = (await promptText('Название сборки', `${loader.toUpperCase()} ${mcVersion}`)) || `${loader.toUpperCase()} ${mcVersion}`;
    const ramStr = await promptText('Память RAM (МБ)', String(s.store.getSettings().defaultRamMb));
    const ramMb = Math.max(1024, parseInt(ramStr || '', 10) || s.store.getSettings().defaultRamMb);
    return s.mcCore.createInstance({ name, mcVersion, loader, loaderVersion, ramMb });
  };

  // ================= Screen: Instance Detail =================
  const openInstanceScreen = async (instanceId: string) => {
    while (true) {
      const inst = s.mcCore.getInstance(instanceId);
      if (!inst) return;
      const isJava = inst.loader !== 'rust' && inst.loader !== 'bedrock';
      const installed = isJava ? s.mcCore.getInstalledContent(inst.id) : [];
      const snaps = isJava ? s.timeMachine.listSnapshots(inst.id) : [];
      const bisect = isJava ? s.doctor.getBisectSession(inst.id) : null;

      const items: MenuOption<string>[] = [
        { label: '▶ Запустить игру', value: 'play', description: 'Скачает недостающие файлы/Java и запустит' },
      ];

      if (isJava) {
        items.push(
          { label: `Установленные моды и контент (${installed.length})`, value: 'mods' },
          { label: 'Добавить моды (Каталог)', value: 'catalog' },
          { label: 'Проверить и докачать зависимости', value: 'deps' },
          { label: 'Умные дополнения (Synergy)', value: 'synergy' },
          { label: 'Инструменты Shirokiy', value: 'sep', separator: true },
          { label: 'Auto-Heal: проверка здоровья и крашей', value: 'heal', description: '0 МБ ОЗУ в игре · байткод/Mixin форензик' },
          {
            label: bisect && bisect.status === 'active'
              ? `Auto-Bisect (ИДЁТ: шаг ${bisect.step}/${bisect.estimatedTotalSteps})`
              : 'Auto-Bisect: бинарный поиск конфликта',
            value: 'bisect',
          },
          { label: `Time Machine: снимки и откат (${snaps.length})`, value: 'tm' },
          { label: 'Перенести в Rust (Horizon / Pomme)', value: 'migrate', description: 'Копия миров/ресурсов + аудит совместимости модов' }
        );
      } else if (inst.loader === 'rust' && inst.rustClientId !== 'custom') {
        items.push({ label: 'Скачать / Обновить Rust-клиент', value: 'rust_dl' });
      }

      items.push(
        { label: 'Управление', value: 'sep2', separator: true },
        { label: 'Параметры сборки (RAM, JVM, путь)', value: 'settings' },
        { label: `${c.red}Удалить сборку${c.reset}`, value: 'delete' },
        { label: 'Назад', value: 'back' }
      );

      const action = await selectMenu<string>({
        title: inst.name,
        subtitle: [`${loaderBadge(inst)} · Запусков: ${inst.playCount || 0}`, `Папка: ${inst.dir}`],
        items,
      });

      if (!action || action === 'back') return;

      if (action === 'play') {
        await launchWithFeedback(inst.id);
      } else if (action === 'catalog') {
        await openCatalog(inst.id);
      } else if (action === 'rust_dl') {
        clearScreen();
        renderHeader(`Обновление ${inst.name}`);
        console.log('');
        try {
          await s.mcCore.installRustClient(inst.id);
          console.log(`\n  ${c.green}✓ Готово!${c.reset}`);
        } catch (err) {
          console.log(`\n  ${c.red}✗ ${(err as Error).message}${c.reset}`);
        }
        await pauseScreen();
      } else if (action === 'mods') {
        while (true) {
          const list = s.mcCore.getInstalledContent(inst.id);
          if (list.length === 0) {
            clearScreen();
            renderHeader('Установленные моды');
            console.log(`\n  ${c.dim}В сборке пока нет контента.${c.reset}`);
            await pauseScreen();
            break;
          }
          const picked = await selectMenu<string>({
            title: `Контент: ${inst.name} (${list.length})`,
            items: list.map((m) => ({
              label: m.name,
              badge: m.enabled ? `${c.green}ВКЛ${c.reset}` : `${c.gray}ВЫКЛ${c.reset}`,
              description: `${m.type} · ${m.source} · ${m.versionNumber}`,
              value: m.id,
            })),
          });
          if (!picked) break;
          const item = list.find((x) => x.id === picked)!;
          const op = await selectMenu<string>({
            title: item.name,
            subtitle: [item.fileName],
            items: [
              { label: item.enabled ? 'Выключить мод' : 'Включить мод', value: 'toggle' },
              { label: `${c.red}Удалить файл${c.reset}`, value: 'del' },
              { label: 'Назад', value: 'back' },
            ],
          });
          if (op === 'toggle') s.mcCore.toggleInstalledContent(inst.id, item.id, !item.enabled);
          if (op === 'del') s.mcCore.removeInstalledContent(inst.id, item.id);
        }
      } else if (action === 'deps') {
        clearScreen();
        renderHeader(`Проверка зависимостей: ${inst.name}`);
        console.log('');
        try {
          const res = await s.catalog.resolveMissingDependencies(inst.id);
          console.log(
            res.dependenciesInstalled > 0
              ? `  ${c.green}✓ Докачаны зависимости (${res.dependenciesInstalled}): ${res.dependencyNames.join(', ')}${c.reset}`
              : `  ${c.green}✓ Все обязательные зависимости уже установлены.${c.reset}`
          );
        } catch (err) {
          console.log(`  ${c.red}✗ ${(err as Error).message}${c.reset}`);
        }
        await pauseScreen();
      } else if (action === 'synergy') {
        clearScreen();
        renderHeader(`Умные дополнения: ${inst.name}`, ['Анализ совместимых модов...']);
        const syn = await s.recs.getInstanceSynergy(inst.id);
        if (syn.length === 0) {
          console.log(`\n  ${c.green}✓ Все основные оптимизации и дополнения уже стоят!${c.reset}`);
          await pauseScreen();
          continue;
        }
        const picked = await selectMenu({
          title: `Synergy: ${inst.name}`,
          items: syn.map((x) => ({
            label: x.title,
            description: x.reason,
            value: x,
          })),
        });
        if (!picked) continue;
        clearScreen();
        renderHeader(`Установка ${picked.title}`);
        console.log('');
        try {
          const res = await s.catalog.installModrinthItem(inst.id, picked.projectId, picked.type, {
            title: picked.title,
            slug: picked.slug,
            iconUrl: picked.iconUrl,
            categories: picked.categories,
          });
          const dep = res.dependencyNames.length > 0 ? ` (+ ${res.dependencyNames.join(', ')})` : '';
          console.log(`\n  ${c.green}✓ Установлено!${c.reset}${dep}`);
        } catch (err) {
          console.log(`\n  ${c.red}✗ ${(err as Error).message}${c.reset}`);
        }
        await pauseScreen();
      } else if (action === 'heal') {
        clearScreen();
        renderHeader(`Shirokiy Auto-Heal: ${inst.name}`, ['Сканирование JAR, Mixin и краш-репортов...']);
        const [rep, diag] = await Promise.all([
          s.doctor.runHealthCheck(inst.id),
          s.doctor.diagnoseCrash(inst.id),
        ]);
        const itemsMenu: MenuOption<string>[] = [];
        rep.issues.forEach((it, idx) => {
          itemsMenu.push({
            label: `${it.severity === 'error' ? `${c.red}[ERR]${c.reset}` : `${c.yellow}[WARN]${c.reset}`} ${it.title}`,
            description: it.action ? `Fix: ${it.action.label}` : it.detail,
            value: `issue:${idx}`,
          });
        });
        if (diag.actions.length > 0) {
          itemsMenu.push({ label: `Последний краш: ${diag.summary}`, value: 'sep', separator: true });
          diag.actions.forEach((a, idx) => {
            itemsMenu.push({
              label: `Исправить: ${a.label}`,
              description: a.description,
              value: `diag:${idx}`,
            });
          });
        }
        itemsMenu.push({ label: 'Назад', value: 'back' });

        const picked = await selectMenu<string>({
          title: `Auto-Heal: ${inst.name}`,
          subtitle: [
            `Проверено модов: ${rep.scannedMods} · Проблем: ${rep.issues.length}`,
            `Краш-доктор: ${diag.summary}`,
          ],
          items: itemsMenu,
        });
        if (!picked || picked === 'back') continue;
        const targetAction = picked.startsWith('issue:')
          ? rep.issues[parseInt(picked.slice(6), 10)]?.action
          : diag.actions[parseInt(picked.slice(5), 10)];
        if (targetAction) {
          if (targetAction.type === 'start_bisect') {
            s.doctor.startBisect(inst.id);
          } else {
            clearScreen();
            renderHeader('Применение исправления', [targetAction.label]);
            console.log('');
            const r = await s.doctor.applyRepairAction(inst.id, targetAction);
            console.log(`  ${r.ok ? c.green + '✓' : c.red + '✗'}${c.reset} ${r.message}`);
            await pauseScreen();
          }
        }
      } else if (action === 'bisect') {
        while (true) {
          let cur = s.doctor.getBisectSession(inst.id);
          if (!cur || cur.status === 'cancelled') {
            const start = await confirmMenu('Запустить Auto-Bisect?', 'Делит моды пополам и находит точный конфликтный JAR за log₂(N) шагов.');
            if (!start) break;
            try {
              cur = s.doctor.startBisect(inst.id);
            } catch (err) {
              clearScreen();
              console.log(`\n  ${c.red}✗ ${(err as Error).message}${c.reset}`);
              await pauseScreen();
              break;
            }
          }
          if (cur.status === 'found') {
            const act = await selectMenu<string>({
              title: 'Auto-Bisect завершён!',
              subtitle: [cur.message],
              items: [
                { label: `Отключить «${cur.culprit}» и оставить остальные`, value: 'disable' },
                { label: 'Отменить и вернуть все моды', value: 'cancel' },
              ],
            });
            if (act === 'disable') {
              const r = s.doctor.finishBisectDisableCulprit(inst.id);
              clearScreen();
              console.log(`\n  ${c.green}✓ ${r.message}${c.reset}`);
              await pauseScreen();
            } else if (act === 'cancel') {
              s.doctor.cancelBisect(inst.id);
            }
            break;
          }
          const stepAct = await selectMenu<string>({
            title: `Auto-Bisect — шаг ${cur.step}/${cur.estimatedTotalSteps}`,
            subtitle: [
              `Включено: ${cur.activeHalf.length} · Отложено: ${cur.shelvedHalf.length}`,
              cur.message,
            ],
            items: [
              { label: '▶ Запустить тест', value: 'test' },
              { label: `${c.red}✗ Краш есть${c.reset}`, value: 'crash' },
              { label: `${c.green}✓ Запустилось чисто${c.reset}`, value: 'ok' },
              { label: 'Отменить и вернуть все моды', value: 'cancel' },
            ],
          });
          if (!stepAct) break;
          if (stepAct === 'test') await launchWithFeedback(inst.id);
          else if (stepAct === 'crash') s.doctor.stepBisect(inst.id, true);
          else if (stepAct === 'ok') s.doctor.stepBisect(inst.id, false);
          else if (stepAct === 'cancel') { s.doctor.cancelBisect(inst.id); break; }
        }
      } else if (action === 'tm') {
        while (true) {
          const list = s.timeMachine.listSnapshots(inst.id);
          const pick = await selectMenu<string>({
            title: `Time Machine: ${inst.name}`,
            items: [
              { label: '+ Создать снимок (конфиги + список модов)', value: 'new' },
              { label: '+ Создать полный снимок (+ миры saves/)', value: 'new_world' },
              { label: 'Сохранённые снимки', value: 'sep', separator: true },
              ...list.map((sn) => ({
                label: sn.label,
                badge: `${sn.enabledModCount}/${sn.modCount} мод. · ${formatBytes(sn.sizeBytes)}`,
                description: `${new Date(sn.createdAt).toLocaleString('ru-RU')}${sn.includesWorlds ? ' · с мирами' : ''}`,
                value: sn.id,
              })),
              { label: 'Назад', value: 'back' },
            ],
          });
          if (!pick || pick === 'back') break;
          if (pick === 'new' || pick === 'new_world') {
            const label = await promptText('Название снимка', `Снимок ${list.length + 1}`);
            if (label === null) continue;
            const created = s.timeMachine.createSnapshot(inst.id, label, pick === 'new_world');
            clearScreen();
            console.log(`\n  ${c.green}✓ Создан снимок «${created.label}» (${formatBytes(created.sizeBytes)})${c.reset}`);
            await pauseScreen();
          } else {
            const sn = list.find((x) => x.id === pick)!;
            const op = await selectMenu<string>({
              title: sn.label,
              items: [
                { label: 'Показать Diff изменений', value: 'diff' },
                { label: 'Откатить сборку к этому снимку', value: 'restore' },
                { label: `${c.red}Удалить снимок${c.reset}`, value: 'del' },
              ],
            });
            if (op === 'diff') {
              const d = s.timeMachine.diffSnapshot(inst.id, sn.id);
              clearScreen();
              renderHeader(`Diff: ${sn.label}`);
              console.log(`\n  Добавлено: ${d.addedMods.join(', ') || 'нет'}`);
              console.log(`  Удалено:   ${d.removedMods.join(', ') || 'нет'}`);
              console.log(`  Изменено:  ${d.toggledMods.map((t) => `${t.fileName} (${t.from ? 'вкл' : 'выкл'}→${t.to ? 'вкл' : 'выкл'})`).join(', ') || 'нет'}`);
              await pauseScreen();
            } else if (op === 'restore') {
              const r = s.timeMachine.restoreSnapshot(inst.id, sn.id, sn.includesWorlds);
              clearScreen();
              console.log(`\n  ${c.green}✓ ${r.message}${c.reset}`);
              await pauseScreen();
            } else if (op === 'del') {
              s.timeMachine.deleteSnapshot(inst.id, sn.id);
            }
          }
        }
      } else if (action === 'migrate') {
        const target = await selectMenu<'horizon' | 'pomme'>({
          title: `Перенос «${inst.name}» в Rust`,
          subtitle: ['Java-моды (.jar) не перекомпилируются в Rust; копируются миры, ресурспаки, шейдеры и проводится аудит.'],
          items: [
            { label: 'Horizon (Rust)', value: 'horizon' },
            { label: 'Pomme (Rust)', value: 'pomme' },
          ],
        });
        if (!target) continue;
        clearScreen();
        renderHeader(`Миграция → ${target}`);
        console.log('');
        const rep = await s.rustMigrator.migrateInstanceToRust(inst.id, target);
        console.log(`\n  ${c.green}✓ Создана сборка «${rep.instance.name}»${c.reset}`);
        console.log(`  Скопировано: миры=${rep.copiedWorlds}, ресурспаки=${rep.copiedResourcePacks}, шейдеры=${rep.copiedShaderPacks}`);
        console.log(`  Встроено в Rust: ${rep.summary.builtinCount} · Требуют JVM: ${rep.summary.incompatibleCount}`);
        await pauseScreen();
      } else if (action === 'settings') {
        const ramStr = await promptText('RAM (МБ)', String(inst.ramMb));
        const jvmStr = await promptText('JVM аргументы', inst.jvmArgs);
        if (ramStr !== null && jvmStr !== null) {
          s.mcCore.updateInstance(inst.id, {
            ramMb: Math.max(1024, parseInt(ramStr, 10) || inst.ramMb),
            jvmArgs: jvmStr,
          });
        }
      } else if (action === 'delete') {
        if (await confirmMenu(`Удалить сборку «${inst.name}»?`, 'Все файлы сборки будут удалены с диска.')) {
          s.mcCore.deleteInstance(inst.id);
          return;
        }
      }
    }
  };

  // ================= Screen: Instances =================
  const openInstances = async () => {
    while (true) {
      const list = s.mcCore.getInstances();
      const items: MenuOption<string>[] = [
        { label: '+ Создать новую сборку (Java / Rust / Bedrock)', value: 'create' },
        { label: '↓ Импорт (.mrpack / Prism .zip / CurseForge .zip)', value: 'import' },
        { label: `Ваши сборки (${list.length})`, value: 'sep', separator: true },
        ...list.map((inst) => ({
          label: inst.name,
          badge: loaderBadge(inst),
          value: `inst:${inst.id}`,
        })),
        { label: 'Назад', value: 'back' },
      ];

      const picked = await selectMenu<string>({
        title: 'Мои сборки',
        items,
      });
      if (!picked || picked === 'back') return;
      if (picked === 'create') {
        const created = await openCreateInstanceWizard();
        if (created) await openInstanceScreen(created.id);
      } else if (picked === 'import') {
        const fp = await promptText('Путь к файлу .mrpack или .zip');
        if (!fp) continue;
        clearScreen();
        renderHeader('Импорт сборки', [fp]);
        console.log('');
        try {
          const inst = await s.catalog.importModpackFile(fp.replace(/^["']|["']$/g, ''));
          console.log(`\n  ${c.green}✓ Импортирована сборка «${inst.name}»!${c.reset}`);
        } catch (err) {
          console.log(`\n  ${c.red}✗ ${(err as Error).message}${c.reset}`);
        }
        await pauseScreen();
      } else if (picked.startsWith('inst:')) {
        await openInstanceScreen(picked.slice(5));
      }
    }
  };

  // ================= Screen: Catalog =================
  const openCatalog = async (initialInstanceId?: string) => {
    const javaInsts = s.mcCore.getInstances().filter((i) => i.loader !== 'rust' && i.loader !== 'bedrock');
    let targetId = initialInstanceId || javaInsts[0]?.id || '';
    let category: ContentCategory = 'mod';
    let source: CatalogSource = 'modrinth';
    let strict = true;
    let query = '';

    while (true) {
      const target = javaInsts.find((i) => i.id === targetId);
      const act = await selectMenu<string>({
        title: 'Каталог (Modrinth & CurseForge)',
        subtitle: [
          `Сборка: ${target ? `${target.name} (${target.mcVersion} / ${target.loader})` : 'не выбрана'}`,
          `Категория: ${category} · Источник: ${source} · Под сборку: ${strict ? 'Да' : 'Нет'}`,
        ],
        items: [
          { label: `Поиск: ${query || '(популярное)'}`, value: 'search', description: 'Введите запрос и нажмите Enter для поиска' },
          { label: 'Сменить целевую сборку', value: 'target' },
          { label: `Категория: ${category}`, value: 'category' },
          { label: `Источник: ${source}`, value: 'source' },
          { label: `Фильтр под сборку: ${strict ? 'ВКЛ' : 'ВЫКЛ'}`, value: 'strict' },
          { label: 'Назад', value: 'back' },
        ],
      });
      if (!act || act === 'back') return;

      if (act === 'target') {
        const picked = await selectMenu<InstanceConfig>({
          title: 'Целевая сборка',
          items: javaInsts.map((i) => ({ label: i.name, badge: loaderBadge(i), value: i })),
        });
        if (picked) targetId = picked.id;
        continue;
      }
      if (act === 'category') {
        const picked = await selectMenu<ContentCategory>({
          title: 'Категория',
          items: [
            { label: 'Моды', value: 'mod' },
            { label: 'Сборки (модпаки)', value: 'modpack' },
            { label: 'Ресурспаки', value: 'resourcepack' },
            { label: 'Шейдеры', value: 'shader' },
            { label: 'Миры', value: 'world' },
          ],
        });
        if (picked) category = picked;
        continue;
      }
      if (act === 'source') {
        const picked = await selectMenu<CatalogSource>({
          title: 'Источник',
          items: [
            { label: 'Modrinth', value: 'modrinth' },
            { label: 'CurseForge', value: 'curseforge' },
            { label: 'Все источники', value: 'all' },
          ],
        });
        if (picked) source = picked;
        continue;
      }
      if (act === 'strict') {
        strict = !strict;
        continue;
      }
      if (act === 'search') {
        const q = await promptText('Поисковый запрос (пусто = популярное)', query);
        if (q === null) continue;
        query = q;
        clearScreen();
        renderHeader('Поиск в каталоге...', [query || 'Популярное']);
        const isJavaTarget = Boolean(target && target.loader !== 'rust' && target.loader !== 'bedrock');
        const res = await s.catalog.search({
          query,
          source,
          type: category,
          mcVersion: strict && isJavaTarget && category !== 'modpack' ? target?.mcVersion : undefined,
          loader: strict && isJavaTarget && (category === 'mod' || category === 'modpack') && target?.loader !== 'vanilla' ? target?.loader : undefined,
          sort: 'downloads',
          limit: 20,
        });
        if (res.items.length === 0) {
          console.log(`\n  ${c.yellow}Ничего не найдено.${c.reset}`);
          await pauseScreen();
          continue;
        }
        const chosen = await selectMenu({
          title: `Результаты (${res.items.length})`,
          subtitle: res.sourceWarnings.length > 0 ? res.sourceWarnings : undefined,
          items: res.items.map((it) => ({
            label: it.title,
            badge: `${it.source} · ${fmtDownloads(it.downloads)}`,
            description: it.description.slice(0, 80),
            value: it,
          })),
        });
        if (!chosen) continue;

        clearScreen();
        renderHeader(`Установка: ${chosen.title}`);
        console.log('');
        try {
          if (chosen.type === 'modpack') {
            const inst = await s.catalog.installModpackAsInstance(chosen);
            console.log(`\n  ${c.green}✓ Сборка «${inst.name}» создана!${c.reset}`);
          } else {
            if (!target) throw new Error('Сначала создайте Java-сборку.');
            const instRes = await s.catalog.installCatalogItem(target.id, chosen);
            const dep = instRes.dependencyNames.length > 0 ? `\n  Зависимости: ${instRes.dependencyNames.join(', ')}` : '';
            console.log(`\n  ${c.green}✓ Установлено в «${target.name}»!${c.reset}${dep}`);
          }
        } catch (err) {
          console.log(`\n  ${c.red}✗ ${(err as Error).message}${c.reset}`);
        }
        await pauseScreen();
      }
    }
  };

  // ================= Screen: Co-op / P2P =================
  const openCoop = async () => {
    while (true) {
      const st = s.coop.getStatus();
      const lan = s.coop.getLanWorlds();
      const act = await selectMenu<string>({
        title: 'Игра с друзьями (Co-op / P2P)',
        subtitle: [
          st.mode === 'idle'
            ? 'Статус: не активно'
            : `Статус: ${st.mode} · Код: ${st.inviteCode || '-'} · Пиров: ${st.peersConnected}`,
          lan.length > 0 ? `Обнаружено LAN-миров: ${lan.map((w) => `${w.motd} (:${w.port})`).join(', ')}` : 'LAN-миры: откройте мир в Minecraft (Esc → Открыть для сети)',
        ],
        items: [
          { label: 'Открыть мир для друзей (создать код)', value: 'host' },
          { label: 'Подключиться по коду SHIROKIY-XXXX', value: 'join' },
          ...(st.mode !== 'idle' ? [{ label: `${c.red}Остановить Co-op сессию${c.reset}`, value: 'stop' }] : []),
          { label: 'Назад', value: 'back' },
        ],
      });
      if (!act || act === 'back') return;
      const instances = s.mcCore.getInstances().filter((i) => i.loader !== 'bedrock');
      if (act === 'stop') {
        await s.coop.stop();
        continue;
      }
      if (instances.length === 0) {
        clearScreen();
        console.log(`\n  ${c.yellow}Сначала создайте сборку.${c.reset}`);
        await pauseScreen();
        continue;
      }
      const inst = await selectMenu<InstanceConfig>({
        title: 'Выберите сборку для Co-op',
        items: instances.map((i) => ({ label: i.name, badge: loaderBadge(i), value: i })),
      });
      if (!inst) continue;

      if (act === 'host') {
        const portDefault = lan[0] ? String(lan[0].port) : '25565';
        const portStr = await promptText('Порт локального мира Minecraft', portDefault);
        const roomName = (await promptText('Название комнаты', `Мир ${s.authManager.getActiveAccount().username}`)) || 'Мой мир';
        const lanOnly = await confirmMenu('Режим сети', 'Использовать только локальную сеть / Radmin / Tailscale?', 'Только LAN/VPN', 'Публичный P2P (bore.pub)');
        try {
          const res = await s.coop.hostRoom({
            instanceId: inst.id,
            mcLanPort: parseInt(portStr || '25565', 10) || 25565,
            roomName,
            preferLan: lanOnly,
          });
          clearScreen();
          renderHeader('Комната открыта!');
          console.log(`\n  Код приглашения: ${c.bold}${c.green}${res.inviteCode}${c.reset}`);
          console.log(`  ${c.dim}${res.message}${c.reset}`);
        } catch (err) {
          clearScreen();
          console.log(`\n  ${c.red}✗ ${(err as Error).message}${c.reset}`);
        }
        await pauseScreen();
      } else if (act === 'join') {
        const code = await promptText('Код приглашения (SHIROKIY-XXXX)');
        if (!code) continue;
        try {
          const res = await s.coop.joinRoom({ inviteCode: code, instanceId: inst.id });
          clearScreen();
          renderHeader('Подключено к комнате!');
          console.log(`\n  Локальный адрес: ${c.green}127.0.0.1:${res.status.localPort}${c.reset}`);
          console.log(`  Совместимость: ${res.compatibility.compatible ? `${c.green}Полная${c.reset}` : `${c.yellow}Есть отличия${c.reset}`}`);
          if (res.compatibility.missingMods.length > 0) {
            console.log(`  Не хватает модов: ${res.compatibility.missingMods.join(', ')}`);
          }
          if (await confirmMenu('Запустить игру сразу с подключением?')) {
            await launchWithFeedback(inst.id, `127.0.0.1:${res.status.localPort}`);
          }
        } catch (err) {
          clearScreen();
          console.log(`\n  ${c.red}✗ ${(err as Error).message}${c.reset}`);
          await pauseScreen();
        }
      }
    }
  };

  // ================= Screen: Accounts & Skins =================
  const openAccounts = async () => {
    while (true) {
      const list = s.authManager.getAccounts();
      const active = s.authManager.getActiveAccount();
      const act = await selectMenu<string>({
        title: 'Аккаунты и скины',
        subtitle: [`Активен: ${active.username} (${active.type})${active.skin ? ' · скин установлен' : ''}`],
        items: [
          { label: '+ Добавить оффлайн-аккаунт', value: 'add_offline' },
          { label: '+ Добавить Ely.by / Authlib-injector', value: 'add_ygg' },
          { label: 'Скины (работают и на оффлайн-аккаунтах)', value: 'skins' },
          { label: 'Сохранённые аккаунты', value: 'sep', separator: true },
          ...list.map((a) => ({
            label: a.username,
            badge: a.active ? `${c.green}АКТИВЕН${c.reset} · ${a.type}` : a.type,
            value: `acc:${a.id}`,
          })),
          { label: 'Назад', value: 'back' },
        ],
      });
      if (!act || act === 'back') return;

      if (act === 'add_offline') {
        const nick = await promptText('Никнейм (3–16 символов)');
        if (!nick) continue;
        try {
          s.authManager.addOfflineAccount(nick);
        } catch (err) {
          clearScreen();
          console.log(`\n  ${c.red}✗ ${(err as Error).message}${c.reset}`);
          await pauseScreen();
        }
      } else if (act === 'add_ygg') {
        const type = await selectMenu<'elyby' | 'custom'>({
          title: 'Тип авторизации',
          items: [
            { label: 'Ely.by', value: 'elyby' },
            { label: 'Свой authlib-injector URL', value: 'custom' },
          ],
        });
        if (!type) continue;
        const url = type === 'elyby' ? 'https://authserver.ely.by' : (await promptText('URL сервера')) || '';
        const user = await promptText('Логин / Email');
        const pass = await promptText('Пароль', '', true);
        if (!user || pass === null) continue;
        try {
          await s.authManager.addYggdrasilAccount({ type, serverUrl: url, username: user, password: pass });
        } catch (err) {
          clearScreen();
          console.log(`\n  ${c.red}✗ ${(err as Error).message}${c.reset}`);
          await pauseScreen();
        }
      } else if (act === 'skins') {
        const skOp = await selectMenu<string>({
          title: `Скины для «${active.username}»`,
          subtitle: ['В оффлайн-режиме автоматически поднимается локальный Yggdrasil-сервер + authlib-injector'],
          items: [
            { label: 'Загрузить скин из PNG-файла', value: 'file' },
            { label: 'Загрузить плащ из PNG-файла', value: 'cape' },
            { label: 'Подтянуть скин с Ely.by по нику', value: 'elyby' },
            { label: 'Подтянуть скин с Mojang по нику', value: 'mojang' },
            { label: 'Сбросить скин', value: 'clear' },
          ],
        });
        if (!skOp) continue;
        try {
          if (skOp === 'file') {
            const fp = await promptText('Путь к PNG скина (64×64)');
            const model = await selectMenu<'default' | 'slim'>({
              title: 'Модель рук',
              items: [
                { label: 'Steve (Classic)', value: 'default' },
                { label: 'Alex (Slim)', value: 'slim' },
              ],
            });
            if (fp && model) s.skinServer.setSkinFromFile(active.id, fp.replace(/^["']|["']$/g, ''), model);
          } else if (skOp === 'cape') {
            const fp = await promptText('Путь к PNG плаща');
            if (fp) s.skinServer.setCapeFromFile(active.id, fp.replace(/^["']|["']$/g, ''));
          } else if (skOp === 'elyby' || skOp === 'mojang') {
            const nick = await promptText('Никнейм для загрузки скина', active.username);
            if (nick) await s.skinServer.fetchSkinByUsername(active.id, skOp, nick);
          } else if (skOp === 'clear') {
            s.skinServer.clearSkin(active.id);
          }
          clearScreen();
          console.log(`\n  ${c.green}✓ Скин обновлён!${c.reset}`);
          await pauseScreen();
        } catch (err) {
          clearScreen();
          console.log(`\n  ${c.red}✗ ${(err as Error).message}${c.reset}`);
          await pauseScreen();
        }
      } else if (act.startsWith('acc:')) {
        const id = act.slice(4);
        const op = await selectMenu<string>({
          title: 'Действие с аккаунтом',
          items: [
            { label: 'Сделать активным', value: 'use' },
            { label: `${c.red}Удалить${c.reset}`, value: 'del' },
          ],
        });
        if (op === 'use') s.authManager.setActiveAccount(id);
        if (op === 'del') s.authManager.removeAccount(id);
      }
    }
  };

  // ================= Screen: Settings & Java =================
  const openSettings = async () => {
    while (true) {
      const cfg = s.store.getSettings();
      const javas = await s.javaManager.detectAll();
      const maxMem = Math.floor(os.totalmem() / 1048576);
      const act = await selectMenu<string>({
        title: 'Настройки и Java',
        subtitle: [
          `Папка: ${cfg.dataDir}`,
          `Найдено Java: ${javas.length > 0 ? javas.map((j) => j.major).join(', ') : 'нет'} · ОЗУ ПК: ${(maxMem / 1024).toFixed(0)} ГБ`,
        ],
        items: [
          { label: 'Установить Portable Java (8 / 17 / 21 / 25)', value: 'java' },
          { label: `Папка данных: ${cfg.dataDir}`, value: 'dataDir' },
          { label: `ОЗУ по умолчанию: ${(cfg.defaultRamMb / 1024).toFixed(1)} ГБ`, value: 'ram' },
          { label: `JVM-аргументы по умолчанию`, value: 'jvm' },
          { label: `CurseForge API Key: ${cfg.curseforgeApiKey ? 'задан' : 'не задан'}`, value: 'cf' },
          { label: `Bore Relay: ${cfg.boreServer}:${cfg.borePort}`, value: 'bore' },
          { label: 'Назад', value: 'back' },
        ],
      });
      if (!act || act === 'back') return;

      if (act === 'java') {
        const major = await selectMenu<JavaMajor>({
          title: 'Установить Portable Eclipse Temurin JRE',
          items: [
            { label: 'Java 25 (Minecraft 26.x+)', value: 25 },
            { label: 'Java 21 (Minecraft 1.20.5 – 1.21.x)', value: 21 },
            { label: 'Java 17 (Minecraft 1.17 – 1.20.4)', value: 17 },
            { label: 'Java 8  (Minecraft 1.16.5 и ниже)', value: 8 },
          ],
        });
        if (!major) continue;
        clearScreen();
        renderHeader(`Установка Java ${major}`);
        console.log('');
        try {
          const info = await s.javaManager.installPortableJava(major);
          console.log(`\n  ${c.green}✓ Установлена Java ${info.version} (${info.vendor})${c.reset}`);
        } catch (err) {
          console.log(`\n  ${c.red}✗ ${(err as Error).message}${c.reset}`);
        }
        await pauseScreen();
      } else if (act === 'dataDir') {
        const v = await promptText('Корневая папка лаунчера', cfg.dataDir);
        if (v) s.store.updateSettings({ dataDir: v });
      } else if (act === 'ram') {
        const v = await promptText('ОЗУ по умолчанию (МБ)', String(cfg.defaultRamMb));
        if (v) s.store.updateSettings({ defaultRamMb: Math.max(1024, parseInt(v, 10) || cfg.defaultRamMb) });
      } else if (act === 'jvm') {
        const v = await promptText('JVM аргументы', cfg.defaultJvmArgs);
        if (v !== null) s.store.updateSettings({ defaultJvmArgs: v });
      } else if (act === 'cf') {
        const v = await promptText('CurseForge API Key', cfg.curseforgeApiKey, true);
        if (v !== null) s.store.updateSettings({ curseforgeApiKey: v });
      } else if (act === 'bore') {
        const h = await promptText('Bore Relay хост', cfg.boreServer);
        const p = await promptText('Порт', String(cfg.borePort));
        if (h && p) s.store.updateSettings({ boreServer: h, borePort: parseInt(p, 10) || 7835 });
      }
    }
  };

  // ================= Screen: Free Cloud World Sync (GitHub / P2P) =================
  const openCloudSync = async () => {
    while (true) {
      const hasToken = Boolean(s.cloudSync.resolveGitHubToken());
      const act = await selectMenu<string>({
        title: 'Облачная синхронизация миров (0 ₽)',
        subtitle: [
          `GitHub приватное хранилище: ${hasToken ? `${c.green}подключено${c.reset}` : `${c.yellow}токен не задан (gh auth login или введите ниже)${c.reset}`}`,
          'Также доступен прямой P2P-перенос мира по коду SHIROKIY-SYNC-XXXX без аккаунтов.',
        ],
        items: [
          { label: '↑ Отправить мир в облако GitHub', value: 'gh_push', description: 'Приватный репозиторий shirokiy-cloud-saves (до 2 ГБ на мир)' },
          { label: '↓ Скачать мир из облака GitHub', value: 'gh_pull', description: 'С проверкой SHA-256 и автоматическим бэкапом локального мира' },
          { label: '⇄ Раздать мир другу по P2P (код)', value: 'p2p_share', description: 'Прямая передача через bore.pub / LAN без сервера и аккаунтов' },
          { label: '⇄ Получить мир по P2P-коду', value: 'p2p_recv', description: 'Вставьте SHIROKIY-SYNC-XXXX' },
          { label: '🔑 Настроить GitHub токен / репозиторий', value: 'token' },
          { label: 'Назад', value: 'back' },
        ],
      });
      if (!act || act === 'back') return;

      const pickInstance = async (title: string): Promise<InstanceConfig | null> => {
        const list = s.mcCore.getInstances();
        if (list.length === 0) {
          console.log(`\n  ${c.yellow}Сборок пока нет.${c.reset}`);
          await pauseScreen();
          return null;
        }
        return selectMenu<InstanceConfig>({
          title,
          items: list.map((inst) => ({ label: inst.name, badge: loaderBadge(inst), value: inst })),
        });
      };

      const pickLocalWorld = async (inst: InstanceConfig): Promise<string | null> => {
        const worlds = s.cloudSync.listLocalWorlds(inst.id);
        if (worlds.length === 0) {
          console.log(`\n  ${c.yellow}В сборке «${inst.name}» нет миров в папке saves/.${c.reset}`);
          await pauseScreen();
          return null;
        }
        return selectMenu<string>({
          title: `Выберите мир: ${inst.name}`,
          items: worlds.map((w) => ({
            label: w.name,
            badge: formatBytes(w.sizeBytes),
            value: w.name,
          })),
        });
      };

      try {
        if (act === 'gh_push') {
          const inst = await pickInstance('Сборка-источник мира');
          if (!inst) continue;
          const worldName = await pickLocalWorld(inst);
          if (!worldName) continue;
          clearScreen();
          renderHeader('Загрузка мира в облако GitHub', [`${inst.name} → ${worldName}`]);
          const rec = await s.cloudSync.pushWorldToGitHub(inst.id, worldName);
          console.log(`\n  ${c.green}✓${c.reset} Мир «${rec.worldName}» сохранён (${rec.tagName}, ${formatBytes(rec.sizeBytes)}).`);
          await pauseScreen();
        } else if (act === 'gh_pull') {
          clearScreen();
          renderHeader('Облачные миры GitHub', ['Загрузка списка...']);
          const records = await s.cloudSync.listGitHubWorlds();
          if (records.length === 0) {
            console.log(`\n  ${c.dim}В облаке пока нет сохранённых миров.${c.reset}`);
            await pauseScreen();
            continue;
          }
          const rec = await selectMenu({
            title: 'Выберите облачный мир',
            items: records.map((r) => ({
              label: r.worldName,
              badge: `${r.mcVersion} · ${formatBytes(r.sizeBytes)}`,
              description: `${r.instanceName} · ${r.updatedAt.slice(0, 16).replace('T', ' ')}`,
              value: r,
            })),
          });
          if (!rec || !rec.tagName) continue;
          const inst = await pickInstance('В какую сборку скачать мир?');
          if (!inst) continue;
          const res = await s.cloudSync.pullWorldFromGitHub(rec.tagName, inst.id);
          console.log(`\n  ${c.green}✓${c.reset} Мир «${res.record.worldName}» восстановлен в ${res.worldDir}`);
          await pauseScreen();
        } else if (act === 'p2p_share') {
          const inst = await pickInstance('Сборка для P2P-раздачи мира');
          if (!inst) continue;
          const worldName = await pickLocalWorld(inst);
          if (!worldName) continue;
          clearScreen();
          renderHeader('Подготовка P2P-раздачи мира...', [`${inst.name} → ${worldName}`]);
          const share = await s.cloudSync.shareWorldP2P(inst.id, worldName);
          clearScreen();
          renderHeader('P2P-раздача мира активна', [
            `Мир: ${share.worldName} (${formatBytes(share.sizeBytes)})`,
            `Канал: ${share.tunnelType === 'bore' ? 'bore.pub (Интернет)' : 'LAN (локальная сеть)'}`,
          ]);
          console.log(`\n  Код для друга: ${c.bold}${c.green}${share.syncCode}${c.reset}\n`);
          await pauseScreen('Нажмите Enter, чтобы остановить раздачу...');
          share.stop();
        } else if (act === 'p2p_recv') {
          const code = await promptText('Код синхронизации (SHIROKIY-SYNC-...)');
          if (!code) continue;
          const inst = await pickInstance('В какую сборку принять мир?');
          if (!inst) continue;
          clearScreen();
          renderHeader('Приём мира по P2P...', [code]);
          const res = await s.cloudSync.receiveWorldP2P(code, inst.id);
          console.log(`\n  ${c.green}✓${c.reset} Мир «${res.worldName}» (${formatBytes(res.sizeBytes)}) сохранён в ${res.worldDir}`);
          await pauseScreen();
        } else if (act === 'token') {
          const cfg = s.store.getSettings();
          const tok = await promptText('GitHub Personal Access Token (scope: repo, пусто — авто из gh)', cfg.githubSyncToken || '', true);
          if (tok !== null) {
            const repo = await promptText('Имя приватного репозитория', cfg.githubSyncRepo || 'shirokiy-cloud-saves');
            s.store.updateSettings({
              githubSyncToken: tok.trim() || undefined,
              githubSyncRepo: repo?.trim() || 'shirokiy-cloud-saves',
            });
          }
        }
      } catch (err) {
        console.log(`\n  ${c.red}✗${c.reset} ${(err as Error).message}`);
        await pauseScreen();
      }
    }
  };

  // ================= Screen: Tools & Utilities =================
  const openKillerHub = async () => {
    while (true) {
      const act = await selectMenu<string>({
        title: 'Инструменты и утилиты',
        subtitle: ['Дополнительные возможности для управления сборками и мирами'],
        items: [
          { label: '1. 💾 3D-дискеты (Ретро-ПК)', value: 'floppy', description: 'Полка 3D-дискет, вращение, список модов, вставка в компьютер и Play' },
          { label: '2. 📊 Live Telemetry HUD', value: 'telemetry', description: 'Мониторинг RAM, sparkline-график, WARN/ERR и остановка игры' },
          { label: '3. ⚡ Умный авто-тюнер JVM', value: 'tune', description: 'Generational ZGC / Aikar G1GC / Low-RAM под ваше реальное железо' },
          { label: '4. 🧬 DNA Diff (сравнение сборок)', value: 'diff', description: 'Diff модов и конфигов + синхронизация недостающих JAR' },
          { label: '5. 📡 Server Status Radar', value: 'radar', description: 'SLP-пинг серверов из servers.dat, LAN, MOTD и Quick Play' },
          { label: '6. 🔄 Пакетный обновлятор модов', value: 'updates', description: 'Batch Modrinth API + авто-бэкап Time Machine перед обновлением' },
          { label: '7. 🗺 NBT-инспектор миров', value: 'worlds', description: 'Чтение level.dat: сид, режим, спавн, версия, перенос в облако' },
          { label: '8. 🎨 Пресеты графики и шейдеров', value: 'presets', description: 'Ultra FPS / Balanced / Cinematic / PvP + Iris shaderPack' },
          { label: '9. 📦 Коды-рецепты сборок', value: 'recipe', description: 'Экспорт/импорт сборки одной строкой SHIROKIY-PACK-...' },
          { label: '10. 🧹 Disk Doctor', value: 'cleanup', description: 'Поиск дублей JAR, старых версий и безопасная очистка кэша/логов' },
          { label: 'Назад', value: 'back' },
        ],
      });
      if (!act || act === 'back') return;

      const pickInst = async (title: string): Promise<InstanceConfig | null> => {
        const list = s.mcCore.getInstances();
        if (list.length === 0) {
          console.log(`\n  ${c.yellow}Сборок пока нет.${c.reset}`);
          await pauseScreen();
          return null;
        }
        return selectMenu({
          title,
          items: list.map((it) => ({ label: it.name, badge: loaderBadge(it), value: it })),
        });
      };

      try {
        if (act === 'floppy') {
          await runFloppy3DDeck({
            mcCore: s.mcCore,
            catalog: s.catalog,
            recs: s.recs,
            doctor: s.doctor,
            onLaunch: launchWithFeedback,
          });
        } else if (act === 'telemetry') {
          await runTelemetryHud(s.mcCore, s.doctor);
        } else if (act === 'tune') {
          const inst = await pickInst('Авто-тюнер JVM: выберите сборку');
          if (!inst) continue;
          const hw = await inspectHostHardware(s.javaManager);
          const mods = s.mcCore.getInstalledContent(inst.id).filter((m) => m.type === 'mod').length;
          const profiles = buildJvmProfiles(inst, mods, hw);
          const p = await selectMenu({
            title: `JVM-профили для «${inst.name}»`,
            subtitle: [`Железо: ${(hw.totalRamMb / 1024).toFixed(1)} ГБ ОЗУ · ${hw.cpuCores} ядер · max Java ${hw.maxJavaMajor}`],
            items: profiles.map((pr) => ({ label: pr.name, badge: `${pr.ramMb} МБ`, description: pr.reason, value: pr })),
          });
          if (p) {
            s.mcCore.updateInstance(inst.id, { ramMb: p.ramMb, jvmArgs: p.jvmArgs });
            console.log(`\n  ${c.green}✓${c.reset} Применён профиль «${p.name}» (${p.ramMb} МБ).`);
            await pauseScreen();
          }
        } else if (act === 'diff') {
          const a = await pickInst('Первая сборка (A)');
          if (!a) continue;
          const b = await pickInst('Вторая сборка (B)');
          if (!b) continue;
          const rep = diffInstances(s.mcCore, a.id, b.id);
          clearScreen();
          renderHeader(`DNA Diff: ${a.name} ↔ ${b.name}`, [
            `MC: ${a.mcVersion} vs ${b.mcVersion} · Loader: ${a.loader} vs ${b.loader}`,
            `Совпадает: ${rep.identicalCount} · Только A: ${rep.onlyInA.length} · Только B: ${rep.onlyInB.length} · Разные версии: ${rep.versionDiff.length}`,
          ]);
          for (const m of rep.onlyInA.slice(0, 12)) console.log(`  ${c.blue}+A${c.reset} ${m.name} ${c.dim}(${m.verA || ''})${c.reset}`);
          for (const m of rep.onlyInB.slice(0, 12)) console.log(`  ${c.yellow}+B${c.reset} ${m.name} ${c.dim}(${m.verB || ''})${c.reset}`);
          for (const m of rep.versionDiff.slice(0, 12)) console.log(`  ${c.red}≠${c.reset}  ${m.name}: ${m.verA} vs ${m.verB}`);
          if (rep.onlyInA.length > 0 && await confirmMenu(`Скопировать ${rep.onlyInA.length} недостающих модов из «${a.name}» в «${b.name}»?`)) {
            const copied = syncMissingModsAToB(s.mcCore, a.id, b.id);
            console.log(`\n  ${c.green}✓${c.reset} Скопировано файлов: ${copied}`);
          }
          await pauseScreen();
        } else if (act === 'radar') {
          const inst = await pickInst('Радар серверов: выберите сборку');
          if (!inst) continue;
          const saved = readServersDat(inst.dir);
          const custom = await promptText('Адрес сервера (пусто — проверить servers.dat)');
          clearScreen();
          renderHeader('Server Status Radar', [custom || `${inst.name} (${saved.length} серв.)`]);
          const targets = custom ? [{ name: custom, ip: custom }] : saved;
          if (targets.length === 0) {
            console.log(`\n  ${c.dim}В servers.dat нет серверов.${c.reset}`);
            await pauseScreen();
            continue;
          }
          const results: { name: string; ip: string; online: boolean; text: string }[] = [];
          for (const t of targets) {
            const r = await pingMinecraftServer(t.ip);
            const text = r.online
              ? `${c.green}● ONLINE${c.reset} ${r.latencyMs}мс · ${r.playersOnline}/${r.playersMax} · ${r.motd || ''}`
              : `${c.red}○ OFFLINE${c.reset} ${r.error}`;
            results.push({ name: t.name, ip: t.ip, online: r.online, text });
            console.log(`  ${t.name} (${t.ip}): ${text}`);
          }
          const onlinePick = results.find((x) => x.online);
          if (onlinePick && await confirmMenu(`Запустить «${inst.name}» сразу на ${onlinePick.ip}?`)) {
            await launchWithFeedback(inst.id, onlinePick.ip);
          } else {
            await pauseScreen();
          }
        } else if (act === 'updates') {
          const inst = await pickInst('Обновление модов: выберите сборку');
          if (!inst) continue;
          clearScreen();
          renderHeader('Проверка обновлений (Modrinth batch API)...', [inst.name]);
          const list = await checkModUpdates(s.mcCore, inst.id);
          if (list.length === 0) {
            console.log(`\n  ${c.green}✓${c.reset} Все моды актуальны!`);
            await pauseScreen();
            continue;
          }
          console.log(`\n  Найдено обновлений: ${c.yellow}${list.length}${c.reset}`);
          for (const u of list.slice(0, 15)) {
            console.log(`  ${c.yellow}↑${c.reset} ${u.oldFileName} → ${c.green}${u.newFileName}${c.reset}`);
          }
          if (await confirmMenu('Создать снимок Time Machine и обновить все моды?')) {
            const res = await applyModUpdates(s.mcCore, s.timeMachine, s.mcCore['downloader'], inst.id, list);
            console.log(`\n  ${c.green}✓${c.reset} Обновлено ${res.updated} мод. (бэкап: ${res.snapshotId}).`);
          }
          await pauseScreen();
        } else if (act === 'worlds') {
          const inst = await pickInst('Инспектор миров (NBT): выберите сборку');
          if (!inst) continue;
          const worlds = inspectInstanceWorlds(s.mcCore, inst.id);
          if (worlds.length === 0) {
            console.log(`\n  ${c.dim}В сборке нет миров в папке saves/.${c.reset}`);
            await pauseScreen();
            continue;
          }
          const w = await selectMenu({
            title: `Миры сборки «${inst.name}»`,
            items: worlds.map((x) => ({
              label: `${x.levelName} (${x.gameMode}${x.hardcore ? ' · HC' : ''})`,
              badge: formatBytes(x.sizeBytes),
              description: `Сид: ${x.seed} · Спавн: ${x.spawn} · v${x.mcVersion}`,
              value: x,
            })),
          });
          if (w) {
            const wAct = await selectMenu<string>({
              title: w.levelName,
              subtitle: [`Сид: ${w.seed} · Спавн: ${w.spawn} · ${w.gameMode}`],
              items: [
                { label: '↑ Отправить в облако GitHub (0 ₽)', value: 'push' },
                { label: '⇄ Раздать другу по P2P (SHIROKIY-SYNC)', value: 'share' },
                { label: 'Назад', value: 'back' },
              ],
            });
            if (wAct === 'push') {
              const rec = await s.cloudSync.pushWorldToGitHub(inst.id, w.folderName);
              console.log(`\n  ${c.green}✓${c.reset} Выгружен в облако (${rec.tagName}).`);
              await pauseScreen();
            } else if (wAct === 'share') {
              const sh = await s.cloudSync.shareWorldP2P(inst.id, w.folderName);
              console.log(`\n  Код для друга: ${c.bold}${c.green}${sh.syncCode}${c.reset} (${sh.tunnelType})`);
              await pauseScreen('Нажмите Enter, чтобы остановить раздачу...');
              sh.stop();
            }
          }
        } else if (act === 'presets') {
          const inst = await pickInst('Пресеты графики: выберите сборку');
          if (!inst) continue;
          const p = await selectMenu({
            title: `Графика и шейдеры: «${inst.name}»`,
            items: [
              ...GRAPHICS_PRESETS.map((pr) => ({ label: pr.name, description: pr.description, value: pr.id })),
              { label: 'Выбрать активный шейдер (Iris)', value: 'shader' },
            ],
          });
          if (p === 'shader') {
            const sh = listShaderPacks(inst.dir);
            if (sh.packs.length === 0) {
              console.log(`\n  ${c.dim}В папке shaderpacks/ пока пусто.${c.reset}`);
              await pauseScreen();
            } else {
              const chosen = await selectMenu<string>({
                title: `Шейдеры (активен: ${sh.active || 'нет'})`,
                items: [
                  { label: '(Отключить шейдеры)', value: '' },
                  ...sh.packs.map((x) => ({ label: x, value: x })),
                ],
              });
              if (chosen !== null) {
                setActiveIrisShader(inst.dir, chosen);
                console.log(`\n  ${c.green}✓${c.reset} Iris обновлён.`);
                await pauseScreen();
              }
            }
          } else if (p) {
            const applied = applyGraphicsPreset(inst.dir, p as any);
            console.log(`\n  ${c.green}✓${c.reset} Пресет «${applied.name}» применён к options.txt.`);
            await pauseScreen();
          }
        } else if (act === 'recipe') {
          const mode = await selectMenu<string>({
            title: 'Коды-рецепты сборок (SHIROKIY-PACK)',
            items: [
              { label: 'Экспортировать сборку в код', value: 'export' },
              { label: 'Создать сборку из кода', value: 'import' },
            ],
          });
          if (mode === 'export') {
            const inst = await pickInst('Какую сборку экспортировать?');
            if (!inst) continue;
            const { code, recipe } = exportPackRecipe(s.mcCore, inst.id);
            clearScreen();
            renderHeader(`Рецепт: ${recipe.name}`, [`${recipe.mods.length} модов/паков · Скопируйте строку ниже:`]);
            console.log(`\n${c.green}${code}${c.reset}\n`);
            await pauseScreen();
          } else if (mode === 'import') {
            const code = await promptText('Вставьте код SHIROKIY-PACK-...');
            if (!code) continue;
            const res = await importPackRecipe(s.mcCore, s.catalog, code);
            console.log(`\n  ${c.green}✓${c.reset} Создана «${res.instance.name}»: установлено ${res.installed}, пропущено ${res.skipped}.`);
            await pauseScreen();
          }
        } else if (act === 'cleanup') {
          clearScreen();
          renderHeader('Disk Doctor', ['Анализ диска...']);
          const rep = await auditLauncherDisk(s.store, s.mcCore);
          console.log(`\n  Кэш: ${formatBytes(rep.cacheBytes)} · Логи: ${formatBytes(rep.logsBytes)} · Краши: ${formatBytes(rep.crashReportsBytes)}`);
          console.log(`  Неиспользуемых версий: ${rep.orphanedVersions.length} · Групп дублей JAR: ${rep.duplicateModGroups.length}`);
          console.log(`  Можно безопасно очистить: ${c.blue}${formatBytes(rep.totalReclaimableBytes)}${c.reset}\n`);
          if (rep.cacheBytes + rep.logsBytes + rep.crashReportsBytes > 0 && await confirmMenu('Очистить кэш, логи и краш-репорты? (миры и конфиги не трогаем)')) {
            const res = cleanSafeGarbage(s.store, s.mcCore);
            console.log(`\n  ${c.green}✓${c.reset} Освобождено ${formatBytes(res.freedBytes)}.`);
          }
          await pauseScreen();
        }
      } catch (err) {
        console.log(`\n  ${c.red}✗${c.reset} ${(err as Error).message}`);
        await pauseScreen();
      }
    }
  };

  // ================= Screen: AI Advisor, Auto-Shaders & Hardware Tuner =================
  const openAiAndHardwareHub = async () => {
    const pickJavaInst = async (title: string): Promise<InstanceConfig | null> => {
      const list = s.mcCore.getInstances().filter((i) => i.loader !== 'rust' && i.loader !== 'bedrock');
      if (list.length === 0) {
        console.log(`\n  ${c.yellow}Сначала создайте Java-сборку.${c.reset}`);
        await pauseScreen();
        return null;
      }
      if (list.length === 1) return list[0];
      return selectMenu<InstanceConfig>({
        title,
        items: list.map((i) => ({ label: i.name, badge: loaderBadge(i), value: i })),
      });
    };

    while (true) {
      clearScreen();
      renderHeader('AI-советник и авто-настройка под ПК', ['Анализ видеокарты, VRAM, процессора, ОЗУ и LLM...']);
      const hw = await detectHardwareProfile();
      const prov = await detectLlmProvider(s.store);
      const stats = s.store.getAnalyticsSummary();
      const vramTxt = hw.gpu.vramMb > 0 ? `${(hw.gpu.vramMb / 1024).toFixed(1)} ГБ VRAM` : 'VRAM н/д';

      const act = await selectMenu<string>({
        title: 'AI-советник и тюнинг под ПК',
        subtitle: [
          `${hw.gpu.name} (${vramTxt}) · ${hw.cpuModel} (${hw.cpuCores}/${hw.cpuThreads})`,
          `Экран: ${hw.displayWidth}×${hw.displayHeight}@${hw.displayRefreshHz}Гц · Уровень: ${hw.tierLabel} (${hw.score}/100) · AI: ${prov.label}`,
        ],
        items: [
          {
            label: '⚡ Авто-настройка сборки под мой ПК',
            description: `options.txt (${hw.recommendedGraphicsSummary.renderDistance} чанков, ${hw.recommendedGraphicsSummary.graphicsMode}, ${hw.recommendedGraphicsSummary.maxFps} FPS) + JVM + идеальный шейдер + Iris`,
            value: 'optimize',
          },
          {
            label: '✨ Подобрать и установить шейдеры под видеокарту',
            description: 'Проверенные Modrinth-шейдеры с оценкой FPS для вашего GPU',
            value: 'shaders',
          },
          {
            label: '🤖 Спросить AI-советника (моды, FPS, синергия)',
            description: 'Бесплатный LLM подбирает моды и проверяет их по живому Modrinth API',
            value: 'ask',
          },
          {
            label: '🧩 AI-генератор модпака по описанию',
            description: 'Опишите стиль сборки — AI создаст инстанс, поставит моды, шейдер и графику',
            value: 'pack',
          },
          {
            label: '📊 Статистика запусков и времени в игре',
            badge: `${(stats.totalPlaytimeSec / 3600).toFixed(1)} ч · ${stats.successRatePct}% ОК`,
            value: 'stats',
          },
          {
            label: '⚙ Настроить свой LLM API (опционально)',
            description: 'Пусто = встроенный бесплатный AI или локальный Ollama / LM Studio',
            value: 'llm_cfg',
          },
          { label: '↻ Пересканировать железо', value: 'rescan' },
          { label: '← Назад', value: 'back' },
        ],
      });

      if (!act || act === 'back') return;

      try {
        if (act === 'rescan') {
          await detectHardwareProfile(true);
        } else if (act === 'optimize') {
          const inst = await pickJavaInst('Какую сборку оптимизировать под ваш ПК?');
          if (!inst) continue;
          const withShader = await confirmMenu('Также скачать идеальный шейдер и Iris/Oculus автоматически?');
          clearScreen();
          renderHeader(`Авто-оптимизация: ${inst.name}`, [`Под ${hw.gpu.name} (${hw.tierLabel})`]);
          const res = await autoOptimizeInstanceForHardware(s.mcCore, s.catalog, s.javaManager, inst.id, {
            applyGraphics: true,
            applyJvm: true,
            installShaderSlug: withShader ? 'auto' : null,
            autoInstallShaderEngine: withShader,
          });
          console.log(`\n  ${c.green}✓${c.reset} ${res.summary}`);
          for (const w of res.warnings) console.log(`  ${c.yellow}!${c.reset} ${w}`);
          await pauseScreen();
        } else if (act === 'shaders') {
          const inst = await pickJavaInst('Для какой сборки подобрать шейдер?');
          if (!inst) continue;
          clearScreen();
          renderHeader('Подбор шейдеров под вашу видеокарту...', [hw.gpu.name]);
          const payload = await recommendShadersForHardware(s.mcCore, hw, inst.id);
          const picked = await selectMenu({
            title: `Идеальные шейдеры (${hw.tierLabel})`,
            subtitle: [
              payload.hasShaderEngine
                ? 'Iris / Oculus уже установлен в сборке'
                : 'Iris+Sodium (или Oculus+Embeddium) будут установлены автоматически',
            ],
            items: payload.shaders.map((sh) => ({
              label: `${sh.title}${sh.alreadyInstalled ? ' ✓' : ''}`,
              badge: `${sh.estimatedFps} · ${sh.tierFit === 'ideal' ? 'идеально' : sh.tierFit === 'light' ? 'запас FPS' : 'тяжёлый'}`,
              description: sh.reason,
              value: sh,
            })),
          });
          if (!picked) continue;
          clearScreen();
          renderHeader(`Установка шейдера: ${picked.title}`);
          const res = await autoOptimizeInstanceForHardware(s.mcCore, s.catalog, s.javaManager, inst.id, {
            applyGraphics: false,
            applyJvm: false,
            installShaderSlug: picked.slug,
            autoInstallShaderEngine: true,
          });
          console.log(`\n  ${c.green}✓${c.reset} ${res.summary}`);
          for (const w of res.warnings) console.log(`  ${c.yellow}!${c.reset} ${w}`);
          await pauseScreen();
        } else if (act === 'ask') {
          const inst = await pickJavaInst('Для какой сборки спросить совет?');
          const q = await promptText('Вопрос для AI (например: лучшие моды к Create / хоррор / FPS)');
          if (!q) continue;
          clearScreen();
          renderHeader('AI-советник думает...', [q]);
          const res = await askAdvisor(s.store, s.mcCore, s.catalog, {
            prompt: q,
            instanceId: inst?.id,
            mode: /шейдер|shader/i.test(q) ? 'shaders' : 'mods',
          });
          const items: MenuOption<{ kind: 'mod' | 'shader' | 'back'; idx: number }>[] = [];
          if (res.mods.length > 0) {
            items.push({ label: 'Рекомендованные моды (Modrinth)', value: { kind: 'back', idx: -1 }, separator: true });
            res.mods.forEach((m, i) => {
              items.push({
                label: `${m.item.title}${m.alreadyInstalled ? ' ✓' : ''}`,
                badge: `${fmtDownloads(m.item.downloads)} dl`,
                description: m.reason,
                value: { kind: 'mod', idx: i },
              });
            });
          }
          if (res.shaders.length > 0) {
            items.push({ label: 'Подходящие шейдеры под ваш ПК', value: { kind: 'back', idx: -1 }, separator: true });
            res.shaders.slice(0, 3).forEach((sh, i) => {
              items.push({
                label: `${sh.title}${sh.alreadyInstalled ? ' ✓' : ''}`,
                badge: sh.estimatedFps,
                description: sh.reason,
                value: { kind: 'shader', idx: i },
              });
            });
          }
          items.push({ label: 'Назад', value: { kind: 'back', idx: -1 } });

          const pick = await selectMenu({
            title: `Ответ AI (${res.provider.provider})`,
            subtitle: [res.answer, ...res.graphicsTips.slice(0, 2)],
            items,
          });
          if (!pick || pick.kind === 'back' || !inst) continue;
          clearScreen();
          if (pick.kind === 'mod') {
            const m = res.mods[pick.idx];
            renderHeader(`Установка: ${m.item.title}`);
            const r = await s.catalog.installCatalogItem(inst.id, m.item);
            console.log(`\n  ${c.green}✓${c.reset} Установлен «${m.item.title}» (+${r.dependenciesInstalled} завис.).`);
          } else {
            const sh = res.shaders[pick.idx];
            renderHeader(`Установка шейдера: ${sh.title}`);
            const r = await autoOptimizeInstanceForHardware(s.mcCore, s.catalog, s.javaManager, inst.id, {
              applyGraphics: false,
              applyJvm: false,
              installShaderSlug: sh.slug,
              autoInstallShaderEngine: true,
            });
            console.log(`\n  ${c.green}✓${c.reset} ${r.summary}`);
          }
          await pauseScreen();
        } else if (act === 'pack') {
          const name = await promptText('Название новой сборки');
          if (!name) continue;
          const desc = await promptText('Опишите идею сборки (напр. хоррор, индустриал, ванилла+)');
          if (!desc) continue;
          const ver = (await promptText('Версия Minecraft', '1.21.1')) || '1.21.1';
          const loader = await selectMenu<LoaderType>({
            title: 'Загрузчик',
            items: [
              { label: 'Fabric', value: 'fabric' },
              { label: 'NeoForge', value: 'neoforge' },
              { label: 'Forge', value: 'forge' },
              { label: 'Quilt', value: 'quilt' },
            ],
          });
          if (!loader) continue;
          clearScreen();
          renderHeader(`AI собирает «${name}»...`, [`${ver} · ${loader.toUpperCase()} · ${desc}`]);
          const built = await buildAiModpack(s.store, s.mcCore, s.catalog, s.javaManager, {
            name,
            prompt: desc,
            mcVersion: ver,
            loader,
            autoTuneHardware: true,
            includeShader: true,
          });
          console.log(`\n  ${c.green}✓${c.reset} Сборка «${built.instance.name}» создана!`);
          console.log(`  Модов установлено: ${built.installedMods.length}${built.installedShader ? ` · Шейдер: ${built.installedShader}` : ''}`);
          for (const w of built.warnings.slice(0, 5)) console.log(`  ${c.yellow}!${c.reset} ${w}`);
          await pauseScreen();
        } else if (act === 'stats') {
          const st = s.store.getAnalyticsSummary();
          clearScreen();
          renderHeader('Статистика Shirokiy Launcher');
          console.log(`\n  Сборок: ${c.white}${st.totalInstances}${c.reset} · Модов: ${c.white}${st.totalMods}${c.reset}`);
          console.log(`  Запусков: ${c.white}${st.totalLaunches}${c.reset} · В игре: ${c.green}${(st.totalPlaytimeSec / 3600).toFixed(2)} ч${c.reset}`);
          console.log(`  Стабильность: ${c.green}${st.successRatePct}%${c.reset} без крашей (крашей: ${st.crashCount})`);
          console.log(`  Любимый загрузчик: ${c.blue}${st.favoriteLoader.toUpperCase()}${c.reset} · Чаще всего: ${c.white}${st.mostPlayedInstanceName || '—'}${c.reset}`);
          await pauseScreen();
        } else if (act === 'llm_cfg') {
          const cur = s.store.getSettings();
          const url = await promptText('OpenAI-compatible Base URL (пусто = бесплатный встроенный)', cur.llmBaseUrl || '');
          if (url === null) continue;
          const key = url ? await promptText('API-ключ (Enter чтобы оставить/пропустить)', cur.llmApiKey || '', true) : '';
          const model = url ? await promptText('Модель (напр. gpt-4o-mini / llama3.1)', cur.llmModel || '') : '';
          s.store.updateSettings({
            llmBaseUrl: url || undefined,
            llmApiKey: key || undefined,
            llmModel: model || undefined,
          });
          console.log(`\n  ${c.green}✓${c.reset} Настройки LLM сохранены.`);
          await pauseScreen();
        }
      } catch (err) {
        console.log(`\n  ${c.red}✗${c.reset} ${(err as Error).message}`);
        await pauseScreen();
      }
    }
  };

  // ================= Main Hub Loop =================
  while (true) {
    const acc = s.authManager.getActiveAccount();
    const instances = s.mcCore.getInstances();
    const coopSt = s.coop.getStatus();
    const last = instances[0];

    const menuItems: MenuOption<string>[] = [];
    if (last) {
      menuItems.push({
        label: `▶ Быстрый запуск: ${last.name}`,
        badge: loaderBadge(last),
        description: 'Нажмите Enter для мгновенного запуска',
        value: 'quick_play',
      });
    }

    menuItems.push(
      { label: '🤖 AI-советник, авто-шейдеры и тюнинг под ПК', value: 'ai_hw', description: 'Анализ видеокарты/VRAM, подбор шейдеров, options.txt, LLM-рекомендации и AI-сборки' },
      { label: '💾 3D-дискеты (Ретро-ПК)', value: 'floppy3d', description: 'Полноэкранная 3D-комната: вращение мышкой/клавишами, моды на этикетке и Play' },
      { label: '🛠 Инструменты и утилиты', value: 'killer_hub', description: 'Телеметрия, авто-тюнер JVM, DNA Diff, радар серверов, NBT, апдейтер, пресеты' },
      { label: '★ Главная и рекомендации («Для вас»)', value: 'home', description: 'Персональные подборки модов и сборок по вашим интересам' },
      { label: `▤ Мои сборки (${instances.length})`, value: 'instances', description: 'Создание, импорт Prism/MRPACK/CF, Auto-Heal, Auto-Bisect, Time Machine, Rust' },
      { label: '🧭 Каталог (Modrinth & CurseForge)', value: 'catalog', description: 'Поиск модов/сборок/шейдеров с автоустановкой зависимостей' },
      { label: '🌐 Игра с друзьями (Co-op / P2P)', value: 'coop', badge: coopSt.mode !== 'idle' ? `${c.green}${coopSt.inviteCode}${c.reset}` : undefined },
      { label: '☁ Облачная синхронизация миров (GitHub / P2P)', value: 'cloud_sync', description: 'Бесплатное сохранение и перенос миров (0 ₽, без своего сервера)' },
      { label: '👤 Аккаунты и скины', value: 'accounts', description: 'Оффлайн-скины, Ely.by, Microsoft' },
      { label: '⚙ Настройки и Java', value: 'settings', description: 'Portable Java 8/17/21/25, RAM, пути и API' },
      { label: '⌨ Режим команд (REPL)', value: 'repl', description: 'Слэш-команды (/ls, /play, /health, /migrate...)' },
      { label: '✕ Выход', value: 'exit' }
    );

    const pick = await selectMenu<string>({
      title: 'SHIROKIY LAUNCHER TUI',
      subtitle: [
        `Аккаунт: ${c.white}${acc.username}${c.reset} (${acc.type})${acc.skin ? ' · скин' : ''}   Сборок: ${instances.length}`,
        `Папка: ${s.store.getSettings().dataDir}`,
      ],
      allowBack: false,
      items: menuItems,
    });

    if (pick === 'exit' || !pick) {
      return;
    }
    if (pick === 'quick_play' && last) {
      await launchWithFeedback(last.id);
    } else if (pick === 'ai_hw') {
      await openAiAndHardwareHub();
    } else if (pick === 'floppy3d') {
      await runFloppy3DDeck({
        mcCore: s.mcCore,
        catalog: s.catalog,
        recs: s.recs,
        doctor: s.doctor,
        onLaunch: launchWithFeedback,
      });
    } else if (pick === 'killer_hub') {
      await openKillerHub();
    } else if (pick === 'home') {
      await openRecommendations();
    } else if (pick === 'instances') {
      await openInstances();
    } else if (pick === 'catalog') {
      await openCatalog();
    } else if (pick === 'coop') {
      await openCoop();
    } else if (pick === 'cloud_sync') {
      await openCloudSync();
    } else if (pick === 'accounts') {
      await openAccounts();
    } else if (pick === 'settings') {
      await openSettings();
    } else if (pick === 'repl') {
      await s.onEnterRepl();
    }
  }
}
