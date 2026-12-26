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
  formatBytes,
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
  rustMigrator: RustMigrator;
  onEnterRepl: () => Promise<void>;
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
  const launchWithFeedback = async (instanceId: string, quickPlayServer?: string) => {
    const inst = s.mcCore.getInstance(instanceId);
    if (!inst) return;
    clearScreen();
    renderHeader(`Запуск: ${inst.name}`, [`${inst.mcVersion} · ${inst.loader.toUpperCase()}`]);
    console.log('');
    try {
      await s.mcCore.launchInstance(instanceId, quickPlayServer ? { quickPlayServer } : undefined);
      console.log(`\n  ${c.green}✓${c.reset} Процесс запущен. Логи выводятся ниже — можно закрыть игру и вернуться в меню.`);
    } catch (err) {
      console.log(`\n  ${c.red}✗ Ошибка запуска:${c.reset} ${(err as Error).message}`);
    }
    await pauseScreen('Нажмите Enter, чтобы вернуться в меню...');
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
        const res = await s.catalog.search({
          query,
          source,
          type: category,
          mcVersion: strict && category !== 'modpack' ? target?.mcVersion : undefined,
          loader: strict && (category === 'mod' || category === 'modpack') && target?.loader !== 'vanilla' ? target?.loader : undefined,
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
      { label: '★ Главная и рекомендации («Для вас»)', value: 'home', description: 'Персональные подборки модов и сборок по вашим интересам' },
      { label: `▤ Мои сборки (${instances.length})`, value: 'instances', description: 'Создание, импорт Prism/MRPACK/CF, Auto-Heal, Auto-Bisect, Time Machine, Rust' },
      { label: '🧭 Каталог (Modrinth & CurseForge)', value: 'catalog', description: 'Поиск модов/сборок/шейдеров с автоустановкой зависимостей' },
      { label: '🌐 Игра с друзьями (Co-op / P2P)', value: 'coop', badge: coopSt.mode !== 'idle' ? `${c.green}${coopSt.inviteCode}${c.reset}` : undefined },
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
    } else if (pick === 'home') {
      await openRecommendations();
    } else if (pick === 'instances') {
      await openInstances();
    } else if (pick === 'catalog') {
      await openCatalog();
    } else if (pick === 'coop') {
      await openCoop();
    } else if (pick === 'accounts') {
      await openAccounts();
    } else if (pick === 'settings') {
      await openSettings();
    } else if (pick === 'repl') {
      await s.onEnterRepl();
    }
  }
}
