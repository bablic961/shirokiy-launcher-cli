# Shirokiy Launcher CLI (`shirokiy-mc`)

Интерактивный терминальный лаунчер Minecraft с **3D-режимом дискет (Ретро-ПК)**, **10 Killer-фичами**, поддержкой **Rust-клиентов (Horizon/Pomme)**, **бесплатной облачной синхронизацией миров (GitHub / P2P)** и полным функционалом десктопной версии Shirokiy Launcher.

## Установка / обновление одной командой

### Windows (PowerShell)
Работает даже без установленного Node.js (при необходимости автоматически скачает портативный Node.js LTS):

```powershell
irm https://raw.githubusercontent.com/bablic961/shirokiy-launcher-cli/main/install.ps1 | iex
```

### Linux / macOS
```bash
curl -fsSL https://raw.githubusercontent.com/bablic961/shirokiy-launcher-cli/main/install.sh | sh
```

### Любая ОС через npm / npx (Node.js >= 18)
```bash
npm i -g github:bablic961/shirokiy-launcher-cli
```
или запуск без установки:
```bash
npx github:bablic961/shirokiy-launcher-cli
```

> Команда называется **`shirokiy-mc`** (или алиас **`shirokiy-launcher`**), чтобы не конфликтовать с музыкальным CLI `shirokiy` (`bablic961/shirokiy-cli`).

## Новое в `v1.3.0` — AI-советник, авто-шейдеры и тюнинг под ПК

- **`/hw [--refresh]`** — реальный профайлер железа (GPU с точным 64-битным объёмом VRAM через `nvidia-smi` / реестр, CPU, ОЗУ, разрешение и Гц монитора, индекс производительности и класс ПК).
- **`/optimize [inst] [--shader] [--no-jvm]`** — авто-настройка `options.txt` (прорисовка, симуляция, тени, облака, частицы, лимит FPS), JVM/RAM и автоустановка идеального шейдера + **Iris/Sodium** (или **Oculus/Embeddium**).
- **`/shaders [inst] [install <slug|auto>]`** — подбор шейдеров с Modrinth под вашу видеокарту и оценка FPS.
- **`/ai <вопрос...>`** — встроенный бесплатный **AI-советник** (без API-ключа через Pollinations, плюс автоопределение локальных Ollama / LM Studio или своего OpenAI-совместимого URL). Каждый рекомендованный мод проверяется по живому Modrinth API.
- **`/aipack <имя> <версия> <loader> <описание>`** — AI-генератор готового модпака с оптимизацией и шейдером под ваш ПК.
- **`/stats`** — статистика запусков, времени в игре и стабильности сборок.
- **Исправления:** быстрая кешированная 3D-комната с кликами по полке и PLAY, ANSI-обрезка меню/заголовков без переносов, защита от падения на кириллических клавишах, фильтр каталога для Rust/Bedrock, `xuid` в сессии Horizon.

## 3D Floppy Deck + 10 Killer-фич (`v1.1.0`)

1. **`shirokiy-mc 3d`** — интерактивный **3D-режим с дискетами и ретро-ПК** (`TrueColor` ANSI): крутите дискету в 3D (`A/D/W/S`, `R`), смотрите список модов на этикетке и обороте, открывайте поиск/рекомендации модов (`M`), вставляйте дискету в дисковод ретро-ПК (`Enter`/`E`) и жмите **PLAY** (`P`/`Enter`).
2. **`/monitor`** — Live Telemetry HUD (RAM, sparkline-график, счётчики WARN/ERR, остановка и Crash Doctor).
3. **`/tune`** — Умный авто-тюнер JVM (`Generational ZGC`, `Aikar G1GC`, `Low-RAM`) под реальное железо.
4. **`/diff`** — Modpack DNA Diff (сравнение модов и конфигов двух сборок + копирование недостающих JAR).
5. **`/ping` / `/radar`** — Server Status Radar (протокол SLP: MOTD, пинг, онлайн, `servers.dat`, LAN).
6. **`/updates`** — Пакетный обновлятор модов через Modrinth API с авто-снимком Time Machine.
7. **`/worlds`** — Чистый NBT-инспектор миров (`level.dat`: сид, режим, спавн, версия, перенос в облако).
8. **`/presets`** — Пресеты графики `options.txt` (`fps`, `balanced`, `cinematic`, `pvp`) и выбор шейдера Iris.
9. **`/sharepack` / `/fromrecipe`** — Портативные коды-рецепты сборок `SHIROKIY-PACK-...`.
10. **`/cleanup`** — Disk Doctor (аудит кэша, логов, неиспользуемых версий и дублей JAR).

## Основные возможности

- **Ядро Minecraft:** Vanilla, Fabric, NeoForge, Forge, Quilt, авто-установка Portable Temurin Java (8/17/21/25) с проверкой SHA-256
- **Rust-клиенты (Horizon & Pomme) и Bedrock:** авто-подготовка ресурсов Minecraft `26.3` (`horizon-prepare` + Java 25, сохранение `.local`), авто-настройка аргументов и Vulkan ICD для Pomme, миграция **Java → Rust**
- **Бесплатная облачная синхронизация миров (0 ₽):** приватный репозиторий GitHub (`shirokiy-cloud-saves`, до 2 ГБ на мир, автоподхват `gh auth token`) + прямой P2P-перенос по коду `SHIROKIY-SYNC-XXXX`
- **Каталог Modrinth и CurseForge**, рекурсивные зависимости, импорт `.mrpack`, CurseForge `.zip` и **Prism/MultiMC `.zip`**
- **Auto-Heal & Auto-Bisect**, **Time Machine**, **Co-op P2P (`SHIROKIY-XXXX`)**, **Offline/Ely.by и локальные скины**
